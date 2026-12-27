// Backups in the app: the run kind, the one object of care-wiring.mjs, the weekly timer, interruption and leaks.
// Made-up data in temp folders; the backup place is always OWNBUDDY_BACKUP_DIR inside them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { makeFakeRoot } from './fake-job-search.mjs';
import { startApp, get, computerClock } from './helpers.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { createCare } from '../src/care-wiring.mjs';
import { alertText, createAlerts } from '../src/tasks/alerts.mjs';
import { shown, trayCount, tabOf } from '../src/tasks/tasks.mjs';
import { actions as updateActions, lastResult, updating } from '../src/actions/update.mjs';
import { careBackup, BUSY, TIME_LIMIT } from '../tools/care-backup.mjs';
import { readCare, writeCare, copyIdOf } from '../../scripts/care/care-state.mjs';
import { render } from '../src/pages/settings-backups.mjs';
import { takeClaim } from '../../scripts/care/claim.mjs';
import { fakeFs, fault } from '../../scripts/care/helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = join(HERE, '..', 'tools', 'care-backup.mjs');
const scan = { name: 's', lane: 'scan', timeoutMs: 20000, build: () => ({ program: 'node', key: 'scanAtsFull', args: ['--x'], label: 'Made-up scan' }), finalize: () => ({}) };

function put(dir, rel, text = `made up ${rel}`) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

