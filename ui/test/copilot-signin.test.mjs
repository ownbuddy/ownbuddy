// Sign in to Copilot through the real server, with a made-up copilot program in the temp folder. Never the real Copilot,
// never ~/.copilot, never a real sign in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createCopilot } from '../src/run/providers/copilot.mjs';
import { createCodex } from '../src/run/providers/codex.mjs';
import { registryFor } from '../src/run/providers/index.mjs';
import { createSignIn } from '../src/run/signin.mjs';
import { addressesIn, goodAddress, onThisMac } from '../src/run/copilot-address.mjs';
import { render as signInPage } from '../src/pages/sign-in-copilot.mjs';
import { claudeCliArgs, copilotDeny } from '../src/run/claude-args.mjs';
import { pageType } from '../src/page-type.mjs';
import * as words from '../src/run/providers/copilot-words.mjs';
import { cleanUp, pidIn } from './clean-up.mjs';

const CSRF = 'e'.repeat(64);
const TOKEN = 'MADE-UP-TOKEN-4417';
const STATE = 'MADE-UP-STATE-9925';
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

const address = (more = {}, start = 'https://github.com/login/oauth/authorize') => {
  const q = { client_id: 'Ov23ctDVkRmgkPke0Mmm', redirect_uri: 'http://127.0.0.1:52011/callback', scope: 'read:user read:org repo gist codespace write:plugin_gateway_connections', state: STATE, code_challenge: 'made-up-challenge', code_challenge_method: 'S256', ...more };
  return `${start}?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== null))}`;
};

