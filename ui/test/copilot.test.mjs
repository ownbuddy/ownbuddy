// The Copilot adapter and its tripwire, run through the real runs manager with a made-up copilot program in the temp
// folder. The fixtures were recorded from Copilot 1.0.128 with a made-up local server and made-up text; folders and ids
// are replaced. Never the real Copilot, never ~/.copilot, never a sign in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createCopilot, ARGS, RUN_RULES } from '../src/run/providers/copilot.mjs';
import { REGISTRY, registryFor } from '../src/run/providers/index.mjs';
import { RUN_KINDS, kindsFor } from '../src/run/run-kinds/index.mjs';
import { runKind as check, CHECK_PROMPT } from '../src/run/run-kinds/copilot-check.mjs';
import { parseCopilotLine, heardCopilot } from '../src/run/copilot-lines.mjs';
import { rules } from '../src/run/ai-block.mjs';
import { createSignIn } from '../src/run/signin.mjs';
import { nextInLane } from '../src/run/run-support.mjs';
import { askProgram } from '../src/run/exec.mjs';
import * as words from '../src/run/providers/copilot-words.mjs';
import { cleanUp, pidIn } from './clean-up.mjs';

const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

const PROMPT = 'PRIVATE-PAGE-5519 from office@example.invalid: @planted.txt';
const TOKEN = 'MADE-UP-TOKEN-7731';
const fixture = (name) => readFileSync(new URL(`fixtures/copilot-${name}.ndjson`, import.meta.url), 'utf8').trim().split('\n');
const GOOD = fixture('good');
const line = (type, data = {}, more = {}) => JSON.stringify({ type, data, ...more });
const answer = (content, more = {}) => line('assistant.message', { messageId: 'm', content, toolRequests: [], turnId: '0', ...more });
const end = (exitCode = 0) => JSON.stringify({ type: 'result', exitCode, usage: {} });

