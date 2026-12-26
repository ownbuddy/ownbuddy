// The choice of AI and the Codex part of Settings, through the real server with a made-up codex program.
// Never the real codex, never a real sign in, only temporary folders.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createCodex, OFF, SEEN_ON } from '../src/run/providers/codex.mjs';
import { registryFor } from '../src/run/providers/index.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'f'.repeat(64);
const PARTS = ['learn', 'notes', 'letters', 'reminders', 'expenses', 'people'];
const ALL_CODEX = { default: 'claude', areas: Object.fromEntries(PARTS.map((p) => [p, 'codex'])) };
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

function post(port, action, fields = {}, token = TOKEN) {
  return new Promise((ok, fail) => {
    const b = new URLSearchParams({ csrf: token, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port, path: `/career/do/${action}`, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

// plan.json beside the program says what it does. Every call is written to calls.ndjson.
const FAKE = (root) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const root = ${JSON.stringify(root)};
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plan.json'), 'utf8'));
const args = process.argv.slice(2);
let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ args, stdin }) + '\\n');
if (args[0] === '--version') process.stdout.write(plan.version);
else if (args[0] === 'features') { const off = args.filter((a, i) => args[i - 1] === '--disable'); process.stdout.write(plan.features.map((n) => n.padEnd(40) + 'stable  ' + !off.includes(n)).join('\\n') + '\\n'); }
else if (args.includes('status')) { process.stderr.write(plan.said); process.exitCode = plan.status; }
else if (args.includes('login')) fs.writeFileSync(path.join(process.env.CODEX_HOME, 'auth.json'), '{"tokens":"MADE-UP-TOKEN"}');
else { process.stdout.write(plan.lines.map((l) => JSON.stringify(l)).join('\\n') + '\\n'); if (plan.hang) setTimeout(() => {}, 1500); else process.exitCode = plan.code; }
`;

const answer = (text) => ({ type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text } });
const GOOD = { version: 'codex-cli 0.178.0\n', said: 'Logged in using ChatGPT\n', status: 0, code: 0,
  lines: [{ type: 'thread.started', thread_id: 't' }, { type: 'turn.started' }, answer('MADE-UP-ANSWER'), { type: 'turn.completed', usage: { input_tokens: 9, output_tokens: 1 } }] };

// signedIn: there is a sign in file already. block: false = Codex cannot be locked. installed: false = no program.
async function setup({ plan = {}, signedIn = true, block = true, installed = true, registered = true, signed = true } = {}) {
  const f = makeFakeRoot();
  const say = (more) => writeFileSync(join(f.root, 'plan.json'), JSON.stringify({ ...GOOD, features: [...new Set([...OFF, ...SEEN_ON])], ...plan, ...more }));
  say({});
  const program = join(f.root, 'codex');
  if (installed) { writeFileSync(program, FAKE(f.root)); chmodSync(program, 0o755); }
  const own = join(realpathSync(f.root), 'Library', 'Application Support', 'Ownbuddy', 'codex');
  if (signedIn) { mkdirSync(own, { recursive: true }); writeFileSync(join(own, 'auth.json'), '{}'); }
  const lock = () => ({ wrap: ['/usr/bin/env', 'MADE_UP_LOCK=on'], offline: ['/usr/bin/env', 'MADE_UP_LOCK=offline'] });
  const codex = createCodex({ candidates: [program], env: { HOME: f.root, USER: 'made-up' }, sign: () => { if (!signed) throw new Error('no'); }, ...(block && { block: lock }) });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: join(f.root, 'no-claude'), ...(registered ? { providers: { codex } } : { registry: registryFor('linux') }) } });
  cleanups.push(async () => { await app.close(); rmSync(f.root, { recursive: true, force: true }); });
  const stateDir = join(f.dataDir, 'ui-state');
  const file = join(stateDir, 'settings.json');
  const page = async (path = '/settings') => (await get(app.port, path)).body;
  const card = async (path) => /<section class="gr-settings" id="ai">.*?<\/section>/s.exec(await page(path))[0];
  const settings = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
  const keep = (value) => { mkdirSync(stateDir, { recursive: true }); writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  const calls = () => (existsSync(join(f.root, 'calls.ndjson')) ? readFileSync(join(f.root, 'calls.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const until = async (words, path = '/settings') => {
    const t = Date.now();
    for (;;) {
      const body = await page(path);
      if (body.includes(words)) return body;
      if (Date.now() - t > 10000) throw new Error(`not on ${path}: ${words}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  // Presses Test Codex and waits for the run to end.
  const tested = async () => {
    const r = await post(app.port, 'codex-check');
    assert.deepEqual([r.status, r.headers.location], [303, '/settings?codex=test#ai']);
    const t = Date.now();
    while ((await page()).includes('Ownbuddy is testing Codex.')) {
      if (Date.now() - t > 10000) throw new Error('the test did not end');
      await new Promise((ok) => setTimeout(ok, 40));
    }
  };
  // What the page sends: the radio and every select, as the browser does even when the selects are not shown.
  const save = (fields = {}, was = 'claude') => post(app.port, 'ai-set', { ...Object.fromEntries(PARTS.map((p) => [`part-${p}`, was])), ...fields });
  return { f, app, page, card, settings, keep, calls, until, tested, save, say, file };
}

test('on a system without Codex in the registry: the card as before, no set up page, no action, nothing about the test', async () => {
  const s = await setup({ registered: false });
  const card = await s.card();
  assert.match(card, /Ownbuddy works with Claude\. The others are not ready yet, so you cannot choose them\./);
  assert.match(card, /<strong>Codex<\/strong> <span class="badge badge-warn">Under development<\/span><p class="note">An AI from OpenAI, the makers of ChatGPT\.<\/p>/);
  assert.doesNotMatch(card, /<(form|button|input|select|a)\b/);
  assert.doesNotMatch(await s.page(), /ai-choice\.js|codex-check|ai-set|\/sign-in\/codex/);
  assert.match(await s.page('/career/settings'), /Other AIs are under development: Ollama, Codex, Copilot, Gemini\./);
  const unknown = await get(s.app.port, '/no-such-page');
  for (const path of ['/sign-in/codex', '/sign-in/codex/set-up']) {
    const r = await get(s.app.port, path);
    assert.deepEqual([r.status, r.body], [404, unknown.body], path);
  }
  const none = await post(s.app.port, 'no-such-action');
  for (const action of ['ai-set', 'codex-check']) {
    const r = await post(s.app.port, action, { ai: 'codex' });
    assert.deepEqual([r.status, r.body], [none.status, none.body], action);
  }
  assert.deepEqual([s.settings(), s.calls()], [{}, []]);
});

test('before Codex is set up: the card, "Good to know first" and the only way into the sign in', async () => {
  const s = await setup({ signedIn: false });
  const card = await s.card();
  for (const words of ['Claude does every task unless you choose another AI here.', 'An AI from Anthropic. It can do every task.', '>Ready</span>', '>Beta</span> <span class="badge badge-neutral">Not set up</span>',
    'It needs ChatGPT Plus or higher. Not yet tried with a real ChatGPT account.', 'href="/sign-in/codex/set-up">Set up Codex</a>']) assert.ok(card.includes(words), words);
  assert.equal(card.match(/Under development/g).length, 3);
  assert.doesNotMatch(card, /ai-set|Which AI does the work/);
  assert.match(await s.page('/career/settings'), /Other AIs are under development: Ollama, Copilot, Gemini\./);
  const know = await s.page('/sign-in/codex/set-up');
  for (const words of ['<h2>Good to know first</h2>', 'Not yet tried with a real ChatGPT account.', '<strong>your words and what that part needs</strong>', 'every person you saved (up to 300), with name, relation, birthday and the start of their notes', 'up to 13 months of totals per category',
    'the notes and call transcripts of that topic', 'Documents: one letter.', 'the notes and questions of the topic you ask about', 'Reminders: what you type.', 'Codex may ask you to sign in again from time to time, or stop working when it renews your sign in.', '<strong>may use it to train its AI</strong>',
    '“Improve the model for everyone”', '<strong>Plus or higher</strong>', 'Codex cannot open your files or change anything.', 'Ownbuddy was tested with Codex 0.178.0 from Homebrew. Another version may be refused.',
    'Ownbuddy never sees your password.', 'action="/career/do/codex-signin-start"', '>Sign in to Codex</button>', 'Not now</a>']) assert.ok(know.includes(words), words);
  const signIn = await s.page('/sign-in/codex');
  assert.doesNotMatch(signIn, /codex-signin-start/);
  assert.match(signIn, /href="\/sign-in\/codex\/set-up">Good to know first<\/a>/);
  assert.deepEqual(s.calls(), []); // drawing starts no program
});

test('each thing that can be wrong has its own words on the card', async () => {
  const cases = [
    ['not installed', { installed: false }, false, ['Not installed', 'Ownbuddy needs the version from Homebrew', '<code>brew install --cask codex</code>', 'tested with Codex 0.178.0 from Homebrew', 'open brew.sh in your browser', 'Check again']],
    ['cannot be locked', { block: false }, false, ['>Off</span>', 'cannot make sure that Codex sees only the text for its task', 'Claude works as before.']],
    ['too old', { plan: { version: 'codex-cli 0.100.0\n' } }, true, ['Too old', '<code>brew upgrade --cask codex</code>', 'Check again']],
    ['too new', { plan: { features: ['a_new_feature'] } }, true, ['Too new', 'newer than Ownbuddy has tested', 'Check for an Ownbuddy update']],
    ['not signed by OpenAI', { signed: false }, true, ['>Off</span>', 'not signed by OpenAI']],
    ['not signed in', { plan: { said: 'Not logged in\n', status: 1 } }, true, ['Not set up', 'Codex is not signed in with your ChatGPT account.', 'Set up Codex']],
    ['no answer', { plan: { code: 1, lines: [{ type: 'turn.failed', error: { message: 'MADE-UP-REFUSAL' } }] } }, true, ['No answer', 'did not answer the test. Often this means that your ChatGPT plan does not include Codex.', 'Test again', 'Sign in with another account']],
    ['stopped', { plan: { lines: [{ type: 'item.completed', item: { id: 'i', type: 'command_execution', command: 'ls' } }] } }, true, ['Stopped', 'Ownbuddy stopped Codex.', 'Its answer was thrown away, and nothing was changed.']],
  ];
  for (const [name, how, run, words] of cases) {
    const s = await setup(how);
    if (run) await s.tested();
    const card = await s.card();
    for (const w of words) assert.ok(card.includes(w), `${name}: ${w}`);
    assert.doesNotMatch(card, /ai-set|MADE-UP/, name);
    const r = await s.save({ ai: 'codex' });
    assert.equal(r.status, 409, name);
    assert.equal(s.settings().ai, undefined, name);
  }
});

test('waiting for the test, then passed: one fixed sentence to Codex, and the choice appears', async () => {
  const s = await setup();
  let card = await s.card();
  assert.match(card, /Not tested/);
  assert.match(card, /Test Codex once before you choose it\./);
  assert.doesNotMatch(card, /ai-set/);
  await s.tested();
  const run = s.calls().find((c) => c.args[0] === 'exec');
  assert.equal(run.stdin, 'You have no tools. Answer only from the text below.\n\nReply with the single word: ready');
  assert.equal(s.settings().codexCheck.state, 'passed');
  assert.match(await s.page('/settings?codex=test'), /Test passed\. Codex answered\./);
  card = await s.card();
  for (const words of ['Signed in</span>', 'Test Codex</button>', 'Which AI does the work', 'Claude for everything', 'Codex, and Claude for Job hunt', 'Their text goes to OpenAI.', 'Choose for each part', '<h3>The AIs</h3>',
    'value="claude" checked', 'never changes to another AI by itself']) assert.ok(card.includes(words), words);
  for (const p of PARTS) assert.match(card, new RegExp(`<label for="part-${p}">[^<]+ <select id="part-${p}" name="part-${p}">`));
  assert.doesNotMatch(card, /part-career|Job hunt<\/label>|MADE-UP/);
  const calls = s.calls().length;
  await s.page();
  assert.equal(s.calls().length, calls);
  assert.equal((await get(s.app.port, '/static/ai-choice.js')).status, 200);
});

test('a test that runs says so, and a second press starts no second one', async () => {
  const s = await setup({ plan: { hang: true } });
  await post(s.app.port, 'codex-check');
  await post(s.app.port, 'codex-check');
  const body = await s.until('Ownbuddy is testing Codex. This page checks by itself.');
  assert.match(body, /http-equiv="refresh"/);
  await s.until('Test Codex');
  assert.ok(s.calls().filter((c) => c.args[0] === 'exec').length <= 1);
});

test('saving: the choice above alone decides, the selects only for "Choose for each part", and Claude for everything removes the key', async () => {
  const s = await setup();
  s.keep({ claudeLanes: 2, look: 'classic' });
  await s.tested();
  const saved = async (fields, was, ai) => {
    const r = await s.save(fields, was);
    assert.deepEqual([r.status, r.headers.location], [303, '/settings?saved=ai#ai'], r.body);
    assert.deepEqual(s.settings().ai, ai);
    assert.deepEqual([s.settings().claudeLanes, s.settings().look, s.settings().codexCheck.state], [2, 'classic', 'passed']);
  };
  await saved({ ai: 'codex' }, 'claude', ALL_CODEX); // the selects count for nothing here
  let page = await s.page('/settings?saved=ai');
  assert.match(page, /Saved\. Codex now does everything except Job hunt\./);
  assert.match(page, /href="\/letters">Try it with a letter/);
  assert.match(page, /value="codex" checked/);
  await saved({ ai: 'parts', 'part-notes': 'claude' }, 'codex', { default: 'claude', areas: Object.fromEntries(PARTS.filter((p) => p !== 'notes').map((p) => [p, 'codex'])) });
  page = await s.page('/settings?saved=ai');
  assert.match(page, /Saved\. Codex now does: Study notes, Documents, Reminders, Expenses, Friends &amp; family\. Claude does the rest\./);
  assert.match(page, /value="parts" checked/);
  await saved({ ai: 'claude', 'part-people': 'codex' }, 'codex', undefined);
  assert.equal('ai' in s.settings(), false);
  assert.match(await s.page('/settings?saved=ai'), /Saved\. Claude does everything again\. Old answers from Codex keep its name\./);
  await saved({ ai: 'parts', 'part-letters': 'codex' }, 'claude', { default: 'claude', areas: { letters: 'codex' } });
});

test('refused: an unknown AI, Job hunt, no token, and a damaged settings file, which stays as it was', async () => {
  const s = await setup();
  await s.tested();
  for (const fields of [{ ai: 'ollama' }, { 'part-notes': 'gemini' }, { 'part-career': 'codex' }, { ai: 'parts', 'part-notes': 'x' }]) assert.equal((await s.save(fields)).status, 400, JSON.stringify(fields));
  assert.equal((await post(s.app.port, 'ai-set', {})).status, 400);
  assert.equal((await post(s.app.port, 'ai-set', { ai: 'codex' }, '')).status, 403);
  assert.equal((await post(s.app.port, 'codex-check', {}, '')).status, 403);
  assert.equal(s.settings().ai, undefined);
  s.keep('{ damaged');
  for (const ai of ['codex', 'claude']) {
    const r = await s.save({ ai });
    assert.equal(r.status, 500, ai);
    assert.match(r.body, /Your settings file could not be read, so nothing was changed\./);
  }
  assert.equal(readFileSync(s.file, 'utf8'), '{ damaged');
});

test('a saved choice keeps a way back to Claude when Codex is signed out or the choice makes no sense', async () => {
  const s = await setup({ signedIn: false });
  s.keep({ ai: ALL_CODEX });
  let card = await s.card();
  assert.match(card, /Not set up/);
  assert.match(card, /action="\/career\/do\/ai-set"/);
  assert.equal((await s.save({ ai: 'codex' }, 'codex')).status, 409);
  assert.equal((await s.save({ ai: 'claude' }, 'codex')).status, 303);
  assert.equal(s.settings().ai, undefined);
  s.keep({ ai: 'nonsense' });
  card = await s.card();
  assert.match(card, /Your saved choice could not be understood\./);
  assert.equal((await s.save({ ai: 'claude' })).status, 303);
  assert.equal(s.settings().ai, undefined);
});

test('a sign in that worked starts the test once and says how it went', async () => {
  const s = await setup({ signedIn: false });
  await post(s.app.port, 'codex-signin-start');
  const done = await s.until('You are signed in, and Codex answered the test.', '/sign-in/codex');
  for (const words of ['Claude still does all your tasks. Choose now what Codex should do.', 'href="/settings#ai">Choose what Codex does', '>Later</a>', 'codex logout']) assert.ok(done.includes(words), words);
  assert.equal(s.calls().filter((c) => c.args[0] === 'exec').length, 1);
  assert.match(await s.card(), /Signed in<\/span>/);

  const bad = await setup({ signedIn: false, plan: { code: 1, lines: [{ type: 'turn.failed', error: { message: 'no' } }] } });
  await post(bad.app.port, 'codex-signin-start');
  const failed = await bad.until('did not answer the test', '/sign-in/codex');
  assert.match(failed, /Open Settings/);
  assert.doesNotMatch(failed, /Choose what Codex does/);
});
