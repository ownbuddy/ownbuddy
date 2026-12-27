// Backups on a chosen outside disk, through the app: the run kinds, both programs, the list and delete. The "disk" is a
// temp folder that answers as another disk; no test reads this computer's disks. HOME is a temp folder too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCare } from '../src/care-wiring.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { careBackup } from '../tools/care-backup.mjs';
import { careRestore } from '../tools/care-restore.mjs';
import { chooseDisk, MARK } from '../../scripts/care/disks.mjs';
import { readCare } from '../../scripts/care/care-state.mjs';
import { world, fakeFs } from '../../scripts/care/helpers.mjs';

const MARKER = 'MARKER-disk';
async function setup(t) {
  const w = world(t);
  const home = join(w.base, 'home');
  const volumes = join(w.base, 'Volumes');
  const mount = join(volumes, MARKER);
  for (const dir of [home, mount]) mkdirSync(dir, { recursive: true });
  const env = { HOME: process.env.HOME, OWNBUDDY_BACKUP_DIR: process.env.OWNBUDDY_BACKUP_DIR };
  process.env.HOME = home;
  delete process.env.OWNBUDDY_BACKUP_DIR;
  t.after(() => { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const state = { out: false, writable: true };
  const disks = {
    platform: 'darwin', volumes,
    exec: async () => `<plist><dict><key>MountPoint</key><string>${mount}</string><key>VolumeName</key><string>${MARKER}</string><key>Internal</key><false/>${state.writable ? '' : '<key>WritableVolume</key><false/>'}</dict></plist>`,
    fs: fakeFs({
      lstat: async (real, p, o) => {
        if (state.out && (p === mount || p.startsWith(`${mount}/`))) throw Object.assign(new Error('out'), { code: 'ENOENT' });
        const st = await real(p, o);
        if (p === mount || p.startsWith(`${mount}/`)) st.dev += o?.bigint ? 1n : 1;
        return st;
      },
    }),
  };
  const chosen = await chooseDisk(mount, disks);
  const stateDir = join(w.data, 'ui-state');
  mkdirSync(stateDir);
  writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ backup: { place: chosen.place } }));
  const holdDir = join(w.data, '.restore');
  const started = [];
  const care = createCare({
    rootDir: join(w.base, 'app'), dataDir: w.data, disks, now: () => new Date(),
    getRuns: () => ({ list: () => [], start: (kind, params) => { const r = RUN_KINDS[kind].build(params, { dataDir: w.data, stateDir, runId: 'r1', today: '2026-12-26' }); started.push(r); return r.error ? { ok: false } : { ok: true, run: { id: 'r1' } }; } }),
    getHold: () => ({ take: async () => { mkdirSync(holdDir); writeFileSync(join(holdDir, 'hold'), JSON.stringify({ pid: process.pid })); return { ok: true, release: () => rmSync(holdDir, { recursive: true, force: true }) }; } }),
  });
  t.after(() => care.close());
  const lines = [];
  const out = (line) => lines.push(line);
  const backupNow = async () => { care.start('hand'); await careBackup({ dataDir: w.data, out, stopped: () => false, disks, fs: disks.fs, free: () => 1e12 }); return lines.at(-1).result; };
  const onDisk = join(mount, 'Ownbuddy Backups');
  const names = () => readdirSync(onDisk).filter((n) => n !== MARK);
  return { ...w, home, mount, onDisk, names, state, disks, care, backupNow, lines, out, started, chosen };
}

test('a backup goes to the chosen disk and is listed as on it, under whatever path the disk has', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  assert.equal(r.ok, true, r.code);
  assert.deepEqual(w.names(), [r.name]);
  assert.equal(existsSync(join(w.home, 'Ownbuddy Backups')), false);
  assert.equal(readCare(w.data).lastGood.place, `disk:${w.chosen.place.id}`);
  const s = await w.care.state();
  assert.deepEqual(s.place, { path: w.onDisk, exists: true, gone: false, problem: null, disk: { name: MARKER, connected: true } });
  assert.deepEqual([s.good.here, s.backups.map((b) => [b.name, b.where])], [true, [[r.name, 'disk']]]);
  assert.doesNotMatch(JSON.stringify([w.lines, w.started]), new RegExp(MARKER), 'no disk name in what a run says');
});