// The fake: reads what to do from plan.json beside it, writes down every call, and leaves the prompt and the sign in on
// disk as the real one does.
const FAKE = (root) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const root = ${JSON.stringify(root)};
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plan.json'), 'utf8'));
const args = process.argv.slice(2);
const home = process.env.COPILOT_HOME;
const note = (more) => fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ args, env: process.env, cwd: process.cwd(), pid: process.pid, ...more }) + '\\n');
if (args[0] === '--version') { note({}); process.stdout.write(plan.version); }
else {
  const stdin = fs.readFileSync(0, 'utf8');
  const state = path.join(home, 'session-state', 'made-up');
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'events.jsonl'), stdin);
  fs.writeFileSync(path.join(process.env.TMPDIR, 'left'), stdin);
  note({ stdin, work: fs.readdirSync(process.cwd()), home: fs.readdirSync(home).sort(), config: fs.readFileSync(path.join(home, 'config.json'), 'utf8') });
  if (plan.stderr) process.stderr.write(plan.stderr);
  process.stdout.write(plan.lines.join('\\n') + '\\n');
  fs.writeFileSync(path.join(root, 'fake.pid'), String(process.pid));
  if (plan.hang) setInterval(() => {}, 1000); else process.exitCode = plan.code;
}
`;

const calls = (root) => (existsSync(join(root, 'calls.ndjson')) ? readFileSync(join(root, 'calls.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
const kind = (more = {}) => ({ name: 'letter-ask', lane: 'claude', timeoutMs: 20000, build: () => ({ program: 'claude', prompt: PROMPT, scope: 'noTools' }), finalize: () => ({}), ...more });

function setup(plan = {}, { block, noBlock, sign, kinds, signedOut, timeoutMs, version = '1.0.128', free, lanes } = {}) {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const root = realpathSync(f.root);
  const stateDir = join(f.dataDir, 'ui-state');
  const temp = join(root, 'run-temp');
  const stored = join(root, 'Library', 'Application Support', 'Ownbuddy', 'copilot', 'config.json');
  const prefix = join(root, 'npm');
  const pkg = join(prefix, 'lib', 'node_modules', '@github', 'copilot-darwin-arm64');
  const program = join(pkg, 'copilot');
  for (const d of [stateDir, temp, pkg, dirname(stored)]) mkdirSync(d, { recursive: true });
  if (!signedOut) writeFileSync(stored, TOKEN, { mode: 0o600 });
  writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: 'copilot' } }));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@github/copilot-darwin-arm64', version }));
  writeFileSync(program, FAKE(root));
  chmodSync(program, 0o755);
  const say = (more) => writeFileSync(join(root, 'plan.json'), JSON.stringify({ version: 'GitHub Copilot CLI 1.0.128.\n', lines: GOOD, code: 0, ...more }));
  say(plan);
  const locks = [];
  const lock = block ?? ((o) => { locks.push(o); return { wrap: ['/usr/bin/env', 'MADE_UP_LOCK=on', 'RULES=made-up-rules'], offline: ['/usr/bin/env', 'MADE_UP_LOCK=offline'] }; });
  const env = { HOME: root, USER: 'made-up', GH_TOKEN: 'placeholder', GITHUB_TOKEN: 'placeholder', COPILOT_GITHUB_TOKEN: 'placeholder', COPILOT_PROVIDER_BASE_URL: 'placeholder', OWNBUDDY_DATA_DIR: f.dataDir };
  const signs = [];
  const options = { places: { arch: 'arm64', prefixes: [prefix], brews: [] }, env, temp, free, sign: sign ?? ((p) => signs.push(p)), ...(noBlock ? {} : { block: lock }) };
  const copilot = createCopilot(options);
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: kinds ?? { 'letter-ask': kind() }, providers: { copilot }, killGraceMs: 200, timeoutMs, lanes });
  return { f, root, temp, stored, stateDir, prefix, program, runs, copilot, locks, signs, say, runDir: (id) => join(stateDir, 'runs', id) };
}

const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const done = async (runs, id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
const go = async (s, name = 'letter-ask') => { const r = s.runs.start(name, {}); assert.equal(r.ok, true, r.error); return done(s.runs, r.run.id); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Nothing of the prompt or the sign in is left: no run folder, and no file but the stored sign in (and, for the prompt,
// Ownbuddy's own record of the run, as for every AI).
function nothingLeft(s, why) {
  assert.deepEqual(readdirSync(s.temp), [], why);
  for (const file of files(s.root)) {
    if (file === join(s.root, 'calls.ndjson')) continue; // the test's own record
    const text = readFileSync(file, 'utf8');
    if (file !== s.stored) assert.ok(!text.includes(TOKEN), `${why}: ${file}`);
    if (!file.startsWith(s.stateDir + '/runs/')) assert.ok(!text.includes('PRIVATE-PAGE'), `${why}: ${file}`);
  }
}

test('Copilot is in the registry on a Mac only, and its test is a run kind only there', () => {
  assert.equal(Object.hasOwn(REGISTRY, 'copilot'), process.platform === 'darwin');
  assert.equal(Object.hasOwn(registryFor('darwin'), 'copilot'), true);
  for (const platform of ['linux', 'win32']) assert.equal(Object.hasOwn(registryFor(platform), 'copilot'), false, platform);
  assert.equal(Object.hasOwn(kindsFor(registryFor('darwin')), 'copilot-check'), true);
  assert.equal(Object.hasOwn(kindsFor(registryFor('linux')), 'copilot-check'), false);
  assert.equal(Object.hasOwn(RUN_KINDS, 'copilot-check'), false);
  assert.deepEqual([check.lane, check.timeoutMs, check.build().prompt, check.build().scope], ['claude', 60000, CHECK_PROMPT, 'noTools']);
});

test('the exact command and environment, inside the block, with the prompt on stdin only', async () => {
  const s = setup();
  const r = await go(s);
  assert.deepEqual([r.status, r.error, r.ai, r.cli, r.output], ['done', null, 'copilot', 'copilot', 'Hello there.']);
  const [version, run] = calls(s.root);
  assert.deepEqual([version.args, run.args], [['--version'], [...ARGS]]);
  assert.deepEqual(run.args, ['--output-format', 'json', '--available-tools=', '--disable-builtin-mcps', '--no-custom-instructions', '--no-ask-user',
    '--no-auto-update', '--sync-session=off', '--disallow-temp-dir', '--log-level', 'none', '--no-color']);
  assert.ok(run.args.includes('--disable-builtin-mcps') && run.args.includes('--sync-session=off'), 'required');
  assert.equal(run.stdin, `You have no tools. Answer only from the text below.\n\n${PROMPT.replaceAll('@', '\uFF20')}`);
  const [asked, l] = s.locks; // the version is asked for in a folder of its own, without the sign in
  assert.notEqual(asked.runDir, l.runDir);
  const root = l.runDir;
  assert.ok(root.startsWith(join(s.temp, `ownbuddy-copilot-${process.pid}-`)), root);
  assert.deepEqual([l.codexHome, run.cwd, run.work], [join(root, 'own'), join(root, 'work'), []]);
  assert.deepEqual([l.dataDir, l.jobSearchDir, l.program], [s.f.dataDir, s.f.jobSearchDir, s.program]);
  const mine = Object.fromEntries(Object.entries(run.env).filter(([k]) => !['MADE_UP_LOCK', 'RULES', '__CF_USER_TEXT_ENCODING', 'PWD', 'SHLVL', '_'].includes(k)));
  assert.deepEqual(mine, {
    PATH: '/usr/bin:/bin', HOME: join(root, 'home'), USER: 'made-up', LANG: 'en_US.UTF-8', TMPDIR: join(root, 'tmp'), NO_COLOR: '1',
    COPILOT_HOME: join(root, 'home'), COPILOT_CACHE_HOME: join(root, 'cache'), COPILOT_AUTO_UPDATE: 'false', COPILOT_TELEMETRY_DISABLED: 'true',
    COPILOT_ALLOW_PROCESS_SPAWN: '0', COPILOT_DISABLE_LOGIN_SHELL_ENV: '1', COPILOT_PLUGIN_DIR_ONLY: 'true', COPILOT_DISABLE_KEYTAR: '1',
  });
  assert.deepEqual([run.env.RULES, version.env.RULES], [`made-up-rules\n${RUN_RULES}`, undefined]);
  // version: the same folders, offline, before anything has the prompt
  assert.deepEqual([version.env.MADE_UP_LOCK, run.env.MADE_UP_LOCK, version.env.HOME, version.stdin], ['offline', 'on', join(asked.runDir, 'home'), undefined]);
  assert.deepEqual([run.home, run.config], [['config.json', 'session-state', 'settings.json'], TOKEN]);
  assert.equal(s.signs.length, 1);
  nothingLeft(s, 'success');
  assert.equal(readFileSync(s.stored, 'utf8'), TOKEN);
  await go(s);
  assert.equal(calls(s.root).filter((c) => c.args[0] === '--version').length, 1, 'asked again only when the file changes');
});

test('a run gets the block plus: no listening, and outward only port 443', async () => {
  const s = setup();
  const opts = { dataDir: s.f.dataDir, jobSearchDir: s.f.jobSearchDir };
  await s.copilot.prepare(opts);
  const p = s.copilot.plan({ prompt: 'x' }, opts);
  assert.equal(p.wrap.at(-1), `RULES=made-up-rules\n${RUN_RULES}`);
  for (const rule of ['(deny network-inbound)', '(deny network-bind)', '(allow network-outbound (remote tcp "*:443"))']) assert.ok(RUN_RULES.includes(rule), rule);
  assert.ok(RUN_RULES.indexOf('localhost') > RUN_RULES.indexOf('*:443'), 'this computer stays out of reach');
  p.cleanup();
  assert.deepEqual(readdirSync(s.temp), []);
});

test('the real macOS block with these rules refuses to listen, to reach this computer and the stored sign in', { skip: process.platform !== 'darwin' && 'sandbox-exec is a macOS program' }, async (t) => {
  const s = setup();
  const server = createServer((c) => c.end()).listen(0, '127.0.0.1');
  cleanups.push(() => server.close());
  await new Promise((ok) => server.on('listening', ok));
  const { wrap } = rules({ program: '/usr/bin/nc', codexHome: s.temp, runDir: s.temp, data: s.f.dataDir, career: s.f.dataDir, ownbuddy: s.f.dataDir, jobSearch: s.f.jobSearchDir, home: s.root, temp: realpathSync(tmpdir()) });
  const nc = (text, args) => { try { askProgram(wrap[0], [...wrap.slice(1, -1), text, '/usr/bin/nc', ...args], { TMPDIR: s.temp }); return ''; } catch (e) { return e.said || 'failed'; } };
  const plain = `(version 1)\n(allow default)`;
  if (nc(plain, ['-h']).includes('sandbox_apply')) return t.skip('inside another sandbox');
  const port = String(server.address().port);
  const run = `${plain}\n${RUN_RULES}`;
  assert.match(nc(run, ['-l', '127.0.0.1', '0']), /not permitted/i);
  assert.match(nc(run, ['-z', '-v', '127.0.0.1', port]), /not permitted/i);
  assert.ok(!/not permitted/i.test(nc(plain, ['-z', '-v', '127.0.0.1', port])));
  // the stored sign in: a run can neither read nor change it
  const tried = (program, args) => {
    const locked = rules({ program, codexHome: s.temp, runDir: s.temp, data: s.f.dataDir, career: s.f.dataDir, ownbuddy: s.f.dataDir, jobSearch: s.f.jobSearchDir, home: s.root, temp: realpathSync(tmpdir()) }).wrap;
    try { askProgram(locked[0], [...locked.slice(1, -1), `${locked.at(-1)}\n${RUN_RULES}`, program, ...args], { TMPDIR: s.temp }); return ''; } catch (e) { return e.said; }
  };
  assert.match(tried('/bin/cat', [s.stored]), /not permitted/i);
  assert.match(tried('/bin/cp', ['/dev/null', s.stored]), /not permitted/i);
  assert.equal(readFileSync(s.stored, 'utf8'), TOKEN);
});

test('no "@" reaches Copilot, in any form a file could be named with', async () => {
  const prompt = 'PRIVATE-PAGE @/../note.txt @/../pic.png @/.. @/../../home/config.json @note.txt @"a b" (@x) a@b @@/etc/hosts';
  const s = setup({}, { kinds: { 'letter-ask': kind({ build: () => ({ program: 'claude', prompt, scope: 'noTools' }) }) } });
  assert.equal((await go(s)).status, 'done');
  const { stdin } = calls(s.root).at(-1);
  assert.ok(!stdin.includes('@'), stdin);
  assert.ok(stdin.endsWith(prompt.replaceAll('@', '\uFF20')));
});

test('an answer is nowhere in the log, parts of a long one are joined, and every "@" is put back', async () => {
  const lines = [answer('to a\uFF20b.invalid, part one, ', { chunkIndex: 0, chunkCount: 2 }), answer('part two', { chunkIndex: 1, chunkCount: 2 }), end()];
  const s = setup({ lines });
  const r = await go(s);
  assert.deepEqual([r.status, r.output], ['done', 'to a@b.invalid, part one, part two']);
  assert.ok(!/part one|part two/.test(readFileSync(join(s.runDir(r.id), 'events.ndjson'), 'utf8')));
  assert.equal((await go(setup({ lines: [answer('first'), answer('last'), end()] }))).output, 'last');
});

const TOOL_LINES = fixture('tool');
const TRIPS = {
  'the recorded tool run': TOOL_LINES,
  'an attachment beside the data': [line('user.message', { content: 'x' }, { attachments: [{ type: 'file' }] }), answer('x'), end()],
  'tool requests beside the data': [line('assistant.turn_end', {}, { toolRequests: [{}] }), answer('x'), end()],
  'server tools beside the data': [line('assistant.idle', {}, { serverTools: {} }), answer('x'), end()],
  'fusion beside the data': [line('assistant.idle', {}, { fusion: 1 }), answer('x'), end()],
  'citations on the result line': [answer('x'), '{"type":"result","exitCode":0,"citations":{}}'],
  'a tool request on the answer': [answer('x', { toolRequests: [{ name: 'bash' }] }), end()],
  'server tools on the answer': [answer('x', { serverTools: { a: 1 } }), end()],
  'citations on the answer': [answer('x', { citations: {} }), end()],
  'fusion on an ignored line': [line('assistant.turn_start', { fusion: {} }), answer('x'), end()],
  'an unknown field on the answer': [answer('x', { call: 1 }), end()],
  'an unknown top field on the answer': [line('assistant.message', { content: 'x' }, { tool: 1 }), end()],
  'an attachment': [line('user.message', { content: 'x', attachments: [{ type: 'file' }] }), answer('x'), end()],
  'tool requests on an ignored line': [line('assistant.turn_end', { toolRequests: [{}] }), answer('x'), end()],
  'a server that is not disabled': [line('session.mcp_servers_loaded', { servers: [{ name: 'a', status: 'connected' }] }), answer('x'), end()],
  'an agent on a line': [line('assistant.idle', {}, { agentId: 'a' }), answer('x'), end()],
  'an agent in the data': [line('assistant.idle', { agentId: 'a' }), answer('x'), end()],
  'a second turn': [line('assistant.turn_start', { turnId: '1' }), answer('x'), end()],
  'a tool line after the answer': [answer('x'), end(), line('tool.execution_start')],
  'an unknown name': [line('something.new'), answer('x'), end()],
  'a permission line': [line('permission.requested'), answer('x'), end()],
  'plain text': ['Running a command', answer('x'), end()],
  'JSON that is no object': ['null', answer('x'), end()],
  'data that is no object': ['{"type":"assistant.idle","data":"x"}', answer('x'), end()],
  'an answer without text': [line('assistant.message', { messageId: 'm' }), end()],
  'a result without a code': [answer('x'), '{"type":"result"}'],
};

test('the tripwire: the program is stopped, and nothing is kept or saved', async () => {
  for (const [name, lines] of Object.entries(TRIPS)) {
    let saved = 0;
    const s = setup({ lines, hang: true }, { kinds: { 'letter-ask': kind({ finalize: undefined, save: () => { saved += 1; return {}; } }) } });
    const r = await go(s);
    assert.deepEqual([r.status, r.error, r.output, saved], ['failed', words.STOPPED, undefined, 0], name);
    nothingLeft(s, name);
  }
});

test('the parser: what is ignored, and every failure of the table', () => {
  for (const l of fixture('good')) assert.notEqual(parseCopilotLine(l)[0]?.type, 'blocked', l.slice(0, 80));
  for (const name of ['assistant.reasoning', 'assistant.reasoning_delta', 'assistant.streaming_delta', 'assistant.usage', 'session.usage_info', 'session.usage_record',
    'session.quota_observation', 'session.title_changed', 'session.warning', 'session.idle', 'session.shutdown']) assert.deepEqual(parseCopilotLine(line(name, { message: 'SECRET', attachments: [] }, { extra: 1 })), [], name);
  const sentence = (type, data) => { const [e] = parseCopilotLine(line(type, data)); assert.deepEqual([e.ok, e.stop], [false, true]); return e.text; };
  for (const type of ['model.call_failure', 'session.error']) {
    const table = [[{ statusCode: 429 }, words.LIMIT], [{ statusCode: 402 }, words.LIMIT], [{ errorType: 'quota' }, words.LIMIT], [{ errorType: 'rate_limit' }, words.LIMIT], [{ errorCode: 'quota_exceeded' }, words.LIMIT],
      [{ statusCode: 401 }, words.REJECTED], [{ errorType: 'authentication' }, words.REJECTED], [{ statusCode: 403 }, words.NOT_ALLOWED], [{ errorType: 'authorization' }, words.NOT_ALLOWED],
      [{ errorType: 'policy' }, words.NOT_ALLOWED], [{ statusCode: 413 }, words.TOO_LONG], [{ errorType: 'context_limit' }, words.TOO_LONG], [{ statusCode: 500, errorMessage: 'SECRET' }, words.FAILED]];
    for (const [data, want] of table) assert.equal(sentence(type, data), want, `${type} ${JSON.stringify(data)}`);
  }
  // after a request, nothing may claim that nothing was sent
  for (const data of [{ statusCode: 401 }, { statusCode: 413 }, { errorType: 'context_limit' }]) assert.doesNotMatch(sentence('model.call_failure', data), /nothing was sent|not sent/i);
  assert.equal(sentence('model.call_failure', { source: 'x' }), words.NO_NETWORK);
  assert.equal(sentence('session.error', { errorType: 'query' }), words.FAILED);
  assert.equal(sentence('assistant.turn_retry', { turnId: '0', reason: 'rate_limit' }), words.LIMIT);
  assert.equal(sentence('assistant.turn_retry', { turnId: '0' }), words.FAILED);
  assert.deepEqual([heardCopilot('Error: No authentication information found.'), heardCopilot('Error: Access denied by policy settings'), heardCopilot('anything else')], [words.SIGNED_OUT, words.NOT_ALLOWED, '']);
});

test('a 429 ends within 2 seconds although Copilot goes on trying', async () => {
  const s = setup({ lines: fixture('limit'), hang: true });
  await s.copilot.prepare({ dataDir: s.f.dataDir, jobSearchDir: s.f.jobSearchDir }); // the version question is not the 429
  const at = Date.now();
  const r = await go(s);
  assert.ok(Date.now() - at < 2000, `${Date.now() - at} ms`);
  assert.deepEqual([r.status, r.error, r.output], ['failed', words.LIMIT, undefined]);
  nothingLeft(s, 'failure');
});

// As the real 1.0.128 wrote them, with a made-up token (ui/test/tools/copilot-locks.mjs): a rejected one, and no internet.
const notChecked = (why) => `Error: Authentication token found but could not be validated.\n\n  Failed to fetch PAT user login${why}\n\nYour token may still be valid. Check your network connection and try again.\n\n${'To authenticate, you can use any of the following methods. '.repeat(12)}\n`;
const REJECTED = notChecked(' (401): GitHub returned: Bad credentials');
const OFFLINE = notChecked(': network fetch failed: request failed: error sending request for url (https://api.github.com/copilot_internal/user)');

test('the error output: only known sentences are recognised, and nothing of it is stored', async () => {
  for (const [stderr, want] of [['Error: No authentication information found.\n', words.SIGNED_OUT], ['Access denied by policy settings\n', words.NOT_ALLOWED], ['SECRET-ON-STDERR\n', words.FAILED], [REJECTED, words.REJECTED], [OFFLINE, words.NO_NETWORK], ['warning: network fetch failed\n', words.FAILED]]) {
    for (const lines of [[end(1)], ['']]) {
      const s = setup({ lines, stderr, code: 1 });
      const r = await go(s);
      assert.deepEqual([r.status, r.error], ['failed', want], stderr);
      assert.ok(!files(s.runDir(r.id)).some((f) => /SECRET-ON-STDERR|No authentication|policy settings/.test(readFileSync(f, 'utf8'))));
    }
  }
  for (const lines of [[end()], [answer('x'), end(1)]]) assert.equal((await go(setup({ lines }))).error, words.FAILED);
});

test('a good answer stays, whatever the error output says', async () => {
  for (const stderr of ['Access denied by policy settings\n', 'Error: No authentication information found.\n', REJECTED, OFFLINE]) {
    const r = await go(setup({ stderr }));
    assert.deepEqual([r.status, r.error, r.output], ['done', null, 'Hello there.'], stderr);
  }
});

test('sign out during a task: the runs are cancelled, their folder goes first, then the stored sign in', async () => {
  const s = setup({ lines: [], hang: true }, { lanes: { claude: 3 } });
  const signIn = createSignIn({ stateDir: s.stateDir, dataDir: s.f.dataDir, jobSearchDir: s.f.jobSearchDir, getRuns: () => s.runs, copilot: s.copilot });
  const [a, b] = [1, 2].map(() => s.runs.start('letter-ask', {}).run.id);
  const pid = await pidIn(join(s.root, 'fake.pid'));
  const out = signIn.copilotSignOut();
  assert.deepEqual([s.runs.get(a).status, s.runs.get(b).status], ['cancelled', 'cancelled']);
  assert.ok(existsSync(s.stored), 'not before the folder is gone');
  const late = s.runs.start('letter-ask', {}).run.id; // pressed while the sign out waits
  await out;
  assert.deepEqual([readdirSync(s.temp), existsSync(s.stored), alive(Number(pid))], [[], false, false]);
  assert.equal((await done(s.runs, late)).error, words.SIGNED_OUT);
  assert.equal(calls(s.root).filter((c) => c.stdin).length, 1, 'only the first run ever got a prompt');
});

test('only a run of the AI lane keeps the next Copilot task waiting, and only Copilot tasks of that lane wait', () => {
  const runs = new Map([['audio', { ai: 'copilot', lane: 'audio' }], ['task', { ai: 'copilot', lane: 'claude' }], ['other', { ai: 'copilot', lane: 'claude' }]]);
  const next = (queued, running) => nextInLane([queued], runs, new Map([[running, {}]]), () => ({ single: true }), {}, () => {});
  assert.equal(next('task', 'audio'), 0, 'a recording being transcribed');
  assert.equal(next('audio', 'task'), 0, 'a Copilot task running');
  assert.equal(next('other', 'task'), -1);
  assert.equal(next('other', 'gone'), 0);
});

test('Stop and the time limit leave nothing behind', async () => {
  const stopped = setup({ lines: [], hang: true });
  const id = stopped.runs.start('letter-ask', {}).run.id;
  await pidIn(join(stopped.root, 'fake.pid'));
  stopped.runs.cancel(id);
  await done(stopped.runs, id);
  await wait(() => readdirSync(stopped.temp).length === 0);
  nothingLeft(stopped, 'Stop');
  const slow = setup({ lines: [], hang: true }, { timeoutMs: 500 });
  assert.equal((await go(slow)).error, 'The run took too long and was stopped.');
  nothingLeft(slow, 'time limit');
  assert.deepEqual([slow.copilot.timeLimit('letter-ask'), slow.copilot.timeLimit('copilot-check')], [300000, undefined]);
});

test('one Copilot run at a time: the next one waits, also with more places in the lane', async () => {
  const s = setup({ lines: [answer('x'), end()], hang: true }, { lanes: { claude: 3 } });
  const [a, b] = [1, 2].map(() => s.runs.start('letter-ask', {}).run.id);
  await pidIn(join(s.root, 'fake.pid'));
  assert.deepEqual([s.runs.get(a).status, s.runs.get(b).status, readdirSync(s.temp).length], ['running', 'queued', 1]);
  s.runs.cancel(a);
  await wait(() => s.runs.get(b).status === 'running');
  s.runs.cancel(b);
  await wait(() => readdirSync(s.temp).length === 0);
});

test('not started: no block, no sign in, wrong version, unsigned, no room, or a task that needs Claude', async () => {
  const table = [
    [{}, { noBlock: true }, words.CANNOT_LOCK],
    [{}, { block: () => ({ error: 'no' }) }, words.CANNOT_LOCK],
    [{}, { block: () => { throw new Error('broken'); } }, words.CANNOT_LOCK],
    [{}, { signedOut: true }, words.SIGNED_OUT],
    [{}, { version: '1.0.127' }, words.TOO_OLD],
    [{}, { version: '1.1.0' }, words.TOO_NEW],
    [{}, { sign: () => { throw new Error('not signed'); } }, words.UNSIGNED],
    [{}, { free: () => 1000 }, words.NO_SPACE],
    [{ version: 'GitHub Copilot CLI 1.1.0.\n' }, {}, words.TOO_NEW],
    [{ version: 'GitHub Copilot CLI 1.0.127.\n' }, {}, words.TOO_OLD],
    [{ version: 'something else\n' }, {}, words.TOO_OLD],
  ];
  for (const [plan, how, error] of table) {
    const s = setup(plan, how);
    const r = await go(s);
    assert.deepEqual([r.status, r.error], ['failed', error], error);
    assert.equal(calls(s.root).filter((c) => c.stdin !== undefined).length, 0, error);
    nothingLeft(s, error);
  }
  const s = setup({}, { kinds: { pdf: kind({ name: 'pdf' }) } });
  assert.equal(s.runs.start('pdf', {}).error ?? (await done(s.runs, s.runs.list()[0].id)).error, words.REFUSES);
});

test('1.1 beside 1.0.128: the newest counts and is refused', () => {
  const s = setup();
  const brew = join(s.root, 'brew', 'Caskroom', 'copilot-cli', '1.1.0');
  mkdirSync(brew, { recursive: true });
  writeFileSync(join(brew, 'copilot'), '#!/bin/sh\n');
  chmodSync(join(brew, 'copilot'), 0o755);
  const both = createCopilot({ block: () => ({}), places: { arch: 'arm64', prefixes: [s.prefix], brews: [join(s.root, 'brew')] }, env: { HOME: s.root }, temp: s.temp });
  assert.equal(both.notReady({}), words.TOO_NEW);
  assert.equal(s.copilot.notReady({}), '');
});

// Ownbuddy as its own program, so that it can be closed and killed during a run.
const DRIVER = (s) => `
import { createRuns } from ${JSON.stringify(new URL('../src/run/runs.mjs', import.meta.url).href)};
import { createCopilot } from ${JSON.stringify(new URL('../src/run/providers/copilot.mjs', import.meta.url).href)};
const copilot = createCopilot({ block: () => ({ wrap: ['/usr/bin/env', 'RULES=made-up-rules'], offline: ['/usr/bin/env'] }), sign: () => {},
  places: { arch: 'arm64', prefixes: [${JSON.stringify(s.prefix)}], brews: [] }, env: { HOME: ${JSON.stringify(s.root)} }, temp: ${JSON.stringify(s.temp)} });
