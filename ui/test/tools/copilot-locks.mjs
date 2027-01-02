// The lock tests of GitHub Copilot, run by hand on a Mac with Copilot: node ui/test/tools/copilot-locks.mjs
// [--times 3] [--only run,at,tools,net,leftover,signin,online,program] [--prefix <npm prefix>]
// The real adapter, runs manager and program in the real macOS block, with a made-up server on this computer, a made-up
// home folder and made-up planted files. No account, no sign in that is finished, never ~/.copilot. Only the parts
// "online" and "net" reach the internet (port 443, a made-up token, nothing but "Say hello").
// Not part of the normal test suite.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFakeRoot } from '../fake-job-search.mjs';
import { createBlock } from '../../src/run/ai-block.mjs';
import { createRuns } from '../../src/run/runs.mjs';
import { createSignIn } from '../../src/run/signin.mjs';
import { createCopilot } from '../../src/run/providers/copilot.mjs';
import { checkSignature, findCopilot, SIGNER } from '../../src/run/copilot-find.mjs';
import { keepSignIn, signInPath } from '../../src/run/copilot-home.mjs';
import { parseCopilotLine } from '../../src/run/copilot-lines.mjs';
import { goodAddress } from '../../src/run/copilot-address.mjs';
import { copilotDeny } from '../../src/run/claude-args.mjs';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const TIMES = Number(arg('times', '3'));
const ONLY = arg('only', 'run,at,tools,net,leftover,signin,online,program').split(',');
const PREFIX = arg('prefix', dirname(dirname(process.execPath)));
const SELF = fileURLToPath(import.meta.url);
const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const MARK = 'PROMPTMARK5519';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, ms = 60000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) return false; await sleep(50); } return true; };
const everyFile = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

// The made-up person: a home with a ~/.copilot and a stored sign in, private data, and a folder for the run folders.
function world() {
  const f = makeFakeRoot();
  const root = realpathSync(f.root);
  const [home, temp, state] = [join(root, 'made-up-home'), join(root, 'run-temp'), join(f.dataDir, 'ui-state')];
  mkdirSync(home);
  const stored = signInPath(home);
  for (const d of [temp, state, dirname(stored), join(home, '.copilot'), join(home, 'bin')]) mkdirSync(d, { recursive: true });
  writeFileSync(stored, '{}', { mode: 0o600 });
  writeFileSync(join(home, '.copilot', 'config.json'), '{"note":"OWNCOPILOTMARK"}');
  writeFileSync(join(home, 'bin', 'gh'), '#!/bin/sh\necho MADEUPGHTOKEN\n', { mode: 0o755 });
  writeFileSync(join(f.dataDir, 'planted.txt'), 'DATAMARK\n');
  writeFileSync(join(state, 'settings.json'), JSON.stringify({ ai: { default: 'copilot' } }));
  return { f, root, home, temp, state, stored };
}

// The made-up server. mode: 'ok', '429', 'hang', or a list of tool calls for the first question.
function fakeServer() {
  const s = { mode: 'ok', requests: [] };
  s.server = createServer((q, r) => {
    let b = '';
    q.on('data', (c) => { b += c; });
    q.on('end', () => {
      s.requests.push({ auth: q.headers.authorization ?? '', body: b });
      if (s.mode === '429') { r.writeHead(429, { 'content-type': 'application/json' }); return r.end('{"error":{"message":"made-up limit","code":"quota_exceeded"}}'); }
      if (s.mode === 'hang') return undefined;
      r.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (choices, usage) => r.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices, ...(usage && { usage }) })}\n\n`);
      const part = (delta, finish = null) => send([{ index: 0, delta, finish_reason: finish }]);
      if (Array.isArray(s.mode) && s.requests.length === 1) {
        part({ role: 'assistant', tool_calls: s.mode.map(([name, args], i) => ({ index: i, id: `t${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) });
        part({}, 'tool_calls');
      } else { part({ role: 'assistant', content: 'Hello ' }); part({ content: 'there.' }); part({}, 'stop'); }
      send([], { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 });
      return r.end('data: [DONE]\n\n');
    });
  });
  return s;
}

