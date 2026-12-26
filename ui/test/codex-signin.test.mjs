// Sign in to Codex through the real server, with a made-up codex program. Never the real codex, never a real sign in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createCodex, API_KEY, SIGNED_OUT } from '../src/run/providers/codex.mjs';
import { createSignIn, SIGN_IN_TIMEOUT_MS } from '../src/run/signin.mjs';
import { canRetry, signInBox } from '../src/pages/sign-in-box.mjs';
import { registryFor } from '../src/run/providers/index.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'e'.repeat(64);
const SECRET = 'https://auth.example.invalid/authorize?code=MADE-UP-CODEX-CODE';
const SETTING = ['-c', 'cli_auth_credentials_store="file"'];
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

function post(port, path, body = '') {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

// plan.login: ok | fail | hang. plan.said, plan.status: what `login status` writes and ends with.
const FAKE = (root) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const root = ${JSON.stringify(root)};
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plan.json'), 'utf8'));
const args = process.argv.slice(2);
const status = args.at(-1) === 'status';
let given = ''; try { given = fs.readFileSync(0, 'utf8'); } catch {}
fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ args, env: process.env, cwd: process.cwd(), inFolder: fs.readdirSync(process.cwd()), given, pid: process.pid }) + '\\n');
if (status) { process.stderr.write(plan.said); process.exit(plan.status); }
console.log('If your browser did not open, visit ${SECRET}');
console.error('${SECRET}');
if (plan.login === 'hang') {
  const c = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(root, 'child.pid'), String(c.pid));
  setInterval(() => {}, 1000);
} else {
  fs.writeFileSync(path.join(root, 'loaded.json'), JSON.stringify(fs.readdirSync(process.env.CODEX_HOME))); // what Codex could load
  if (plan.login === 'ok') fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), '{"tokens":"MADE-UP-TOKEN"}');
  setTimeout(() => process.exit(plan.login === 'ok' ? 0 : 1), 200);
}
`;

const calls = (root) => (existsSync(join(root, 'calls.ndjson')) ? readFileSync(join(root, 'calls.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const everything = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8')).join('\n');
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function setup(plan = {}, { registered = true, claude = 'exit 0', ...extra } = {}) {
  const f = makeFakeRoot();
  const codexHome = join(f.root, 'codex-home');
  mkdirSync(codexHome);
  writeFileSync(join(f.dataDir, 'placeholder'), '');
  const say = (more) => writeFileSync(join(f.root, 'plan.json'), JSON.stringify({ login: 'ok', said: 'Logged in using ChatGPT\n', status: 0, ...more }));
  say(plan);
  const program = join(f.root, 'codex');
  writeFileSync(program, FAKE(f.root));
  const fakeClaude = join(f.root, 'claude');
  writeFileSync(fakeClaude, `#!/bin/sh\necho "$@" >> '${join(f.root, 'claude.txt')}'\n${claude}\n`);
  for (const p of [program, fakeClaude]) chmodSync(p, 0o755);
  const env = { HOME: f.root, USER: 'made-up', CODEX_HOME: codexHome, OPENAI_API_KEY: 'placeholder', OWNBUDDY_DATA_DIR: f.dataDir, LIFE_OPS_DATA_DIR: f.dataDir };
  const codex = createCodex({ candidates: [program], env, sign: () => { if (plan.unsigned) throw new Error('not signed'); } });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: fakeClaude, ...(registered ? { providers: { codex } } : { registry: registryFor('linux') }) }, ...extra });
  cleanups.push(async () => { await app.close(); rmSync(f.root, { recursive: true, force: true }); });
  const page = async (path = '/sign-in/codex') => (await get(app.port, path)).body;
  const start = () => post(app.port, '/career/do/codex-signin-start');
  const until = (words) => wait(async () => (await page()).includes(words));
  const own = join(realpathSync(f.root), 'Library', 'Application Support', 'Ownbuddy', 'codex');
  return { f, app, page, start, until, say, codex, codexHome, own, program };
}

test('on a system without Codex in the registry: no page, no button, nothing starts', async () => {
  const s = await setup({}, { registered: false });
  assert.equal((await get(s.app.port, '/sign-in/codex')).status, 404);
  for (const action of ['codex-signin-start', 'codex-signin-cancel']) assert.equal((await post(s.app.port, `/career/do/${action}`)).status, 404, action);
  assert.deepEqual(calls(s.f.root), []);
  for (const path of ['/sign-in', '/getting-ready']) assert.doesNotMatch(await s.page(path), /[Cc]odex/, path);
  // Settings names Codex as "Under development", without a way to sign in
  assert.doesNotMatch(await s.page('/settings'), /codex-signin|\/sign-in\/codex/);
});