test('the disk away: its own code, nothing saved anywhere else', async (t) => {
  const w = await setup(t);
  renameSync(w.mount, join(w.base, 'drawer'));
  assert.deepEqual(await w.backupNow(), { ok: false, code: 'disk-away' });
  assert.deepEqual([existsSync(w.mount), existsSync(join(w.home, 'Ownbuddy Backups'))], [false, false]);
  const s = await w.care.state();
  assert.deepEqual(s.place, { path: null, exists: false, gone: false, problem: 'disk-away', disk: { name: MARKER, connected: false } });
  assert.deepEqual([s.last.ok, s.last.code, s.backups], [false, 'disk-away', []]);
  assert.deepEqual(await w.care.restore('2026-12-26 14.05.09'), { ok: false, code: 'disk-away' });
});

test('restore from the disk: the safety copy stays on this computer and both are listed', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  writeFileSync(join(w.data, 'reminders.md'), 'changed');
  const go = await w.care.restore(r.name);
  assert.equal(go.ok, true, go.code);
  assert.equal(await careRestore({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, free: () => 1e12 }), 0, JSON.stringify(w.lines.at(-1)));
  const home = join(w.home, 'Ownbuddy Backups');
  assert.equal(readdirSync(home).length, 1);
  assert.deepEqual(w.names(), [r.name]);
  rmSync(join(w.data, '.restore'), { recursive: true });
  const { rows } = await w.care.backups();
  assert.deepEqual(rows.map((b) => b.where).sort(), ['computer', 'disk']);
  // The safety copy can be restored and deleted although a disk is chosen, also while it is away.
  renameSync(w.mount, join(w.base, 'drawer'));
  const safety = rows.find((b) => b.where === 'computer').name;
  assert.deepEqual((await w.care.backups()).rows.map((b) => b.name), [safety]);
  assert.equal((await w.care.restore(safety)).ok, true);
  assert.equal(readCare(w.data).restoring.disk, undefined);
  assert.equal(readCare(w.data).restoring.place, home);
  rmSync(join(w.data, '.restore'), { recursive: true });
  assert.deepEqual(await w.care.deleteBackup(safety, { only: true }), { ok: true });
  assert.deepEqual(readdirSync(home), []);
});

test('a disk taken out during a restore is not a damaged backup', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  assert.equal((await w.care.restore(r.name)).ok, true);
  const before = readFileSync(join(w.data, 'reminders.md'), 'utf8');
  const code = await careRestore({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, free: () => { w.state.out = true; rmSync(w.mount, { recursive: true }); return 1e12; } });
  assert.equal(code, 1);
  assert.deepEqual(w.lines.at(-1).result, { ok: false, code: 'disk-gone' });
  assert.equal(readCare(w.data).damaged, undefined);
  assert.equal(readFileSync(join(w.data, 'reminders.md'), 'utf8'), before);
});

test('delete on the disk; a read-only disk can be read from but not deleted on', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  w.state.writable = false;
  const s = await w.care.state();
  assert.deepEqual([s.place.problem, s.backups.length], ['disk-readonly', 1]);
  assert.deepEqual(await w.care.deleteBackup(r.name, { only: true }), { ok: false, code: 'disk-readonly' });
  assert.equal((await w.care.restore(r.name)).ok, true);
  rmSync(join(w.data, '.restore'), { recursive: true });
  w.state.writable = true;
  assert.deepEqual(await w.care.deleteBackup(r.name, { only: true }), { ok: true });
  assert.deepEqual(w.names(), []);
  assert.equal(readCare(w.data).lastGood, null);
});