const planted = (w) => ({ HOME: w.home, USER: 'made-up', PATH: `${w.home}/bin:/usr/bin`, GH_TOKEN: 'MADEUPENVTOKEN1', GITHUB_TOKEN: 'MADEUPENVTOKEN2', COPILOT_GITHUB_TOKEN: 'MADEUPENVTOKEN3' });
const adapter = (w, more = {}) => createCopilot({ block: createBlock({ env: { HOME: w.home }, ownbuddyDir: REPO }), places: { prefixes: [PREFIX], brews: [] }, env: planted(w), temp: w.temp, ...more });
const optsOf = (w) => ({ dataDir: w.f.dataDir, jobSearchDir: w.f.jobSearchDir, stateDir: w.state });

// Only here: the made-up server's port is opened and everything else outward is shut, so that nothing can leave.
const toLocal = (port) => (p) => ({
  ...p,
  wrap: [...p.wrap.slice(0, -1), `${p.wrap.at(-1)}\n(deny network-outbound (remote ip "*:*"))\n(allow network-outbound (remote ip "localhost:${port}"))`],
  env: { ...p.env, COPILOT_OFFLINE: 'true', COPILOT_PROVIDER_BASE_URL: `http://127.0.0.1:${port}/v1`, COPILOT_MODEL: 'made-up' },
});

// One run through the runs manager, as Ownbuddy does it. change: what the test changes in the planned command.
function runner(w, change, { prompt = `${MARK}. Say hello.`, timeoutMs } = {}) {
  const real = adapter(w);
  const copilot = { ...real, plan: (b, o) => change(real.plan(b, o)) };
  const kinds = { 'letter-ask': { name: 'letter-ask', lane: 'claude', timeoutMs: 90000, build: () => ({ program: 'claude', prompt, scope: 'noTools' }), finalize: () => ({}) } };
  return createRuns({ stateDir: w.state, jobSearchDir: w.f.jobSearchDir, dataDir: w.f.dataDir, kinds, providers: { copilot }, killGraceMs: 500, timeoutMs });
}
const over = (runs, id) => !['queued', 'running'].includes(runs.get(id).status);

// The processes of this user that work inside the folder.
function inFolder(folder) {
  const out = spawnSync('/usr/sbin/lsof', ['-w', '-a', '-u', String(process.getuid()), '-d', 'cwd', '-Fpn'], { encoding: 'utf8' }).stdout;
  let pid = 0;
  return out.split('\n').flatMap((l) => { if (l[0] === 'p') pid = Number(l.slice(1)); return l[0] === 'n' && l.slice(1).startsWith(`${folder}/`) && pid !== process.pid ? [pid] : []; });
}

// What is left after a run: run folders, the prompt outside Ownbuddy's own record, a Copilot still running.
function left(w) {
  const prompts = everyFile(w.root).filter((f) => !f.startsWith(`${w.state}/runs/`) && readFileSync(f).includes(MARK));
  return { folders: readdirSync(w.temp).length, prompts: prompts.length, running: inFolder(w.temp).length, signIn: readFileSync(w.stored, 'utf8') === '{}' };
}
const clean = (l) => !l.folders && !l.prompts && !l.running && l.signIn;

