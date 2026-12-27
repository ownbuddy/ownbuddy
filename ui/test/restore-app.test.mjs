// Putting a backup back, the parts around it: the page and its state, the one press let through, what starts by itself,
// the kept folders, the hold and the restart. Made-up data in temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { startApp, get, makeTemp, TODAY } from './helpers.mjs';
import { createHold } from '../src/run/hold.mjs';
import { holdWrites } from '../src/run/hold-state.mjs';
import { relaunchServer } from '../src/run/update-exec.mjs';
import { restoreKind } from '../src/run/run-kinds/care.mjs';
import { morningDue } from '../src/today/schedule.mjs';
import { restorePage, restoreWhy } from '../src/pages/restore.mjs';
import { listKept, removeKept } from '../../scripts/care/kept.mjs';
import { writeCare } from '../../scripts/care/care-state.mjs';

function put(dir, rel, text = 'made up') {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}
function temp(t) {
  const x = makeTemp();
  t.after(() => { holdWrites(false); x.cleanup(); });
  return x;
}
const TOKEN = 'a'.repeat(64);
const post = (port, path) => new Promise((ok, fail) => {
  const body = `csrf=${TOKEN}`;
  const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
    Host: `localhost:${port}`, Origin: `http://localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`,
    'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
    res.resume();
    res.on('end', () => ok({ status: res.statusCode, location: res.headers.location }));
  });
  req.on('error', fail);
  req.end(body);
});
const AT = '2026-12-26T10:00:00.000Z';
const textOf = (last, running = false) => restorePage({ running, last }).body.__html;

test('the page: running, never, back, late, add-ons, and each way it can fail in fixed words', () => {
  assert.match(textOf(null, true), /data-restore-wait[\s\S]*href="\/restore"[\s\S]*restore-wait\.js/);
  assert.match(textOf(null), /Nothing has been put back yet/);
  const good = { at: AT, ok: true, name: '2026-12-20 09.30.00' };
  assert.match(textOf(good), /Your files are back[\s\S]*20 December 2026/);
  assert.doesNotMatch(textOf(good), /add-ons|half way/);
  assert.match(textOf({ ...good, late: true, addons: 2 }), /half way[\s\S]*Your own add-ons, scripts and AI tool instruction files were not put back \(2 files\)\. They are in the backup folder\./);
  for (const code of ['unfinished', 'changed', 'failed', 'restart', 'stopped', 'damaged', 'space', 'safety', 'data', 'disk']) {
    assert.notEqual(restoreWhy(code), 'Try again.', code);
    assert.match(textOf({ at: AT, ok: false, code }), /Your files were not changed/);
  }
  assert.equal(restoreWhy('__proto__'), 'Try again.');
});

test('the app: the page and its state, the script, and while held only Stop is let through', async (t) => {
  const x = temp(t);
  const app = await startApp({ dataDir: x.dataDir, rootDir: x.rootDir, csrfToken: TOKEN });
  t.after(() => app.close());
  assert.match((await get(app.port, '/restore')).body, /Nothing has been put back yet/);
  assert.equal((await get(app.port, '/static/restore-wait.js')).status, 200);
  assert.deepEqual(JSON.parse((await get(app.port, '/restore/state')).body), { phase: 'idle' });
  put(x.dataDir, '.restore/hold', '');
  assert.deepEqual(JSON.parse((await get(app.port, '/restore/state')).body), { phase: 'running' });
  assert.match((await get(app.port, '/restore')).body, /data-restore-wait/);
  assert.equal((await post(app.port, '/career/do/backup-now')).status, 409);
  const stop = await post(app.port, '/career/do/restore-stop');
  assert.equal(stop.status, 303);
  assert.match(stop.location, /said=late/); // nothing was running
});

test('nothing starts by itself on the day files were put back', (t) => {
  const x = temp(t);
  put(x.dataDir, 'ui-state/settings.json', JSON.stringify({ morning: { on: true, hour: 7 } }));
  const now = new Date(`${TODAY}T09:00:00`);
  const due = () => morningDue({ dataDir: x.dataDir, runs: { list: () => [] }, now });
  assert.equal(due(), true);
  writeCare(x.dataDir, { restoredOn: TODAY });
  assert.equal(due(), false);
});

