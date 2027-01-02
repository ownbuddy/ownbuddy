// Putting a backup back, the whole way, with real processes: the app, its restore program, a made-up restart, then the
// real server.mjs. Processes are killed (kill -9) at each stage and started again. Made-up data in temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFakeRoot } from './fake-job-search.mjs';
import { get } from './helpers.mjs';
import { readCare } from '../../scripts/care/care-state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, '..', 'server.mjs');
const DRIVER = join(HERE, 'fixtures', 'restore-driver.mjs');
const DIE = join(HERE, 'fixtures', 'restore-die.mjs');

function put(dir, rel, text) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function world(t) {
  const f = makeFakeRoot();
  const data = f.dataDir;
  put(data, 'notes/note.md', 'from the backup');
  put(data, 'reminders.md', '- made up');
  const home = mkdtempSync(join(tmpdir(), 'ob-home-'));
  const env = {
    PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT ?? 'child',
    OWNBUDDY_DATA_DIR: data, OWNBUDDY_ROOT: f.root, OWNBUDDY_BACKUP_DIR: join(home, 'MARKER-place'), OWNBUDDY_UPDATE_CHECK: '0', OWNBUDDY_PHONE: '0',
  };
  const started = [];
  t.after(async () => {
    await Promise.all(started.map((c) => stop(c)));
    for (const dir of [f.root, home]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });
  const read = (rel) => (existsSync(join(data, rel)) ? readFileSync(join(data, rel), 'utf8') : null);
  return { f, data, home, env, started, read };
}
const ended = (child) => new Promise((ok) => (child.exitCode !== null || child.signalCode ? ok() : child.once('exit', ok)));
const stop = async (child) => { child.kill('SIGKILL'); await ended(child); };

// Runs the driver to its end: { words, signal }.
function drive(w, extra = {}) {
  const child = spawn(process.execPath, [DRIVER], { env: { ...w.env, ROOT: w.f.root, DATA: w.data, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  w.started.push(child);
  let out = '';
  let err = '';
  child.stdout.on('data', (c) => (out += c));
  child.stderr.on('data', (c) => (err += c));
  return new Promise((ok) => child.once('close', (code, signal) => ok({ code, signal, err, words: out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) })));
}
const word = (r, name) => r.words.find((x) => x.word === name);

// A port of this test process alone, below the numbers a computer hands out by itself (Linux from 32768, macOS from 49152).
// A port the computer hands out could go to another test between this look and the start of the server.
let nextPort = 12000 + (process.pid % 200) * 100;
const freePort = () => new Promise((ok) => {
  const s = createServer();
  s.on('error', () => s.listen(++nextPort, '127.0.0.1'));
  s.listen(++nextPort, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

// Starts the real server.mjs. { port, child, up }: up is false when it ended before it listened.
async function server(w, extra = {}, args = []) {
  const port = await freePort();
  const child = spawn(process.execPath, [...args, SERVER], { env: { ...w.env, PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  w.started.push(child);
  child.stderr.resume();
  const up = await new Promise((ok) => {
    child.stdout.on('data', (c) => { if (String(c).includes('http://localhost')) ok(true); });
    child.once('exit', () => ok(false));
  });
  return { port, child, up };
}
// Starts again until the app is open (a restore program left behind is waited for), then gives the Restore page.
async function startAgain(w, extra) {
  const s = await server(w, extra);
  assert.equal(s.up, true);
  let page = await get(s.port, '/restore');
  while (/<title>Putting your files back/.test(page.body)) page = await get(s.port, '/restore');
  return { ...s, page };
}
const restored = (w) => { assert.equal(w.read('notes/note.md'), 'from the backup'); assert.equal(w.read('notes/new.md'), null); assert.equal(w.read('.restore/hold'), null); };
const untouched = (w) => { assert.equal(w.read('notes/note.md'), 'today'); assert.equal(w.read('notes/new.md'), 'made after the backup'); assert.equal(existsSync(join(w.data, '.restore')), false); };
// No file or folder name, and no path, in what the app keeps about its runs.
function noNames(w) {
  const runs = join(w.data, 'ui-state', 'runs');
  for (const id of readdirSync(runs)) {
    for (const file of readdirSync(join(runs, id))) {
      const text = readFileSync(join(runs, id, file), 'utf8');
      for (const word of ['note.md', 'MARKER', w.data, w.home]) assert.equal(text.includes(word), false, `${file} holds ${word === w.data || word === w.home ? 'a path' : word}`);
    }
  }
}

test('the whole way: the app checks the backup, restarts, the new start swaps, and it is told once', async (t) => {
  const w = world(t);
  const r = await drive(w);
  assert.ok(word(r, 'relaunch')?.id, `${JSON.stringify(r.words)} ${r.err}`);
  assert.equal(w.read('notes/note.md'), 'today', 'nothing is swapped before the restart');
  noNames(w);
  const s = await startAgain(w, { OWNBUDDY_RESTORE: word(r, 'relaunch').id });
  restored(w);
  assert.equal(readCare(w.data).lastRestore.ok, true);
  assert.notEqual(readCare(w.data).lastRestore.late, true);
  assert.match(s.page.body, /Your files are back/);
  assert.equal(readCare(w.data).lastRestore.told, true);
  assert.match((await get(s.port, '/restore')).body, /Your files are back/, 'still findable');
  assert.deepEqual(JSON.parse((await get(s.port, '/restore/state')).body), { phase: 'idle' });
  assert.equal(readdirSync(join(w.data, '.restore-kept')).length, 1);
  noNames(w);
});

test('a restart nobody asked for (the old server was killed before it could) finishes it and says it was late', async (t) => {
  const w = world(t);
  const r = await drive(w, { DIE: 'relaunch' });
  assert.equal(r.signal, 'SIGKILL');
  await startAgain(w);
  restored(w);
  assert.equal(readCare(w.data).lastRestore.late, true);
});

for (const who of ['server', 'child', 'both']) {
  test(`${who} killed while the backup is read: today's files are not changed, and it says so`, async (t) => {
    const w = world(t);
    const r = await drive(w, { DIE: who });
    assert.ok(word(r, 'restoring')?.run, `${JSON.stringify(r.words)} ${r.err}`);
    if (who !== 'child') assert.equal(r.signal, 'SIGKILL');
    const s = await startAgain(w);
    // The program left behind by a killed server can have finished its work; nothing is swapped without the app's word.
    untouched(w);
    assert.equal(readCare(w.data).lastRestore.ok, false);
    assert.match(s.page.body, /not changed|unchanged/i);
    noNames(w);
  });
}

test('Stop on the Tasks page or the Backups page while it is prepared: nothing changed', async (t) => {
  const w = world(t);
  const r = await drive(w, { DIE: 'stop' });
  assert.equal(word(r, 'over')?.last.code, 'stopped', `${JSON.stringify(r.words)} ${r.err}`);
  untouched(w);
  noNames(w);
});

test('the restart fails: the app stays, says so, and nothing changed', async (t) => {
  const w = world(t);
  const r = await drive(w, { AFTER: 'no-restart' });
  assert.equal(word(r, 'over')?.last.code, 'restart', `${JSON.stringify(r.words)} ${r.err}`);
  untouched(w);
});

test('killed at every step of finishing, then started again: all of the old files or all of the new ones', async (t) => {
  let at = 1;
  let kills = 0;
  for (; at < 40; at++) {
    const w = world(t);
    const r = await drive(w);
    const id = word(r, 'relaunch').id;
    const first = await server(w, { OWNBUDDY_RESTORE: id, DIE_AT: String(at) }, ['--import', DIE]);
    if (first.up) { await stop(first.child); break; } // fewer renames than that: it was finished
    kills += 1;
    assert.equal(first.child.signalCode, 'SIGKILL');
    const s = await startAgain(w);
    assert.doesNotMatch(s.page.body, /has not opened/);
    assert.equal(existsSync(join(w.data, '.restore')), false);
    if (w.read('notes/note.md') === 'today') untouched(w); else restored(w);
    await stop(s.child);
  }
  t.diagnostic(`${kills} kills while finishing`);
  assert.ok(kills > 4, String(kills));
});

test('files that cannot be put right: one page on every address, the app is never made, and Stop still works', async (t) => {
  const w = world(t);
  put(w.data, '.restore/old/notes/note.md', 'moved aside');
  put(w.data, '.restore/journal.json', '{ broken');
  const s = await server(w);
  assert.equal(s.up, true);
  for (const path of ['/', '/settings/backups', '/career', '/restore', '/restore/state', '/tasks/count']) {
    const res = await get(s.port, path);
    assert.equal(res.status, 200);
    assert.match(res.body, /<title>Not opened - Ownbuddy<\/title>/, path);
    assert.match(res.body, /Stop Ownbuddy/);
  }
  assert.match((await get(s.port, '/career/do/look-set', { method: 'POST' })).body, /has not opened/);
  assert.equal(existsSync(join(w.data, 'ui-state')), false, 'the app was not made');
  assert.equal(w.read('.restore/old/notes/note.md'), 'moved aside');
  // Start Ownbuddy asks who answers on the port: it must know this page as its own, and so never start a second copy.
  const common = join(HERE, '..', '..', 'scripts', 'launcher', 'common.sh');
  const probe = spawn('bash', ['-c', '. "$1"; probe', 'x', common], { env: { ...w.env, LAUNCHER_ROOT: w.f.root, PORT: String(s.port) }, stdio: ['ignore', 'pipe', 'ignore'] });
  let said = '';
  probe.stdout.on('data', (c) => (said += c));
  await new Promise((ok) => probe.once('close', ok));
  assert.equal(said.trim(), 'ownbuddy');
  s.child.kill('SIGTERM');
  await ended(s.child);
});

test('a second copy started while another one is working waits and changes nothing', async (t) => {
  const w = world(t);
  put(w.data, '.restore/hold', JSON.stringify({ pid: process.pid })); // held by a running program: this one
  put(w.data, '.restore/new/notes/note.md', 'coming');
  const s = await server(w);
  const res = await get(s.port, '/');
  assert.match(res.body, /<title>Putting your files back - Ownbuddy<\/title>/);
  assert.match(res.body, /http-equiv="refresh"/);
  assert.equal(w.read('.restore/new/notes/note.md'), 'coming');
});