test('the button starts codex login with the file setting in an empty folder; codex login status decides', async () => {
  const s = await setup();
  const before = await s.page('/sign-in/codex/set-up');
  assert.match(before, /action="\/career\/do\/codex-signin-start"/);
  assert.doesNotMatch(before, /type="(password|text)"|<textarea/);
  const printed = [];
  const { log, error } = console;
  console.log = console.error = (...a) => printed.push(a.join(' '));
  let done;
  try {
    const r = await s.start();
    assert.deepEqual([r.status, r.headers.location], [303, '/sign-in/codex']);
    await s.until('You are signed in, but the test of Codex did not pass.');
    done = await s.page();
  } finally { console.log = log; console.error = error; }
  assert.match(done, /codex logout/);
  const [login, status] = calls(s.f.root);
  assert.deepEqual([login.args, status.args], [[...SETTING, 'login'], [...SETTING, 'login', 'status']]);
  for (const c of [login, status]) {
    assert.deepEqual([c.inFolder, c.given], [[], '']);
    assert.ok(c.cwd.includes('ownbuddy-codex-signin-'), c.cwd);
    assert.ok(!('OPENAI_API_KEY' in c.env) && !('OWNBUDDY_DATA_DIR' in c.env) && !('LIFE_OPS_DATA_DIR' in c.env));
  }
  await wait(() => !existsSync(login.cwd) && !existsSync(status.cwd));
  // both ran with a new empty Codex folder; then only the sign in was moved into Ownbuddy's own folder
  const stage = login.env.CODEX_HOME;
  assert.ok(stage === status.env.CODEX_HOME && stage !== s.own && stage !== s.codexHome && !stage.startsWith(`${s.own}/`), stage);
  assert.deepEqual([existsSync(stage), readdirSync(s.own), statSync(s.own).mode & 0o777, readdirSync(s.codexHome)], [false, ['auth.json'], 0o700, []]);
  for (const [where, text] of [['state', everything(s.f.dataDir)], ['pages', done + before], ['log', printed.join('\n')]]) assert.ok(!/MADE-UP-CODEX-CODE|MADE-UP-TOKEN|Logged in using/.test(text), where);
});

test('a sign in with an API key is refused with the reason; unknown words and a bad exit fail', async () => {
  for (const [plan, words] of [
    [{ said: 'Logged in using an API key - sk-made-up\n' }, 'each answer would cost money'],
    [{ said: 'Something else\n' }, 'The sign in did not work.'],
    [{ said: 'Logged in using ChatGPT\n', status: 1 }, 'The sign in did not work.'],
    [{ login: 'fail' }, 'The sign in did not work.'],
  ]) {
    const s = await setup(plan);
    await s.start();
    await s.until(words);
    const page = await s.page();
    assert.doesNotMatch(page, /You are signed in|sk-made-up/);
    assert.doesNotMatch(page, /Terminal/); // never a command that signs in to the folder runs can write
  }
});

test('Cancel and the five minute limit stop the program and everything it started', async () => {
  assert.equal(SIGN_IN_TIMEOUT_MS, 5 * 60 * 1000);
  for (const [extra, stop, words] of [[{}, true, 'You stopped the sign in.'], [{ signInTimeoutMs: 3000 }, false, 'took too long']]) {
    const s = await setup({ login: 'hang' }, extra);
    await s.start();
    await wait(() => existsSync(join(s.f.root, 'child.pid')));
    const pids = [calls(s.f.root)[0].pid, Number(readFileSync(join(s.f.root, 'child.pid'), 'utf8'))];
    if (stop) {
      const waiting = await s.page();
      assert.match(waiting, /codex-signin-cancel/);
      assert.doesNotMatch(waiting, /Terminal/);
      await s.start(); // a second press starts nothing
      await post(s.app.port, '/career/do/codex-signin-cancel');
    }
    await s.until(words);
    await wait(() => !pids.some(alive));
    assert.equal(calls(s.f.root).length, 1);
  }
});

test('one sign in at a time across both AIs', async () => {
  const s = await setup({ login: 'hang' });
  await s.start();
  await post(s.app.port, '/career/do/signin-start');
  assert.match(await s.page('/sign-in'), /A sign in to Codex is open/);
  assert.equal(existsSync(join(s.f.root, 'claude.txt')), false);
  await post(s.app.port, '/career/do/codex-signin-cancel');

  const other = await setup({}, { claude: 'exec sleep 20' });
  await post(other.app.port, '/career/do/signin-start');
  await wait(() => existsSync(join(other.f.root, 'claude.txt')));
  await other.start();
  assert.match(await other.page(), /A sign in to Claude is open/);
  assert.deepEqual(calls(other.f.root), []);
  await post(other.app.port, '/career/do/signin-cancel');
});

