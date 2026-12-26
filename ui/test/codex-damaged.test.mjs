// A settings file that cannot be read or understood stops the AI tasks only when Codex may have been chosen: the file
// names it, or Ownbuddy's own Codex folder holds a sign in. Then Settings offers "Use Claude for everything", which keeps
// the old file beside a fresh one. A made-up Codex with no program, a fake Claude, temp folders only. No AI, no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { get, startApp, writeFiles } from './helpers.mjs';
import { createCodex } from '../src/run/providers/codex.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'a'.repeat(64);
const cleanups = [];
after(() => cleanUp(cleanups));
const CUT = '{"claudeLanes": 2, "ai": {"default": "claude", "areas": {"letters": "claude"';
const CUT_CODEX = '{"ai": {"areas": {"letters": "Codex"';
const NOT_ROOT = process.getuid?.() !== 0; // root reads and writes everything

async function world({ settings, signedIn = false } = {}) {
  const f = makeFakeRoot();
  const state = join(f.dataDir, 'ui-state');
  mkdirSync(state, { recursive: true });
  const file = join(state, 'settings.json');
  if (settings !== undefined) writeFileSync(file, settings);
  if (signedIn) writeFiles(f.root, { 'Library/Application Support/Ownbuddy/codex/auth.json': '{}' });
  const fc = makeFakeClaude(f.root);
  const codex = createCodex({ candidates: [], env: { HOME: f.root, USER: 'made-up' } });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, claudeReady: () => true, runsOptions: { claudePath: fc.path, providers: { codex } } });
  cleanups.push(async () => { chmodSync(state, 0o700); await app.close(); });
  const press = async (path, fields = {}) => {
    const res = await fetch(`http://localhost:${app.port}${path}`, { method: 'POST', body: new URLSearchParams({ csrf: TOKEN, ...fields }), redirect: 'manual', headers: { origin: `http://localhost:${app.port}`, cookie: `lo_csrf=${TOKEN}` } });
    return { status: res.status, to: res.headers.get('location') ?? '', body: await res.text() };
  };
  const ask = () => press('/learn/ask', { text: 'what is an index' });
  const card = async (path = '/settings') => (await get(app.port, path)).body;
  const reset = () => press('/career/do/ai-reset');
  const kept = () => readdirSync(state).filter((n) => n.startsWith('settings.json.damaged-')).sort();
  return { f, state, file, press, ask, card, reset, kept };
}

test('a damaged file that does not name Codex, with no sign in: Claude does the task and no warning shows', async () => {
  for (const settings of [CUT, '', '[]']) {
    const w = await world({ settings });
    assert.match((await w.ask()).to, /^\/learn\/ask\//, settings);
    assert.doesNotMatch(await w.card(), /Use Claude for everything<\/button>|could not be read or understood/, settings);
    assert.equal((await w.reset()).status, 303);
    assert.deepEqual([w.kept(), readFileSync(w.file, 'utf8')], [[], settings]);
  }
});

test('a damaged file that names Codex, or with a sign in: nothing is sent, and the sentence names Settings', async () => {
  for (const [settings, signedIn] of [[CUT_CODEX, false], [CUT, true], [CUT_CODEX, true]]) {
    const w = await world({ settings, signedIn });
    const r = await w.ask();
    assert.equal(r.status, 400, settings);
    assert.match(r.body, /could not be understood, so nothing was sent to any AI\. Open Settings, AI, to fix it\./);
    const card = await w.card();
    for (const want of ['Your settings file could not be read or understood.', 'keeps the old file beside the new one', 'your other settings go back to normal', 'action="/career/do/ai-reset"', '>Use Claude for everything</button>']) assert.ok(card.includes(want), want);
  }
});

test('the button keeps the old file byte for byte and writes a fresh one; a second press does nothing', async () => {
  const bytes = Buffer.concat([Buffer.from(CUT_CODEX), Buffer.from([0, 0xff, 0x0a])]);
  const w = await world({ settings: bytes, signedIn: true });
  const first = await w.reset();
  assert.deepEqual([first.status, first.to], [303, '/settings?saved=fresh#ai']);
  assert.equal(readFileSync(w.file, 'utf8'), '{}\n');
  assert.equal(w.kept().length, 1);
  assert.match(w.kept()[0], /^settings\.json\.damaged-\d{4}-\d{2}-\d{2}-\d{6}$/);
  assert.ok(readFileSync(join(w.state, w.kept()[0])).equals(bytes));
  assert.equal((await w.reset()).status, 303);
  assert.equal(w.kept().length, 1);
  assert.match((await w.ask()).to, /^\/learn\/ask\//);
  assert.match(await w.card('/settings?saved=fresh'), /Done\. Claude does every task\./);
  assert.doesNotMatch(await w.card(), /could not be read or understood/);
  writeFileSync(w.file, CUT_CODEX); // damaged again: the first copy is not written over
  await w.reset();
  assert.equal(w.kept().length, 2);
  assert.ok(readFileSync(join(w.state, w.kept()[0])).equals(bytes));
});

test('a readable file whose "ai" entry is not understood still refuses, and has the same way out', async () => {
  const w = await world({ settings: '{"ai": 5}' });
  assert.equal((await w.ask()).status, 400);
  assert.match(await w.card(), />Use Claude for everything<\/button>/);
  await w.reset();
  assert.equal(readFileSync(join(w.state, w.kept()[0]), 'utf8'), '{"ai": 5}');
  assert.match((await w.ask()).to, /^\/learn\/ask\//);
});

test('a file without the right to read it: Claude runs without a sign in; with one the button keeps it as it was', { skip: !NOT_ROOT }, async () => {
  const alone = await world({ settings: CUT_CODEX });
  chmodSync(alone.file, 0o000);
  assert.match((await alone.ask()).to, /^\/learn\/ask\//);
  const w = await world({ settings: CUT_CODEX, signedIn: true });
  chmodSync(w.file, 0o000);
  assert.match((await w.ask()).body, /Your settings file could not be read.*Open Settings, AI/);
  assert.equal((await w.reset()).status, 303);
  const old = join(w.state, w.kept()[0]);
  assert.equal(statSync(old).mode & 0o777, 0);
  chmodSync(old, 0o600);
  assert.equal(readFileSync(old, 'utf8'), CUT_CODEX);
  assert.equal(readFileSync(w.file, 'utf8'), '{}\n');
});

test('when the copy cannot be made, nothing is overwritten', { skip: !NOT_ROOT }, async () => {
  const w = await world({ settings: CUT_CODEX });
  chmodSync(w.state, 0o500);
  const r = await w.reset();
  assert.equal(r.status, 500);
  assert.match(r.body, /could not be kept, so nothing was changed/);
  chmodSync(w.state, 0o700);
  assert.deepEqual([w.kept(), readFileSync(w.file, 'utf8')], [[], CUT_CODEX]);
  const folder = await world({ signedIn: true });
  mkdirSync(folder.file);
  assert.equal((await folder.reset()).status, 500);
  assert.ok(existsSync(folder.file) && statSync(folder.file).isDirectory());
  assert.deepEqual(folder.kept(), []);
});