function world(t, { files = { 'notes/MARKER-note.md': 'x', 'reminders.md': 'y' }, kinds, shell } = {}) {
  const f = makeFakeRoot();
  const data = join(f.root, 'made-up-data');
  mkdirSync(data);
  for (const [rel, text] of Object.entries(files)) put(data, rel, text);
  const beside = mkdtempSync(join(tmpdir(), 'ob-place-')); // outside the Ownbuddy folder
  const place = join(beside, 'MARKER-place');
  const before = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = place;
  const clock = { now: new Date() };
  const alerts = [];
  const notes = createAlerts({ dataDir: data, wait: 1, send: (a) => alerts.push(a) });
  const waiting = new Map();
  const badge = [];
  let changed = () => {};
  let care;
  const runs = createRuns({
    stateDir: join(data, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: data, kinds: { ...RUN_KINDS, s: scan, ...kinds }, shell, killGraceMs: 2000,
    onChange: ({ active }) => { badge.push(active); changed(); },
    onSettled: (r) => { care.onSettled(r); notes.onSettled(r); waiting.get(r.id)?.(r); },
  });
  care = createCare({ rootDir: f.root, dataDir: data, getRuns: () => runs, now: () => clock.now });
  const settled = (id) => new Promise((done) => {
    const r = runs.get(id);
    if (!['queued', 'running'].includes(r.status)) done(r); else waiting.set(id, done);
  });
  t.after(() => {
    care.close();
    runs.shutdown();
    if (before === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before;
    for (const dir of [f.root, beside]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });
  const run = async (by) => { const s = care.start(by); assert.equal(s.ok, true, s.code); return settled(s.run.id); };
  const settings = (value) => put(data, 'ui-state/settings.json', typeof value === 'string' ? value : JSON.stringify(value));
  const nextChange = () => new Promise((done) => { changed = done; });
  return { badge, nextChange, f, beside, data, place, care, runs, clock, alerts, settled, run, settings };
}
const list = (w) => (existsSync(w.place) ? readdirSync(w.place) : []);
const backups = (w) => w.runs.list().filter((r) => r.kind === 'backup');
// Runs of the same second have no order, so they are told apart by who started them.
const weekly = (w) => backups(w).filter((r) => r.params.by === 'weekly');

test('a backup by hand: one run, a second press refused, the state for the pages', async (t) => {
  const w = world(t);
  let s = await w.care.state();
  assert.deepEqual([s.phase, s.never, s.nothing, s.last, s.good, s.weekly, s.failed, s.backups.length], ['idle', true, false, null, null, { on: false, broken: false, next: null }, null, 0]);
  assert.deepEqual(s.place, { path: w.place, exists: false, gone: false, problem: null });
  const first = w.care.start();
  assert.equal(first.ok, true);
  assert.deepEqual(w.care.start(), { ok: false, code: 'busy' });
  assert.deepEqual(w.runs.start('backup', { by: 'hand' }), { ok: false, error: 'A backup is already running.' }); // "Try again" on Tasks
  assert.equal((await w.care.state()).phase, 'running');
  const r = await w.settled(first.run.id);
  assert.equal(r.status, 'done', r.error);
  assert.deepEqual([r.label, r.lane, tabOf(r), r.message], ['Backup', 'care', 'home', 'Backup done. 2 files.']);
  assert.equal(backups(w).length, 1);
  s = await w.care.state();
  assert.deepEqual([s.phase, s.never, s.last.ok, s.last.complete, s.last.files, s.last.missing, s.good.here, s.backups.length], ['idle', false, true, true, 2, [], true, 1]);
  assert.equal(s.backups[0].name, s.last.name);
  const progress = w.runs.events(r.id, 50).map((e) => JSON.parse(e.text));
  assert.ok(progress.some((p) => p.progress));
  for (const p of progress.filter((x) => x.progress)) assert.ok(Object.values(p.progress).every(Number.isFinite));
  assert.equal(w.alerts.length, 0);
  assert.equal(alertText({ kind: 'backup', status: 'failed', params: { by: 'weekly' } }), null);
  assert.ok(w.badge.every((n) => n === 0), 'the Job hunt badge does not count a backup');
});

test('the numbers of a running backup come from its last progress line', async (t) => {
  const w = world(t);
  const events = [{ type: 'line', text: '{"progress":{"files":1,"totalFiles":9}}' }, { type: 'line', text: 'not numbers' }];
  const care = createCare({ rootDir: w.f.root, dataDir: w.data, getRuns: () => ({ list: () => [{ id: 'a', kind: 'backup', status: 'running' }], events: () => [...events] }) });
  const s = await care.state();
  assert.deepEqual([s.phase, s.progress, s.last], ['running', { files: 1, totalFiles: 9 }, null]);
});

test('a task and a backup run beside each other', (t) => {
  const w = world(t);
  const s = w.runs.start('s', {}).run;
  const b = w.care.start().run;
  assert.deepEqual([w.runs.get(s.id).status, w.runs.get(b.id).status], ['running', 'running']);
});

test('nothing to back up, and a place that is refused', async (t) => {
  const w = world(t, { files: { 'ui-state/x.json': '{}' } });
  assert.equal((await w.care.state()).nothing, true);
  process.env.OWNBUDDY_BACKUP_DIR = join(w.data, 'inside');
  put(w.data, 'a.md');
  assert.equal((await w.care.state()).place.problem, 'inside-data');
  const r = await w.run();
  assert.equal(r.status, 'failed');
  assert.equal(r.error, 'The backup did not work. Open Settings, Backups to see why.');
  assert.equal((await w.care.state()).last.code, 'inside-data');
  assert.equal(existsSync(join(w.data, 'inside')), false);
});

test('another copy of the app is making one: busy, shown as running, nothing is touched', async (t) => {
  const w = world(t);
  const claim = takeClaim(w.data);
  assert.deepEqual(w.care.start(), { ok: false, code: 'busy' });
  assert.equal((await w.care.state()).phase, 'running');
  writeCare(w.data, { started: { run: 'theirs', by: 'weekly', at: '2026-01-01T00:00:00.000Z' } });
  const out = [];
  assert.equal(await careBackup({ dataDir: w.data, out: (l) => out.push(l) }), BUSY);
  assert.deepEqual(out, [{ result: { ok: false, code: 'busy' } }]);
  assert.equal(readCare(w.data).started.run, 'theirs');
  assert.equal(readCare(w.data).lastResult, undefined);
  claim.release();
});

test('a backup that did not finish is said on every visit until another one is made, cleaned, and never listed', async (t) => {
  const w = world(t);
  const copyId = copyIdOf(w.data);
  put(w.place, '.ownbuddy-unfinished-0123456789abcdef/owner.json', JSON.stringify({ pid: 2 ** 30, copyId, host: hostname() }));
  writeCare(w.data, { started: { run: 'gone', by: 'weekly', at: '2026-01-01T00:00:00.000Z' } });
  const cleared = w.care.begin(); // the half copy is removed while the pages already answer
  assert.equal(readCare(w.data).lastResult.code, 'unfinished');
  assert.equal(w.care.failed().code, 'unfinished');
  const seen = await w.care.state();
  assert.deepEqual([seen.phase, seen.last.code, seen.backups.length], ['idle', 'unfinished', 0]);
  for (const again of [await w.care.state(), await w.care.state()]) assert.deepEqual([again.last.code, again.unfinished], ['unfinished', true], 'the page and Check say the same');
  await cleared;
  assert.deepEqual(list(w), []);
});

// The real program, held before its first copy so that Stop finds a half copy. The runs manager starts it as a "shell"
// kind with Node as the shell: the only way in that lets the test choose what is loaded with it.
const heldKind = { ...RUN_KINDS.backup, build: (params, env) => ({ ...RUN_KINDS.backup.build(params, env), program: 'shell', key: 'notesRecording', args: ['made', 'up', 'words'] }) };
const stub = () => `const asked = { on: false };
process.on('SIGTERM', () => { asked.on = true; });
import(${JSON.stringify(pathToFileURL(join(HERE, 'fixtures', 'hold-backup.mjs')).href)}).then(() => import(${JSON.stringify(pathToFileURL(TOOL).href)}))
  .then((tool) => tool.careBackup({ dataDir: process.env.OWNBUDDY_DATA_DIR, out: (l) => process.stdout.write(JSON.stringify(l) + '\\n'), stopped: () => asked.on }))
  .then((code) => { process.exitCode = code; });
`;

test('Stop on the task: the program removes its half copy', async (t) => {
  const w = world(t, { kinds: { backup: heldKind }, shell: process.execPath });
  put(w.f.root, 'scripts/notes-recording.sh', stub());
  const s = w.care.start();
  for (const end = Date.now() + 30000; !w.runs.events(s.run.id, 20).some((e) => e.text.includes('"held"'));) {
    assert.ok(Date.now() < end, 'the program never reached its first copy');
    await new Promise((go) => setImmediate(go));
  }
  assert.equal(list(w).filter((n) => n.startsWith('.ownbuddy-unfinished-')).length, 1);
  assert.equal(w.runs.cancel(s.run.id).ok, true);
  assert.equal(readCare(w.data).lastResult.code, 'stopped');
  assert.equal(w.care.failed(), null);
  await w.nextChange(); // the program has ended
  assert.deepEqual(list(w), []);
});

// Runs the real program and holds it before the first copy. through: a parent process that can be killed.
function held(w, { through = false } = {}) {
  writeCare(w.data, { next: { place: w.place, kind: 'hand' } });
  const argv = ['--import', join(HERE, 'fixtures', 'hold-backup.mjs'), TOOL];
  const parent = `const c = require('child_process').spawn(process.execPath, ${JSON.stringify(argv)}, { stdio: ['ignore', 'inherit', 'inherit'], detached: true }); console.log(JSON.stringify({ pid: c.pid })); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, through ? ['-e', parent] : argv, { env: { ...process.env, OWNBUDDY_DATA_DIR: w.data }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  const ready = new Promise((done) => child.stdout.on('data', (d) => { out += d; if (out.includes('"held"') && (!through || out.includes('"pid"'))) done(); }));
  child.stderr.on('data', (d) => { err += d; });
  const ended = new Promise((done) => child.on('close', (code) => done(code)));
  const pid = () => JSON.parse(out.split('\n').find((l) => l.includes('"pid"'))).pid;
  return { child, ready, ended, pid, lines: () => out.split('\n').filter(Boolean).map((l) => JSON.parse(l)), err: () => err };
}

test('SIGTERM to the program: stopped, half copy removed, nothing on stderr', async (t) => {
  const w = world(t);
  const h = held(w);
  await h.ready;
  assert.equal(list(w).filter((n) => n.startsWith('.ownbuddy-unfinished-')).length, 1);
  h.child.kill('SIGTERM');
  assert.equal(await h.ended, 1);
  assert.equal(readCare(w.data).lastResult.code, 'stopped');
  assert.deepEqual(h.lines().at(-1), { result: { ok: false, code: 'stopped' } });
  assert.deepEqual(list(w), []);
  assert.equal(h.err(), '');
});

test('the app is killed hard: the program notices and removes its half copy', async (t) => {
  const w = world(t);
  const h = held(w, { through: true });
  await h.ready;
  const dead = new Promise((done) => h.child.once('exit', done));
  h.child.kill('SIGKILL');
  await dead;
  process.kill(h.pid(), 'SIGUSR2'); // let it go on
  await h.ended; // its output closes when it is gone
  assert.equal(readCare(w.data).lastResult.code, 'unfinished');
  assert.deepEqual(list(w), []);
  assert.deepEqual(readdirSync(join(w.data, 'ui-state')), ['care.json']);
});

test('weekly: off by default; broken settings count as off and are not overwritten', async (t) => {
  const w = world(t);
  await w.care.tick();
  w.settings('{ broken');
  await w.care.tick();
  assert.equal(backups(w).length, 0);
  assert.deepEqual((await w.care.state()).weekly, { on: false, broken: true, next: null });
  assert.deepEqual(w.care.setWeekly(true), { ok: false, code: 'settings' });
  assert.equal(readFileSync(join(w.data, 'ui-state/settings.json'), 'utf8'), '{ broken');
  w.settings({ claudeLanes: 2, backup: { place: null } });
  assert.deepEqual(w.care.setWeekly(true), { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(join(w.data, 'ui-state/settings.json'), 'utf8')), { claudeLanes: 2, backup: { place: null, weekly: true } });
});

test('weekly: waits for a task, runs once, not again until seven days later', async (t) => {
  computerClock(t); // the backup program dates the backup
  const w = world(t);
  w.care.setWeekly(true);
  const task = w.runs.start('s', {}).run;
  await w.care.tick();
  assert.equal(backups(w).length, 0);
  await w.settled(task.id);
  await w.care.tick();
  await w.care.tick();
  assert.equal(backups(w).length, 1);
  await w.settled(weekly(w)[0].id);
  assert.equal((await w.care.state()).good.by, 'weekly');
  w.clock.now = new Date(w.clock.now.getTime() + 6 * 86400000);
  await w.care.tick();
  assert.equal(backups(w).length, 1);
  w.clock.now = new Date(w.clock.now.getTime() + 86400000);
  await w.care.tick();
  assert.equal(backups(w).length, 2);
  for (const r of weekly(w)) await w.settled(r.id);
  assert.equal(w.alerts.length, 0);
});

test('weekly: nothing to back up starts no task; a folder that went away is one line, once a day, no alert', async (t) => {
  const empty = world(t, { files: {} });
  empty.care.setWeekly(true);
  await empty.care.tick();
  assert.equal(backups(empty).length, 0);
  assert.equal(empty.care.failed(), null);
  const w = world(t);
  w.care.setWeekly(true);
  await w.run();
  rmSync(w.place, { recursive: true });
  w.clock.now = new Date(w.clock.now.getTime() + 8 * 86400000);
  assert.equal((await w.care.state()).place.gone, true);
  await w.care.tick();
  await w.settled(weekly(w)[0].id);
  await w.care.tick();
  assert.equal(backups(w).length, 2);
  assert.equal(w.care.failed().code, 'no-place');
  assert.equal(existsSync(w.place), false);
  assert.deepEqual(shown(w.runs.list()).map((r) => r.params.by), ['hand']);
  assert.equal(trayCount(w.runs.list()), 0);
  assert.equal(w.alerts.length, 0);
  const again = await w.run(); // by hand starts a new folder
  assert.equal(again.status, 'done');
  assert.equal(w.care.failed(), null);
});

test('timers: never under tests unless asked, and then only with a made-up place', (t) => {
  const w = world(t);
  w.care.begin();
  assert.equal(w.care.scheduled(), false);
  const place = process.env.OWNBUDDY_BACKUP_DIR;
  delete process.env.OWNBUDDY_BACKUP_DIR;
  w.care.begin(true);
  assert.equal(w.care.scheduled(), false);
  process.env.OWNBUDDY_BACKUP_DIR = place;
  w.care.begin(true);
  assert.equal(w.care.scheduled(), true);
  w.care.close();
  assert.equal(w.care.scheduled(), false);
});

test('Update now waits for a backup, and no backup starts while updating', async (t) => {
  const w = world(t);
  const calls = [];
  const ctx = { rootDir: w.f.root, dataDir: w.data, care: w.care, runs: w.runs, relaunch() {}, runUpdater: async (root, cmd) => { calls.push([cmd, w.care.start().code]); return { ok: true }; } };
  const claim = takeClaim(w.data);
  for (const name of ['update-now', 'update-undo']) await updateActions[name].runDirect({}, ctx);
  assert.deepEqual(calls, []);
  assert.equal(lastResult.value.problems[0].text, 'A backup is running. Wait for it to finish, then try again.');
  claim.release();
  await updateActions['update-now'].runDirect({}, ctx);
  assert.deepEqual(calls, [['update', 'updating']]);
  assert.equal(updating.value, false);
});

test('no file, folder or place name in events, meta.json, Tasks, action log or output', async (t) => {
  const w = world(t, { files: { 'MARKER-dir/MARKER-file.md': 'x', 'MARKER-2.md': 'y' } });
  const said = [];
  for (const k of ['log', 'error', 'warn']) t.mock.method(console, k, (...a) => said.push(format(...a)));
  await w.run();
  const out = [];
  const fs = fakeFs({ open: (real, p, ...rest) => { if (p.endsWith('MARKER-2.md')) throw fault('EACCES'); return real(p, ...rest); } });
  writeCare(w.data, { next: { place: w.place, kind: 'weekly' } });
  assert.equal(await careBackup({ dataDir: w.data, out: (l) => out.push(l), fs }), 0);
  assert.equal(out.at(-1).result.missingCount, 1);
  put(w.f.root, 'MARKER-is-a-file');
  process.env.OWNBUDDY_BACKUP_DIR = join(w.f.root, 'MARKER-is-a-file');
  await w.run('weekly');
  const app = await startApp({ dataDir: w.data, rootDir: w.f.root });
  t.after(() => app.close());
  const tasks = await get(app.port, '/tasks');
  assert.equal(tasks.status, 200);
  assert.match(tasks.body, />Backup<\/h3>/);
  const runsDir = join(w.data, 'ui-state', 'runs');
  const saved = readdirSync(runsDir).flatMap((id) => readdirSync(join(runsDir, id)).map((n) => readFileSync(join(runsDir, id, n), 'utf8')));
  assert.ok(saved.length >= 4);
  const log = join(w.data, 'ui-state', 'action-log.jsonl');
  for (const text of [...saved, JSON.stringify(out), tasks.body, said.join('\n'), existsSync(log) ? readFileSync(log, 'utf8') : '']) assert.doesNotMatch(text, /MARKER/);
});

test('a backup just started is not called unfinished; after a minute without one it is', async (t) => {
  const w = world(t);
  const t0 = w.clock.now.getTime();
  const started = { run: 'made-up', by: 'weekly', at: new Date(t0).toISOString() };
  writeCare(w.data, { started });
  w.clock.now = new Date(t0 + 59000);
  assert.equal((await w.care.state()).last, null);
  assert.deepEqual(readCare(w.data).started, started);
  w.clock.now = new Date(t0 + 61000);
  assert.equal((await w.care.state()).last.code, 'unfinished');
});

test('two that start at the same moment: one gets through on a second try, and two that both leave keep the day open', async (t) => {
  const w = world(t);
  writeCare(w.data, { next: { place: w.place, kind: 'hand' } });
  const other = takeClaim(w.data, { pid: process.pid });
  let waits = 0;
  assert.equal(await careBackup({ dataDir: w.data, out: () => {}, wait: async () => { waits++; other.release(); } }), 0);
  assert.equal(waits, 1);

  const stays = takeClaim(w.data, { pid: process.pid });
  t.after(() => stays.release());
  assert.equal(await careBackup({ dataDir: w.data, out: () => {}, wait: async () => {} }), BUSY);
  writeCare(w.data, { lastTry: '2026-12-26', started: { run: 'r1', by: 'weekly', at: new Date().toISOString() } });
  w.care.onSettled({ id: 'r1', kind: 'backup', status: 'failed', exitCode: BUSY });
  const care = readCare(w.data);
  assert.deepEqual([care.started, care.lastTry, care.weeklyFailed ?? null], [null, null, null]);
});

test('stopped because it took too long is a failure, and a weekly one is told', async (t) => {
  const w = world(t);
  for (const [took, code] of [[1000, 'stopped'], [TIME_LIMIT - 1000, 'slow']]) {
    writeCare(w.data, { next: { place: w.place, kind: 'weekly' }, weeklyFailed: null });
    let at = 0;
    const out = [];
    await careBackup({ dataDir: w.data, out: (l) => out.push(l), stopped: () => true, clock: () => { const now = at; at += took; return now; } });
    assert.equal(out.at(-1).result.code, code);
    assert.equal(readCare(w.data).weeklyFailed?.code ?? null, code === 'slow' ? 'slow' : null);
  }
  assert.equal(RUN_KINDS.backup.timeoutMs, TIME_LIMIT);
});

test('started a moment ago and already gone: the page asks again until it can say it did not finish', async (t) => {
  const w = world(t);
  const t0 = w.clock.now.getTime();
  writeCare(w.data, { started: { run: 'made-up', by: 'hand', at: new Date(t0).toISOString() } });
  const shownPage = async () => (await render({ csrf: 't', query: new URLSearchParams(), care: w.care })).body.__html;
  assert.equal((await w.care.state()).unsettled, true);
  assert.match(await shownPage(), /<meta http-equiv="refresh" content="3">/);
  w.clock.now = new Date(t0 + 61000);
  const after = await shownPage();
  assert.match(after, /The last backup did not finish\./);
  assert.doesNotMatch(after, /http-equiv="refresh"/);
});

test('a folder that cannot be opened is counted as a folder, in the result and the summary', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const w = world(t, { files: { 'notes/a.md': 'x', 'notes/MARKER-locked/b.md': 'y' } });
  const locked = join(w.data, 'notes', 'MARKER-locked');
  chmodSync(locked, 0);
  const run = await w.run('hand').finally(() => chmodSync(locked, 0o700)); // before the temp folder is removed
  assert.match(JSON.stringify(run), /Backup not complete\. 1 folder could not be copied\./);
  const { last } = await w.care.state();
  assert.deepEqual([last.missingCount, last.missingFolders, last.missing[0].d], [1, 1, true]);
});