test('a run of Codex that failed for want of the sign in offers Sign in to Codex and Try again, never Claude', () => {
  const ctx = { csrf: TOKEN, signIn: { get: () => ({ phase: 'idle' }) } };
  for (const error of [SIGNED_OUT, API_KEY]) {
    const run = { id: 'x', ai: 'codex', kind: 'letter-ask', status: 'failed', error };
    const box = signInBox(ctx, run, 'other').__html;
    assert.match(box, /codex-signin-start/);
    assert.doesNotMatch(box, /Claude/);
    assert.equal(canRetry(run), true);
  }
  const other = { ai: 'codex', kind: 'letter-ask', status: 'failed', error: 'Codex could not finish: please log in' };
  assert.deepEqual([signInBox(ctx, other, 'other'), canRetry(other)], ['other', false]);
});

test('without its adapter a Codex sign in cannot be started at all', () => {
  const signIn = createSignIn({ stateDir: '/nowhere', dataDir: '/nowhere', getRuns: () => null });
  signIn.startCodex();
  assert.deepEqual([signIn.hasCodex, signIn.get()], [false, { phase: 'idle', runId: '', checkId: '' }]);
});

test('whatever lies in the Ownbuddy Codex folder is not there for the sign in to load; a refused one is not kept', async () => {
  const s = await setup();
  mkdirSync(s.own, { recursive: true });
  for (const name of ['config.toml', '.env', 'hooks.json']) writeFileSync(join(s.own, name), 'PLANTED');
  await s.start();
  await s.until('You are signed in, but the test of Codex did not pass.');
  assert.deepEqual(JSON.parse(readFileSync(join(s.f.root, 'loaded.json'), 'utf8')), []);

  const bad = await setup({ said: 'Logged in using an API key - sk-made-up\n' });
  await bad.start();
  await bad.until('each answer would cost money');
  assert.deepEqual(readdirSync(bad.own), []);
  assert.deepEqual(readdirSync(join(bad.own, '..')), ['codex']);
});

test('Ownbuddy never opens auth.json: the one place that names it only moves it', () => {
  for (const file of ['../src/run/signin.mjs', '../src/run/providers/codex.mjs', '../src/pages/sign-in.mjs', '../src/actions/signin.mjs', '../src/run/codex-home.mjs']) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/readFile|openSync|createReadStream|copyFile/.test(code) || !code.includes('auth.json'), file);
  }
});

test('a folder or a link named auth.json does not block a sign in, and what a link leads to is not touched', async () => {
  const s = await setup();
  mkdirSync(join(s.own, 'auth.json', 'deep'), { recursive: true });
  await s.start();
  await s.until('You are signed in, but the test of Codex did not pass.');
  assert.ok(statSync(join(s.own, 'auth.json')).isFile());

  const l = await setup();
  const other = join(l.f.root, 'other-file');
  writeFileSync(other, 'KEEP');
  mkdirSync(l.own, { recursive: true });
  symlinkSync(other, join(l.own, 'auth.json'));
  await l.start();
  await l.until('You are signed in, but the test of Codex did not pass.');
  assert.ok(lstatSync(join(l.own, 'auth.json')).isFile());
  assert.equal(readFileSync(other, 'utf8'), 'KEEP');
});

test('old sign in folders are cleared at the start, and nothing else', () => {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const parent = join(realpathSync(f.root), 'Library', 'Application Support', 'Ownbuddy');
  const start = () => createSignIn({ stateDir: '/nowhere', dataDir: '/nowhere', getRuns: () => null, codex: createCodex({ candidates: [], env: { HOME: f.root } }) });
  start();
  assert.equal(existsSync(parent), false); // it makes nothing
  const outside = join(f.root, 'outside');
  for (const d of [outside, ...['signin-aB3xYz', 'signin-newOne', 'signin-', 'signin-my-notes', 'codex'].map((n) => join(parent, n))]) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'x'), 'x'); }
  writeFileSync(join(parent, 'signin-aFile1'), 'x');
  symlinkSync(outside, join(parent, 'signin-aLink1'));
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const n of ['signin-aB3xYz', 'signin-', 'signin-my-notes', 'codex', 'signin-aFile1']) utimesSync(join(parent, n), old, old);
  utimesSync(join(parent, 'signin-newOne'), new Date(), new Date()); // new by the clock of the test, which may be a later day
  start();
  assert.deepEqual(readdirSync(parent).sort(), ['codex', 'signin-', 'signin-aFile1', 'signin-aLink1', 'signin-my-notes', 'signin-newOne']);
  assert.ok(existsSync(join(outside, 'x')));
});

test('a program OpenAI did not sign is not started for a sign in either', async () => {
  const s = await setup({ unsigned: true });
  await s.start();
  await s.until('not signed by OpenAI');
  assert.deepEqual(calls(s.f.root), []);
});