function post(port, path, body = '') {
  return new Promise((ok, fail) => {
    const b = `csrf=${CSRF}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${CSRF}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

// plan.prints: what `login` writes. plan.login: ok | fail | hang (ok and fail wait for the file "finish").
const FAKE = (root) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const root = ${JSON.stringify(root)};
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plan.json'), 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ args, env: process.env, cwd: process.cwd(), pid: process.pid, home: args[0] === 'login' ? fs.readdirSync(process.env.COPILOT_HOME) : [] }) + '\\n');
if (args[0] === '--version') { setTimeout(() => process.stdout.write('GitHub Copilot CLI 1.0.128.\\n'), plan.slow || 0); }
else if (args[0] === 'login') {
  fs.writeFileSync(path.join(root, 'login.pid'), String(process.pid));
  process.stdout.write('Open this address to sign in:\\n' + plan.prints + '\\n');
  const t = setInterval(() => {
    if (plan.login === 'hang' || !fs.existsSync(path.join(root, 'finish'))) return;
    clearInterval(t);
    if (plan.login === 'ok') fs.writeFileSync(path.join(process.env.COPILOT_HOME, 'config.json'), ${JSON.stringify(TOKEN)});
    process.exitCode = plan.login === 'ok' ? 0 : 1;
  }, 30);
} else {
  fs.readFileSync(0, 'utf8');
  process.stdout.write(fs.readFileSync(${JSON.stringify(new URL('fixtures/copilot-good.ndjson', import.meta.url).pathname)}, 'utf8'));
}
`;

const calls = (root) => (existsSync(join(root, 'calls.ndjson')) ? readFileSync(join(root, 'calls.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const everything = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8')).join('\n');
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 30)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function setup(plan = {}, { registered = true, more = {}, claude = 'exit 0', ...extra } = {}) {
  const f = makeFakeRoot();
  const root = realpathSync(f.root);
  const temp = join(root, 'run-temp');
  const prefix = join(root, 'npm');
  const pkg = join(prefix, 'lib', 'node_modules', '@github', 'copilot-darwin-arm64');
  const program = join(pkg, 'copilot');
  for (const d of [temp, pkg]) mkdirSync(d, { recursive: true });
  const say = (next) => writeFileSync(join(root, 'plan.json'), JSON.stringify({ login: 'ok', prints: address(), ...next }));
  say(plan);
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@github/copilot-darwin-arm64', version: '1.0.128' }));
  writeFileSync(program, FAKE(root));
  const fakeClaude = join(root, 'claude');
  writeFileSync(fakeClaude, `#!/bin/sh\n${claude}\n`);
  for (const p of [program, fakeClaude]) chmodSync(p, 0o755);
  const copilot = createCopilot({ block: () => ({ wrap: ['/usr/bin/env', 'RULES=made-up-rules'], offline: ['/usr/bin/env', 'MADE_UP_LOCK=offline'] }),
    places: { arch: 'arm64', prefixes: [prefix], brews: [] }, env: { HOME: root, USER: 'made-up', GH_TOKEN: 'placeholder' }, temp, sign: () => {} });
  const app = await startApp({ csrfToken: CSRF, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: fakeClaude, ...(registered ? { providers: { copilot, ...more } } : { registry: registryFor('linux') }) }, ...extra });
  cleanups.push(async () => { await app.close(); rmSync(f.root, { recursive: true, force: true }); });
  const folder = join(root, 'Library', 'Application Support', 'Ownbuddy', 'copilot');
  const page = async (path = '/sign-in/copilot') => (await get(app.port, path)).body;
  return {
    f, root, temp, app, folder, say, program, copilot,
    stored: join(folder, 'config.json'),
    page,
    start: () => post(app.port, '/career/do/copilot-signin-start'),
    finish: () => writeFileSync(join(root, 'finish'), ''),
    until: (text, path) => wait(async () => (await page(path)).includes(text)),
  };
}

test('the whole way: card, facts before the sign in, a link to press, the file kept as 0600, the test, the choice, sign out', async () => {
  const printed = [];
  const { log, error } = console;
  console.log = console.error = (...a) => printed.push(a.join(' '));
  try {
    const s = await setup();
    let settings = await s.page('/settings');
    assert.match(settings, /Set up Copilot/);
    assert.match(settings, /Not set up/);
    const facts = await s.page('/sign-in/copilot/set-up');
    for (const text of ['read and change all your repositories, private ones too, your gists and your codespaces', 'read your profile and organisations', 'not encrypted', 'Ownbuddy/copilot/config.json',
      'Any program that runs as you can read that file and act on GitHub as you', 'Ownbuddy uses it only for Copilot', 'does not withdraw the permission', 'Authorized OAuth Apps', 'may sign out your own Copilot too',
      'lost or infected', 'Nobody here has tried this with a real account', 'Do not use an account with work or important code', 'company that runs the model', 'Ownbuddy does not use your own Copilot or your other GitHub sign ins.', 'Job hunt still needs Claude', 'copilot-signin-start']) assert.ok(facts.includes(text), text);
    assert.equal(existsSync(s.folder), false, 'nothing is saved before the button');
    assert.match(await s.page(), /Good to know first/);

    const pressed = await s.start();
    assert.deepEqual([pressed.status, pressed.headers.location], [303, '/sign-in/copilot']);
    await s.until('Open GitHub to sign in');
    const waiting = await get(s.app.port, '/sign-in/copilot');
    assert.equal(waiting.headers['cache-control'], 'no-store');
    assert.ok(waiting.body.includes(`href="${address().replaceAll('&', '&amp;')}" target="_blank" rel="noreferrer noopener"`), 'escaped, and a link to press');
    assert.match(waiting.body, /http-equiv="refresh"/);
    assert.match(await s.page('/settings'), /Signing in[\s\S]*Finish the sign in/);
    await s.start(); // a second press starts nothing
    const login = calls(s.root).filter((c) => c.args[0] === 'login');
    assert.equal(login.length, 1);
    assert.deepEqual([login[0].args, login[0].home, login[0].env.HOME, login[0].env.RULES, login[0].env.GH_TOKEN], [['login', '--web-flow'], ['settings.json'], login[0].env.COPILOT_HOME, 'made-up-rules', undefined]);
    assert.ok(login[0].env.HOME.startsWith(s.temp) && login[0].cwd.endsWith('work'));

    s.finish();
    await s.until('You are signed in, and Copilot answered the test.');
    const done = await s.page();
    assert.match(done, /Claude still does all your tasks/);
    assert.match(done, /Sign out of Copilot in Ownbuddy/);
    assert.deepEqual([readdirSync(s.folder), statSync(s.folder).mode & 0o777, statSync(s.stored).mode & 0o777, readFileSync(s.stored, 'utf8')], [['config.json'], 0o700, 0o600, TOKEN]);
    assert.deepEqual(readdirSync(s.temp), []);
    for (const [where, text] of [['state', everything(s.f.dataDir)], ['done page', done], ['settings', await s.page('/settings')], ['log', printed.join('\n')]]) {
      assert.ok(!text.includes(STATE) && !text.includes('login/oauth') && !text.includes(TOKEN), where);
    }

    settings = await s.page('/settings?copilot=test');
    assert.match(settings, /Test passed\. Copilot answered\./);
    assert.match(settings, /Copilot, and Claude for Job hunt/);
    assert.match(settings, /With Copilot, each part sends GitHub:.*Copilot stops when the limit of your plan is used up/);
    assert.doesNotMatch(settings, /With Codex/);
    const saved = await post(s.app.port, '/career/do/ai-set', 'ai=copilot');
    assert.equal(saved.status, 303);
    assert.match(await s.page('/settings?saved=ai'), /Saved\. Copilot now does everything except Job hunt\./);

    // a changed program file: back to "not tested", and it cannot be chosen again until it was tested
    utimesSync(s.program, new Date(), new Date(Date.now() + 5000));
    assert.match(await s.page('/settings'), /Not tested/);
    assert.equal((await post(s.app.port, '/career/do/ai-set', 'ai=copilot')).status, 409);
    await post(s.app.port, '/career/do/copilot-check');
    await s.until('>Signed in<', '/settings');
    assert.equal(calls(s.root).filter((c) => c.args[0] === '--version').length, 2, 'once per program file');

    writeFileSync(join(s.folder, 'kept.txt'), 'keep');
    assert.equal((await post(s.app.port, '/career/do/copilot-sign-out')).status, 303);
    assert.deepEqual(readdirSync(s.folder), ['kept.txt']);
    assert.match(await s.page('/settings'), /Copilot is not signed in for Ownbuddy\./);
  } finally { console.log = log; console.error = error; }
});

test('a wrong address, or a second different one, ends the sign in; no link is ever drawn', async () => {
  for (const prints of [address({ scope: 'repo admin:org' }), address({}, 'https://github.example.invalid/login/oauth/authorize'), `${address()}\n${address({ state: 'another' })}`]) {
    const s = await setup({ prints, login: 'hang' });
    await s.start();
    await s.until('The sign in did not work.');
    const page = await s.page();
    assert.doesNotMatch(page, /Open GitHub|MADE-UP-STATE/);
    const pid = await pidIn(join(s.root, 'login.pid'));
    await wait(() => !alive(pid) && readdirSync(s.temp).length === 0);
    assert.equal(existsSync(s.folder), false);
    assert.ok(!everything(s.f.dataDir).includes('login/oauth'));
  }
});

test('the address check: every rule of it', () => {
  assert.equal(goodAddress(address(), 3000), true);
  assert.equal(goodAddress(address({ scope: 'repo' }), 3000), true);
  const bad = {
    http: address({}, 'http://github.com/login/oauth/authorize'), host: address({}, 'https://github.com.evil.invalid/login/oauth/authorize'), path: address({}, 'https://github.com/login/oauth/x'),
    user: address({}, 'https://me' + '@github.com/login/oauth/authorize'), empty: address({}, 'https://@github.com/login/oauth/authorize'), port: address({}, 'https://github.com:444/login/oauth/authorize'), written443: address({}, 'https://github.com:443/login/oauth/authorize'),
    fragment: `${address()}#x`, client: address({ client_id: 'another' }), scope: address({ scope: 'repo delete_repo' }), noScope: address({ scope: null }), method: address({ code_challenge_method: 'plain' }),
    noState: address({ state: null }),
    upper: `${address()}&Scope=delete_repo`, brackets: `${address()}&scope%5B%5D=delete_repo`, index: `${address()}&SCOPE[0]=delete_repo`, otherId: `${address()}&Client_ID=another`,
    otherBack: `${address()}&redirect_uri[]=x`, otherState: `${address()}&State=x`, otherChallenge: `${address()}&Code_Challenge=x`, otherMethod: `${address()}&code_challenge_method[a]=plain`,
    blankScope: address({ scope: ' ' }), commaScope: address({ scope: ',' }), noChallenge: address({ code_challenge: null }), doubled: `${address()}&scope=repo`, doubledRedirect: `${address()}&redirect_uri=http%3A%2F%2F127.0.0.1%3A52011%2Fcallback`,
    lowPort: address({ redirect_uri: 'http://127.0.0.1:1023/callback' }), highPort: address({ redirect_uri: 'http://127.0.0.1:65536/callback' }), name: address({ redirect_uri: 'http://localhost:52011/callback' }),
    elsewhere: address({ redirect_uri: 'http://example.invalid:52011/callback' }), otherPath: address({ redirect_uri: 'http://127.0.0.1:52011/x' }), own: address({ redirect_uri: 'http://127.0.0.1:3000/callback' }), text: 'not an address',
  };
  for (const [name, a] of Object.entries(bad)) assert.equal(goodAddress(a, 3000), false, name);
  assert.deepEqual(addressesIn('see https://a.invalid/x. and https://b.invalid/half'), ['https://a.invalid/x']);
});

test('the address is drawn only for a browser on this Mac', async () => {
  const from = (remoteAddress, headers = {}) => onThisMac({ socket: { remoteAddress }, headers });
  assert.deepEqual([from('127.0.0.1'), from('::1'), from('::ffff:127.0.0.1'), from('192.168.1.7'), from('127.0.0.1', { 'x-forwarded-for': '192.168.1.7' })], [true, true, true, false, false]);
  const signIn = { get: () => ({ phase: 'waiting', ai: 'copilot' }), copilotAddress: () => address() };
  assert.match((await signInPage({ signIn, local: true })).body.__html, /Open GitHub to sign in/);
  const away = (await signInPage({ signIn, local: false })).body.__html;
  assert.match(away, /only be finished in a browser on this Mac/);
  assert.doesNotMatch(away, /github\.com|MADE-UP-STATE/);
  assert.equal(pageType('/sign-in/copilot?x=1'), '/sign-in/copilot');
});

test('every way a sign in ends has its words', async () => {
  const ctx = (phase) => ({ csrf: CSRF, signIn: { get: () => ({ phase, ai: 'copilot', runId: '' }), copilotAddress: () => '' } });
  const table = { failed: 'The sign in did not work. Nothing was changed, and Claude works as before.', cancelled: 'You stopped the sign in.', timeout: 'took too long and was stopped', missing: 'Copilot is not installed on this computer.',
    unsigned: 'not signed by GitHub', old: 'too old for Ownbuddy', new: 'newer than Ownbuddy has tested', 'no-lock': 'So Copilot stays off', space: 'less than 1 GB free', backup: 'out of Time Machine' };
  for (const [phase, text] of Object.entries(table)) {
    const html = (await signInPage(ctx(phase))).body.__html;
    assert.ok(html.includes(text), phase);
    assert.equal(/copilot-signin-start/.test(html), !['missing', 'unsigned', 'old', 'new', 'no-lock'].includes(phase), phase);
    assert.match(html, /Back to Settings/);
  }
  assert.match((await signInPage(ctx('waiting'))).body.__html, /getting GitHub’s page ready[\s\S]*copilot-signin-cancel/);
  assert.match((await signInPage(ctx('confirming'))).body.__html, /You signed in\. Checking that Copilot answers\./);
});

test('Cancel, the time limit and a failed login leave nothing behind', async () => {
  for (const [plan, extra, stop, text] of [[{ login: 'hang' }, {}, true, 'You stopped the sign in.'], [{ login: 'hang' }, { signInTimeoutMs: 3000 }, false, 'took too long'], [{ login: 'fail' }, {}, false, 'The sign in did not work.']]) {
    const s = await setup(plan, extra);
    s.finish();
    await s.start();
    const pid = await pidIn(join(s.root, 'login.pid'));
    if (stop) await post(s.app.port, '/career/do/copilot-signin-cancel');
    await s.until(text);
    await wait(() => !alive(pid) && readdirSync(s.temp).length === 0);
    assert.equal(existsSync(s.folder), false);
  }
});

test('the version is asked without holding up the server, and Cancel works while it is asked', async () => {
  const s = await setup({ slow: 1500 });
  const at = Date.now();
  await s.start();
  assert.match(await s.page(), /getting GitHub’s page ready/);
  assert.equal((await get(s.app.port, '/reminders')).status, 200);
  assert.ok(Date.now() - at < 1200, `${Date.now() - at} ms`);
  await post(s.app.port, '/career/do/copilot-signin-cancel');
  await wait(() => readdirSync(s.temp).length === 0);
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(calls(s.root).filter((c) => c.args[0] === 'login'), []);
  assert.match(await s.page(), /You stopped the sign in\./);
});

test('one sign in at a time across the three AIs', async () => {
  const codexProgram = (s) => createCodex({ candidates: [join(s, 'none')], env: { HOME: s } });
  const home = makeFakeRoot();
  cleanups.push(() => rmSync(home.root, { recursive: true, force: true }));
  const s = await setup({ login: 'hang' }, { claude: 'exec sleep 20', more: { codex: codexProgram(realpathSync(home.root)) } });
  await s.start();
  await pidIn(join(s.root, 'login.pid'));
  await post(s.app.port, '/career/do/signin-start');
  await post(s.app.port, '/career/do/codex-signin-start');
  for (const path of ['/sign-in', '/sign-in/codex']) assert.match(await s.page(path), /A sign in to Copilot is open/, path);
  await post(s.app.port, '/career/do/copilot-signin-cancel');
  await post(s.app.port, '/career/do/signin-start');
  await s.start();
  assert.match(await s.page(), /A sign in to Claude is open/);
  assert.equal(calls(s.root).filter((c) => c.args[0] === 'login').length, 1);
  await post(s.app.port, '/career/do/signin-cancel');
});

test('while Copilot is not in the registry only its "Mac only" row shows and every address is "Not found"', async () => {
  const s = await setup({}, { registered: false });
  for (const path of ['/sign-in/copilot', '/sign-in/copilot/set-up']) assert.equal((await get(s.app.port, path)).status, 404, path);
  for (const action of ['copilot-signin-start', 'copilot-signin-cancel', 'copilot-sign-out', 'copilot-check']) assert.equal((await post(s.app.port, `/career/do/${action}`)).status, 404, action);
  assert.equal((await post(s.app.port, '/career/do/ai-set', 'ai=copilot')).status, 409);
  const settings = await s.page('/settings');
  assert.match(settings, /<strong>GitHub Copilot<\/strong> <span[^>]*>Beta<\/span> <span[^>]*>Mac only<\/span><p class="note">[^<]*only on a Mac for now\.<\/p><\/div><\/li>/);
  assert.doesNotMatch(settings, /Set up Copilot|copilot-check|sign-in\/copilot/);
  const signIn = createSignIn({ stateDir: '/nowhere', dataDir: '/nowhere', getRuns: () => null });
  signIn.startCopilot();
  assert.deepEqual([signIn.hasCopilot, signIn.get(), signIn.copilotProgram()], [false, { phase: 'idle', runId: '', checkId: '' }, '']);
});

test('the version question has a 30 second limit, and a failed one is asked again', async () => {
  const s = await setup();
  const asked = [];
  let fail = true;
  const copilot = createCopilot({ block: () => ({ wrap: ['w', 'rules'], offline: ['o'] }), sign: () => {}, temp: s.temp, env: { HOME: s.root },
    places: { arch: 'arm64', prefixes: [join(s.root, 'npm')], brews: [] }, ask: async (...a) => { asked.push(a); if (fail) throw new Error('killed'); return '1.0.128'; } });
  const opts = { dataDir: s.f.dataDir, jobSearchDir: s.f.jobSearchDir };
  await copilot.prepare(opts);
  assert.equal(asked[0][3], 30000);
  assert.throws(() => copilot.signIn.start(opts), { message: words.FAILED });
  fail = false;
  await copilot.prepare(opts);
  assert.equal(copilot.prepare(opts), null);
  copilot.signIn.start(opts).over();
  assert.equal(asked.length, 2);
  assert.deepEqual(readdirSync(s.temp), []);
});

test('Claude is denied the stored file by name only once there is one', async () => {
  const s = await setup();
  const folders = { scope: 'localReadOnly', prompt: 'x', addDir: join(s.f.dataDir, 'career'), jobSearchDir: s.f.jobSearchDir };
  const was = process.env.HOME;
  process.env.HOME = s.root;
  try {
    const before = claudeCliArgs(folders);
    mkdirSync(s.folder, { recursive: true });
    assert.deepEqual(claudeCliArgs(folders), before);
    writeFileSync(s.stored, TOKEN);
    const rule = `Read(/${s.stored})`;
    assert.deepEqual(copilotDeny(), [rule]);
    const now = claudeCliArgs(folders);
    assert.ok(now.at(-1).split(',').includes(rule));
    assert.deepEqual(now.slice(0, -1), before.slice(0, -1));
  } finally { process.env.HOME = was; }
});