test('the kept folders: listed with date and size; removed only by exact name; a link is never followed', (t) => {
  const x = temp(t);
  assert.deepEqual(listKept(x.dataDir), []);
  put(x.dataDir, '.restore-kept/2026-12-01 08.00.00 abc123/notes/a.md', '12345');
  put(x.dataDir, '.restore-kept/2026-12-05 08.00.00 abc123/b.md', '1');
  put(x.dataDir, '.restore-kept/other/keep.md');
  put(x.rootDir, 'outside/mine.md');
  symlinkSync(join(x.rootDir, 'outside'), join(x.dataDir, '.restore-kept', 'set aside'));
  symlinkSync(join(x.rootDir, 'outside'), join(x.dataDir, '.restore-kept', '2026-12-05 08.00.00 abc123', 'link'));
  const rows = listKept(x.dataDir);
  assert.deepEqual(rows.map((r) => [r.name.slice(0, 10), r.files, r.bytes]), [['2026-12-05', 2, 1], ['2026-12-01', 1, 5]]);
  for (const name of ['set aside', 'other', '..', '../.restore-kept', '2026-12-01 08.00.00 abc123/notes', 7]) assert.deepEqual(removeKept(x.dataDir, name), { ok: false, code: 'gone' }, String(name));
  assert.deepEqual(removeKept(x.dataDir, rows[0].name), { ok: true });
  assert.equal(existsSync(join(x.rootDir, 'outside', 'mine.md')), true);
  assert.deepEqual(readdirSync(join(x.dataDir, '.restore-kept')).sort(), ['.sizes.json', '2026-12-01 08.00.00 abc123', 'other', 'set aside']);
  rmSync(join(x.dataDir, '.restore-kept'), { recursive: true });
  symlinkSync(join(x.rootDir, 'outside'), join(x.dataDir, '.restore-kept'));
  assert.deepEqual(listKept(x.dataDir), []);
});

test('hold.take makes only the normal data folder, and waits for an update started in a terminal', async (t) => {
  const x = temp(t);
  const holdOf = (dataDir, alive) => createHold({ dataDir, rootDir: x.rootDir, getRuns: () => null, alive });
  const normal = join(x.rootDir, 'data');
  const taken = await holdOf(normal).take();
  assert.equal(taken.ok, true, taken.why);
  taken.release();
  rmSync(normal, { recursive: true, force: true });
  symlinkSync(join(x.rootDir, 'unplugged'), normal);
  assert.equal((await holdOf(normal).take()).why, 'data');
  assert.equal(existsSync(join(x.rootDir, 'unplugged')), false);
  assert.equal((await holdOf(join(x.rootDir, 'elsewhere', 'data')).take()).why, 'data');
  put(x.dataDir, 'ui-state/update.lock', '4242');
  utimesSync(join(x.dataDir, 'ui-state/update.lock'), new Date(Date.now()), new Date(Date.now())); // a mark with no start time counts while it is fresh
  assert.equal((await holdOf(x.dataDir, () => true).take()).why, 'update');
  const after = await holdOf(x.dataDir, () => false).take();
  assert.equal(after.ok, true, after.why);
  after.release();
});

test('the restore run starts only under the hold that asked for it, so "Try again" leads to the page', (t) => {
  const x = temp(t);
  const env = { dataDir: x.dataDir, stateDir: join(x.dataDir, 'ui-state'), runId: 'r' };
  writeCare(x.dataDir, { restoring: { name: '2026-12-20 09.30.00', at: AT, run: 'earlier' } });
  assert.match(restoreKind.build({}, env).error, /Settings, Backups/);
  put(x.dataDir, '.restore/hold', '');
  assert.match(restoreKind.build({}, env).error, /Settings, Backups/);
});

test('the restart: the old server leaves only once the new one lives; one that cannot start or dies at once is told', async () => {
  const run = (act) => new Promise((done) => {
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    relaunchServer({ delayMs: 0, proveMs: 5, exit: () => done('left'), failed: () => done('stayed'), launch: () => { if (act === 'throw') throw new Error('made up'); if (act) setImmediate(() => child.emit(act, 1)); return child; } });
  });
  assert.equal(await run(), 'left');
  assert.equal(await run('exit'), 'stayed');
  assert.equal(await run('error'), 'stayed');
  assert.equal(await run('throw'), 'stayed');
});