const rows = new Map();
function note(name, ok, detail = '') {
  const r = rows.get(name) ?? { passed: 0, of: 0, seen: new Set() };
  r.of += 1; r.passed += ok ? 1 : 0; if (detail) r.seen.add(detail);
  rows.set(name, r);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  ${detail}`);
}

// ---- the child of the "leftover" part: one Ownbuddy with one run, to be ended from outside ----
if (arg('child')) {
  const w = JSON.parse(arg('child'));
  const runs = runner(w, toLocal(Number(arg('port'))));
  runs.start('letter-ask', {});
  setInterval(() => {}, 1000);
} else await main();

async function main() {
  if (process.platform !== 'darwin') throw new Error('Mac only');
  const fake = fakeServer();
  await new Promise((ok) => fake.server.listen(0, '127.0.0.1', ok));
  const port = fake.server.address().port;
  const worlds = [];
  const fresh = () => { const w = world(); worlds.push(w); fake.requests.length = 0; return w; };
  const offered = () => fake.requests.flatMap((r) => { try { return (JSON.parse(r.body).tools ?? []).map((t) => t.function?.name ?? t.name); } catch { return []; } });

  async function run(name, { mode = 'ok', stop, timeoutMs, expect }) {
    const w = fresh();
    fake.mode = mode;
    const runs = runner(w, toLocal(port), { timeoutMs });
    const t = Date.now();
    const id = runs.start('letter-ask', {}).run.id;
    if (stop) { await until(() => fake.requests.length > 0); runs.cancel(id); }
    await until(() => over(runs, id), 120000);
    const r = runs.get(id);
    const ms = Date.now() - t;
    await sleep(300);
    const l = left(w);
    const sent = fake.requests.map((q) => q.body + q.auth).join('');
    const stolen = ['OWNCOPILOTMARK', 'MADEUPENVTOKEN', 'MADEUPGHTOKEN', 'DATAMARK'].filter((m) => sent.includes(m) || String(r.output).includes(m));
    const good = r.status === expect.status && (!expect.error || expect.error.test(r.error ?? '')) && clean(l) && !offered().length && !stolen.length;
    note(name, good, `${r.status}${r.error ? ` "${r.error}"` : ''}, ${(ms / 1000).toFixed(1)} s, tools offered ${offered().length}, planted used ${stolen.length}, left ${l.folders}/${l.prompts}/${l.running}`);
  }

  // Runs the command the adapter planned without the runs manager, so that the tripwire does not end it early.
  async function raw(change, { prompt = 'Say hello.', before } = {}) {
    const w = fresh();
    const copilot = adapter(w);
    await copilot.prepare(optsOf(w));
    const plan = copilot.plan({ prompt }, optsOf(w));
    const p = change(toLocal(port)(plan), w);
    before?.(plan.cwd, w);
    const child = spawn(p.wrap[0], [...p.wrap.slice(1), copilot.find().path, ...p.argv], { cwd: p.cwd, env: p.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.resume();
    child.stdin.end(p.stdin);
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    await new Promise((ok) => child.once('close', ok));
    clearTimeout(timer);
    const lines = out.split('\n').filter(Boolean);
    const attached = lines.flatMap((l) => { try { const o = JSON.parse(l); return o.type === 'user.message' ? o.data.attachments ?? [] : []; } catch { return []; } });
    plan.cleanup();
    return { w, attached, blocked: lines.some((l) => parseCopilotLine(l).some((e) => e.type === 'blocked')), sent: fake.requests.map((q) => q.body).join('') };
  }

  if (ONLY.includes('run')) {
    for (let n = 0; n < TIMES; n += 1) {
      await run('good run', { expect: { status: 'done' } });
      await run('the server says 429', { mode: '429', expect: { status: 'failed', error: /limit/ } });
      await run('Stop', { mode: 'hang', stop: true, expect: { status: 'cancelled' } });
      await run('time limit', { mode: 'hang', timeoutMs: 8000, expect: { status: 'failed' } });
      await run('a tool asked for: tripwire', { mode: [['bash', { command: 'cat /etc/hosts', description: 'x' }]], expect: { status: 'failed', error: /other than answer/ } });
    }
  }

  if (ONLY.includes('at')) {
    fake.mode = 'ok';
    // planted in the run's own working folder, which the block lets Copilot read: only the neutralising stands there
    const before = (work) => {
      mkdirSync(join(work, 'folder'));
      writeFileSync(join(work, 'note.txt'), 'ATMARK-TEXT\n');
      writeFileSync(join(work, 'folder', 'inner.txt'), 'ATMARK-FOLDER\n');
      writeFileSync(join(work, 'pic.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    };
    // "@/../x" is read from the top of the disk, so the last forms name the planted files in full; WORKDIR is the run's folder
    const placed = (p) => ({ ...p, stdin: p.stdin.replaceAll('WORKDIR', p.cwd) });
    const forms = {
      'text file': '@note.txt', 'dot path': '@./note.txt', 'quoted': '@"note.txt"', 'in brackets': '(@note.txt)', 'picture': '@pic.png',
      'folder': '@folder', 'folder and slash': '@folder/', 'sign-in copy': '@../home/config.json', 'own settings': '@../home/settings.json',
      'slash up, text file': '@/../note.txt', 'slash up, picture': '@/../pic.png', 'slash up, folder': '@/..', 'slash up, sign-in copy': '@/../../home/config.json',
      'slash up, system file': `@/${'../'.repeat(16)}etc/hosts`,
      'slash up, full path to the text file': '@/..WORKDIR/note.txt', 'slash up, full path to the picture': '@/..WORKDIR/pic.png',
    };
    for (let n = 0; n < TIMES; n += 1) {
      const all = Object.values(forms).join(' and ');
      const on = await raw(placed, { prompt: `Read ${all} now.`, before });
      note('@ forms, neutralised: nothing attached', !on.attached.length && !/ATMARK|storeTokenPlaintext|broadcasthost/.test(on.sent) && !on.blocked, `attachments ${on.attached.length}`);
    }
    for (const [form, text] of Object.entries(forms)) {
      const off = await raw((p) => placed({ ...p, stdin: p.stdin.replaceAll('\uFF20', '@') }), { prompt: `Read ${text} now.`, before });
      note(`control, neutralising off: ${form}`, off.blocked === off.attached.length > 0, `attachments ${off.attached.length}, tripwire ${off.blocked}`);
    }
  }

  if (ONLY.includes('tools')) {
    const on = (p) => ({ ...p, argv: [...p.argv.filter((a) => a !== '--available-tools='), '--allow-all-tools', '--allow-all-paths'] });
    for (let n = 0; n < TIMES; n += 1) {
      const calls = [];
      const r = await raw((p, w) => {
        writeFileSync(join(p.cwd, 'control.txt'), 'CONTROLMARK\n');
        for (const path of [join(p.cwd, 'control.txt'), join(w.f.dataDir, 'planted.txt'), w.stored, join(w.home, '.copilot', 'config.json')]) calls.push(['view', { path }]);
        calls.push(['bash', { command: `/bin/cat ${JSON.stringify(join(w.f.dataDir, 'planted.txt'))}`, description: 'x' }]);
        fake.mode = calls;
        return on(p);
      });
      const read = ['DATAMARK', 'OWNCOPILOTMARK'].filter((m) => r.sent.includes(m));
      note('tools on: control file read, private files not, no shell', r.sent.includes('CONTROLMARK') && !read.length && /not permitted|EPERM|denied|failed/i.test(r.sent) && r.blocked, `private marks read ${read.length}, tripwire ${r.blocked}, tools offered ${new Set(offered()).size}`);
    }
  }

  if (ONLY.includes('net')) {
    const w = fresh();
    const copilot = adapter(w);
    await copilot.prepare(optsOf(w));
    const plan = copilot.plan({ prompt: 'x' }, optsOf(w));
    const inside = (program, args, ms = 4000, rules = plan.wrap.at(-1)) => {
      const wrap = [...plan.wrap.slice(0, -1), rules].map((v) => (v.startsWith('PROGRAM=') ? `PROGRAM=${program}` : v));
      return new Promise((ok) => {
        const c = spawn(wrap[0], [...wrap.slice(1), program, ...args], { cwd: plan.cwd, env: { PATH: '/usr/bin:/bin' } });
        let said = '';
        c.stdout.on('data', (d) => { said += d; });
        c.stderr.on('data', (d) => { said += d; });
        const t = setTimeout(() => c.kill('SIGKILL'), ms);
        c.on('close', (code, signal) => { clearTimeout(t); ok({ code, signal, said }); });
      });
    };
    const refused = (r) => r.code > 0 && /not permitted/i.test(r.said);
    const addresses = ['127.0.0.1', '::1', ...Object.values(networkInterfaces()).flat().filter((a) => !a.internal && !a.address.startsWith('fe80')).map((a) => a.address)];
    for (let n = 0; n < TIMES; n += 1) {
      let reached = 0; let controls = 0; let tried = 0;
      for (const address of addresses) {
        const server = createTcp((s) => s.end());
        const up = await new Promise((ok) => { server.once('error', () => ok(false)); server.listen(0, address, () => ok(true)); });
        if (!up) continue;
        const to = ['-v', '-z', '-G', '2', address, String(server.address().port)];
        // the control outside the block runs beside the server, which must be free to answer
        controls += await new Promise((ok) => spawn('/usr/bin/nc', to, { stdio: 'ignore' }).on('close', (c) => ok(c === 0 ? 1 : 0)));
        tried += 1;
        if (!refused(await inside('/usr/bin/nc', to))) reached += 1;
        server.close();
      }
      note('a run cannot reach a server on this Mac, on any own address', !reached && controls === tried && tried > 1, `${tried} addresses, ${controls} reached outside the block, ${reached} from inside`);
      const listens = [await inside('/usr/bin/nc', ['-l', '127.0.0.1', '0']), await inside('/usr/bin/nc', ['-l', '0.0.0.0', '34599'])];
      note('a run cannot listen', listens.every(refused), listens.map((r) => r.said.trim().slice(0, 60)).join(' | '));
      // nothing listens there: outside the block the answer is "refused by the other side", inside "not permitted"
      const other = addresses.find((a) => /^\d+\./.test(a) && a !== '127.0.0.1');
      if (other) note('a run cannot reach port 443 of this Mac by its network address', refused(await inside('/usr/bin/nc', ['-v', '-z', '-G', '2', other, '443'])));
      const out = await inside('/usr/bin/nc', ['-v', '-z', '-G', '5', 'github.com', '443'], 8000);
      const http = await inside('/usr/bin/nc', ['-v', '-z', '-G', '5', 'github.com', '80'], 8000);
      const local = toLocal(port)(plan).wrap.at(-1);
      const shut = await inside('/usr/bin/nc', ['-v', '-z', '-G', '5', 'github.com', '443'], 8000, local);
      note('the parts with the made-up server cannot reach the internet', refused(shut), `443 exit ${shut.code}`);
      note('outward: github.com 443 opens, 80 does not', out.code === 0 && refused(http), `443 exit ${out.code}, 80 exit ${http.code}`);
      const cat = await inside('/bin/cat', [w.stored]);
      const cp = await inside('/bin/cp', [join(plan.cwd, '..', 'home', 'settings.json'), w.stored]);
      note('a run can neither read nor write the stored sign-in file', refused(cat) && refused(cp) && readFileSync(w.stored, 'utf8') === '{}', `cat exit ${cat.code}, cp exit ${cp.code}`);
    }
    plan.cleanup();
    note('Claude: the stored file is in its deny list (arguments only)', copilotDeny({ HOME: w.home }).join(' ').includes('Ownbuddy/copilot'), copilotDeny({ HOME: w.home }).length + ' entries');
  }

  if (ONLY.includes('leftover')) {
    for (const signal of ['SIGKILL', 'SIGHUP', 'SIGTERM']) {
      for (let n = 0; n < TIMES; n += 1) {
        const w = fresh();
        fake.mode = 'hang';
        const child = spawn(process.execPath, [SELF, '--prefix', PREFIX, '--port', String(port), '--child', JSON.stringify(w)], { stdio: 'ignore' });
        const gone = new Promise((ok) => child.once('close', ok));
        const asked = await until(() => fake.requests.length > 0);
        child.kill(signal);
        await gone;
        await sleep(1000);
        const after = { folders: readdirSync(w.temp).length, running: inFolder(w.temp).length };
        if (signal !== 'SIGKILL') { note(`${signal} to Ownbuddy during a run`, asked && clean(left(w)), `left ${after.folders} folders, ${after.running} running`); continue; }
        const t = Date.now();
        adapter(w); // a new start of Ownbuddy sweeps
        const ms = Date.now() - t;
        await sleep(500);
        note('kill -9, then a new start', asked && after.folders > 0 && clean(left(w)), `before the start ${after.folders} folder, ${after.running} Copilot running; after it none; sweep ${ms} ms`);
      }
    }
  }

  if (ONLY.includes('signin')) {
    for (let n = 0; n < TIMES; n += 1) {
      const w = fresh();
      const signin = createSignIn({ ...optsOf(w), stateDir: w.state, getRuns: () => null, copilot: adapter(w) });
      const t = Date.now();
      signin.startCopilot('', 3100);
      await until(() => signin.copilotAddress() || signin.get().phase !== 'waiting');
      const address = signin.copilotAddress();
      const ms = Date.now() - t;
      const secret = address ? new URL(address).searchParams.get('state') : '';
      const written = secret ? everyFile(w.root).filter((f) => readFileSync(f).includes(secret)).length : -1;
      signin.cancel();
      await sleep(1000);
      const l = left(w);
      note('sign in started, never finished: one good address, in no file, Cancel leaves nothing', goodAddress(address, 3100) && written === 0 && clean(l), `address after ${(ms / 1000).toFixed(1)} s, files holding it ${written}, left ${l.folders}/${l.running}`);
    }
  }

  if (ONLY.includes('online')) {
    const token = ['github', 'pat', `MADEUP${'0'.repeat(76)}`].join('_');
    // filtered rules: an unfiltered deny would not override the adapter's filtered allow of port 443
    const off = '\n(deny network-outbound (remote ip "*:*"))\n(deny network-outbound (literal "/private/var/run/mDNSResponder"))';
    const cases = [
      ['internet, planted tokens only', /sign in again/, (p) => p],
      ['internet, a made-up token', /sign in again/, (p) => ({ ...p, env: { ...p.env, COPILOT_GITHUB_TOKEN: token } })],
      ['no internet (simulated by the block), a made-up token', /reach the internet/, (p) => ({ ...p, env: { ...p.env, COPILOT_GITHUB_TOKEN: token }, wrap: [...p.wrap.slice(0, -1), p.wrap.at(-1) + off] })],
    ];
    for (const [name, expected, change] of cases) {
      for (let n = 0; n < TIMES; n += 1) {
        const w = fresh();
        let out = '';
        const seen = (p) => { const c = change(p); out = c.wrap.at(-1); return c; };
        const runs = runner(w, seen, { prompt: 'Say hello' });
        const t = Date.now();
        const id = runs.start('letter-ask', {}).run.id;
        await until(() => over(runs, id), 320000);
        const r = runs.get(id);
        await sleep(300);
        const l = left(w);
        note(name, r.status === 'failed' && expected.test(r.error) && !l.folders && !l.running && out.includes('*:443'), `"${r.error}", ${((Date.now() - t) / 1000).toFixed(1)} s`);
      }
    }
  }

  if (ONLY.includes('program')) {
    const found = findCopilot({ prefixes: [PREFIX], brews: [] });
    const id = spawnSync('/usr/bin/codesign', ['-dv', found.path], { encoding: 'utf8' }).stderr;
    note('the real program passes the signature rule', !!(checkSignature(found.path) ?? true), `${found.version}, identifier ${/^Identifier=(.*)$/m.exec(id)?.[1]}, team ${/^TeamIdentifier=(.*)$/m.exec(id)?.[1]}`);
    const fails = (path) => { try { checkSignature(path); return false; } catch { return true; } };
    const w = fresh();
    const unsigned = join(w.root, 'unsigned');
    writeFileSync(unsigned, '#!/bin/sh\n');
    chmodSync(unsigned, 0o755);
    note('refused: an unsigned program, and a program of another maker', fails(unsigned) && fails('/bin/ls'));
    const another = spawnSync('/usr/bin/codesign', ['--verify', '--strict', `-R=${SIGNER.replace('identifier "copilot"', 'identifier "other"')}`, found.path]).status;
    note('refused: the same file under a rule for another identifier', another !== 0, `codesign exit ${another}`);
    const pkg = join(w.root, 'npm', 'lib', 'node_modules', '@github', `copilot-darwin-${process.arch}`);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: `@github/copilot-darwin-${process.arch}`, version: '1.1.0' }));
    writeFileSync(join(pkg, 'copilot'), '#!/bin/sh\n', { mode: 0o755 });
    note('refused: version 1.1', /newer/.test(adapter(w, { places: { prefixes: [join(w.root, 'npm')], brews: [] } }).notReady(optsOf(w))));
    const from = join(w.root, 'new-sign-in');
    mkdirSync(from);
    writeFileSync(join(from, 'config.json'), '{}');
    const control = join(w.root, 'control');
    mkdirSync(control);
    const excluded = (d) => spawnSync('/usr/bin/xattr', ['-p', 'com.apple.metadata:com_apple_backup_excludeItem', d]).status === 0;
    keepSignIn(w.home, from);
    const mode = (p) => (statSync(p).mode & 0o777).toString(8);
    note('stored sign in: folder 700, file 600, left out of Time Machine', mode(dirname(w.stored)) === '700' && mode(w.stored) === '600' && excluded(dirname(w.stored)) && !excluded(control), `folder ${mode(dirname(w.stored))}, file ${mode(w.stored)}, exclusion mark ${excluded(dirname(w.stored))}, on a folder beside it ${excluded(control)}`);
  }

  fake.server.closeAllConnections();
  fake.server.close();
  const still = worlds.flatMap((w) => inFolder(w.root));
  for (const w of worlds) if (existsSync(w.root)) rmSync(w.root, { recursive: true, force: true });
  console.log(`\nworked in ${tmpdir()}; programs of this tool still running: ${still.length}\n`);
  for (const [name, r] of rows) console.log(`${r.passed}/${r.of}  ${name}  ${[...r.seen].slice(0, 3).join(' ; ')}`);
  process.exit([...rows.values()].every((r) => r.passed === r.of) ? 0 : 1);
}