const kinds = { 'letter-ask': { name: 'letter-ask', lane: 'claude', build: () => ({ program: 'claude', prompt: ${JSON.stringify(PROMPT)}, scope: 'noTools' }) } };
createRuns({ stateDir: ${JSON.stringify(s.stateDir)}, jobSearchDir: ${JSON.stringify(s.f.jobSearchDir)}, dataDir: ${JSON.stringify(s.f.dataDir)}, kinds, providers: { copilot } }).start('letter-ask', {});
setInterval(() => {}, 1000);
`;

async function closeWith(signal) {
  const s = setup({ lines: [], hang: true });
  const driver = join(s.root, 'driver.mjs');
  writeFileSync(driver, DRIVER(s).replaceAll('PRIVATE-PAGE', 'PRIVATE\\u002dPAGE'));
  const child = spawn(process.execPath, [driver], { stdio: 'ignore' });
  cleanups.push(() => child.kill('SIGKILL'));
  const pid = await pidIn(join(s.root, 'fake.pid'));
  cleanups.push(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } });
  const gone = new Promise((ok) => child.once('exit', (code, sig) => ok(code ?? sig)));
  child.kill(signal);
  return { s, pid, code: await gone };
}

test('closing Ownbuddy during a run (stop, hang up) ends Copilot and leaves nothing', async () => {
  for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const r = await closeWith(signal);
    assert.equal(r.code, code, signal);
    await wait(() => !alive(r.pid));
    rmSync(join(r.s.root, 'driver.mjs'));
    nothingLeft(r.s, signal);
  }
});

test('after a kill, the next start removes the folder and ends the Copilot left running', async () => {
  const r = await closeWith('SIGKILL');
  assert.deepEqual([alive(r.pid), readdirSync(r.s.temp).length], [true, 1]);
  const node = realpathSync(process.execPath); // the made-up program is a node script
  createCopilot({ temp: r.s.temp, isProgram: (path) => path === node });
  rmSync(join(r.s.root, 'driver.mjs'));
  nothingLeft(r.s, 'after a kill');
  if (process.platform === 'darwin') await wait(() => !alive(r.pid));
});
