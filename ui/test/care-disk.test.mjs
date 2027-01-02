// Backups on a chosen outside disk, through the app: the run kinds, both programs, the list and delete. The "disk" is a
// temp folder that answers as another disk; no test reads this computer's disks. HOME is a temp folder too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { createCare } from '../src/care-wiring.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { careBackup } from '../tools/care-backup.mjs';
import { careRestore } from '../tools/care-restore.mjs';
import { chooseDisk, listDisks, lookAtDisk, MARK } from '../../scripts/care/disks.mjs';
import { get, startApp } from './helpers.mjs';
import { sealSummary } from '../../scripts/care/manifest.mjs';
import { restoreWhy, restoreWords } from '../src/pages/restore.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { world, fakeFs } from '../../scripts/care/helpers.mjs';
import { render, homeBackupLine, backupsCard, SAID_CODES } from '../src/pages/settings-backups.mjs';
import { actions } from '../src/actions/care.mjs';
import { healthLines } from '../src/data/health-lines.mjs';
import { alertText } from '../src/tasks/alerts.mjs';
import { diskKey } from '../src/care-spots.mjs';
import { sens } from '../src/html.mjs';
import { diskWords } from '../src/pages/settings-backups-place.mjs';

const MARKER = 'MARKER-disk';
async function setup(t, { choose = true, wait, keep } = {}) {
  const w = world(t);
  const home = join(w.base, 'home');
  const volumes = join(w.base, 'Volumes');
  const mount = join(volumes, MARKER);
  for (const dir of [home, mount]) mkdirSync(dir, { recursive: true });
  const env = { HOME: process.env.HOME, OWNBUDDY_BACKUP_DIR: process.env.OWNBUDDY_BACKUP_DIR };
  process.env.HOME = home;
  delete process.env.OWNBUDDY_BACKUP_DIR;
  t.after(() => { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const state = { out: false, writable: true, fs: 'apfs', locked: false, hung: false, execs: 0, later: 0 };
  const disks = {
    platform: 'darwin', volumes, wait, keep,
    exec: async () => (state.execs++, state.hung) ? new Promise(() => {}) : `<plist><dict><key>MountPoint</key><string>${mount}</string><key>VolumeName</key><string>${MARKER}</string><key>Internal</key><false/><key>FilesystemType</key><string>${state.fs}</string>${state.locked ? '<key>FileVault</key><true/>' : ''}${state.writable ? '' : '<key>WritableVolume</key><false/>'}</dict></plist>`,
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
  if (choose) writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ backup: { place: chosen.place } }));
  const holdDir = join(w.data, '.restore');
  const started = [];
  const care = createCare({
    rootDir: join(w.base, 'app'), dataDir: w.data, disks, now: () => new Date(Date.now() + state.later),
    getRuns: () => ({ list: () => [], start: (kind, params) => { const r = RUN_KINDS[kind].build(params, { dataDir: w.data, stateDir, runId: 'r1', today: '2026-12-26' }); started.push(r); return r.error ? { ok: false } : { ok: true, run: { id: 'r1' } }; } }),
    getHold: () => ({ take: async () => { mkdirSync(holdDir); writeFileSync(join(holdDir, 'hold'), JSON.stringify({ pid: process.pid })); return { ok: true, release: () => rmSync(holdDir, { recursive: true, force: true }) }; } }),
  });
  t.after(() => care.close());
  const lines = [];
  const out = (line) => lines.push(line);
  const backupNow = async () => { care.start('hand'); await careBackup({ dataDir: w.data, out, stopped: () => false, disks, fs: disks.fs, free: () => 1e12 }); return lines.at(-1).result; };
  const onDisk = join(mount, 'Ownbuddy Backups');
  const names = () => readdirSync(onDisk).filter((n) => n !== MARK);
  const page = async (query = '') => (await render({ csrf: 'tok', query: new URLSearchParams(query), jobs: { zone: 'UTC', now: () => Date.now() }, care })).body.__html;
  const press = async (place) => (await actions['backup-place'].runDirect({ place }, { care })).redirect;
  const settings = () => JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8'));
  return { ...w, stateDir, page, press, settings, home, mount, onDisk, names, state, disks, care, backupNow, lines, out, started, chosen };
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
  assert.deepEqual(await w.care.deleteBackup(safety, { only: 'all' }), { ok: true });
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
  assert.deepEqual(await w.care.deleteBackup(r.name, { only: 'all' }), { ok: false, code: 'disk-readonly' });
  assert.equal((await w.care.restore(r.name)).ok, true);
  rmSync(join(w.data, '.restore'), { recursive: true });
  w.state.writable = true;
  assert.deepEqual(await w.care.deleteBackup(r.name, { only: 'all' }), { ok: true });
  assert.deepEqual(w.names(), []);
  assert.equal(readCare(w.data).lastGood, null);
});

const words = (html) => html.replace(/<input type="hidden"[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const hidden = sens(MARKER).__html;
const card = (html) => html.match(/<section class="card" id="where">.*?<\/section>/s)?.[0] ?? '';

test('the card: a disk is offered with the warning before the press, chosen, and the computer can be chosen again', async (t) => {
  const w = await setup(t, { choose: false });
  rmSync(w.onDisk, { recursive: true });
  w.state.fs = 'apfs'; // not known to be locked, so the sentence is said
  let html = await w.page('look=1');
  assert.match(card(html), /value="computer" checked/);
  assert.match(card(html), new RegExp(`value="${diskKey(w.mount)}">`));
  assert.match(words(card(html)), /Outside disk, .*Anyone who has the disk can open the files\. They are not locked with a password\./);
  assert.match(words(card(html)), /Choosing a disk makes a folder named Ownbuddy Backups on it/);
  assert.equal(card(html).split(MARKER).length - 1, card(html).split(hidden).length - 1, card(html));
  assert.equal(existsSync(w.onDisk), false, 'looking makes nothing');

  assert.equal(await w.press(diskKey(w.mount)), '/settings/backups?place=disk&was=computer#where');
  assert.equal(existsSync(join(w.onDisk, MARK)), true);
  assert.equal(w.settings().backup.place.name, MARKER);
  html = await w.page('place=disk&was=computer');
  assert.match(words(card(html)), /Saved\. Backups go to MARKER-disk ?\. Backups already on this computer stay/);
  assert.match(card(html), new RegExp(`value="${diskKey(w.mount)}" checked`));
  assert.doesNotMatch(words(card(await w.page('place=computer&was=disk'))), /Saved\./, 'a message only when it is so');

  assert.equal(await w.press('computer'), '/settings/backups?place=computer&was=disk#where');
  assert.equal(w.settings().backup.place, null);
  assert.match(words(card(await w.page('place=computer&was=disk'))), /The backups on the outside disk stay on it/);
  assert.equal(await w.press('ffffffffffff'), '/settings/backups?place=disk-away#where');
  assert.match(words(await w.page('place=disk-away')), /That disk is not connected any more\. Nothing was changed\./);
  for (const place of ['', '/Volumes/x', 'disk']) assert.ok(actions['backup-place'].validate(new URLSearchParams({ place })).error);
});

test('the disk away: said in words, this computer can still be chosen, and what can be shown stays', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  writeFileSync(join(w.data, 'reminders.md'), 'changed');
  assert.equal((await w.care.restore(r.name)).ok, true); // makes a safety copy on this computer
  await careRestore({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, free: () => 1e12 });
  rmSync(join(w.data, '.restore'), { recursive: true });
  let html = await w.page();
  assert.match(words(html), /On the outside disk\./);
  assert.match(words(html), /On this computer\./);
  assert.match(words(html), /Last backup: .* on MARKER-disk ?\./);
  renameSync(w.mount, join(w.base, 'drawer'));
  html = await w.page();
  assert.match(words(html), /MARKER-disk is not connected\. Connect it before your next backup\./);
  assert.match(words(html), /Your backups .*On this computer\./, 'the list is not hidden');
  assert.match(card(html), /value="keep" checked/);
  assert.match(card(html), /value="computer">/);
  assert.equal(html.split(MARKER).length - 1, html.split(hidden).length - 1);
  assert.equal(await w.press('keep'), '/settings/backups?place=disk&was=computer#where');
  assert.equal(w.settings().backup.place.name, MARKER, 'keep changes nothing');
  assert.equal(await w.press('computer'), '/settings/backups?place=computer&was=disk#where');
  assert.match(words(await w.page()), /Last backup: .* on an outside disk\./);
});

test('weekly with the disk away: not made, said on the page and Home, no alert, tried again once when it is back', async (t) => {
  const w = await setup(t);
  w.care.setWeekly(true);
  renameSync(w.mount, join(w.base, 'drawer'));
  const runBackup = () => careBackup({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, fs: w.disks.fs, free: () => 1e12 });
  await w.care.tick();
  assert.equal(w.started.length, 1);
  await runBackup();
  assert.equal(readCare(w.data).weeklyFailed.code, 'disk-away');
  assert.match(words(await w.page()), /Your weekly backup did not work\. MARKER-disk is not connected\./);
  assert.match(homeBackupLine({ care: w.care }).__html, /Your weekly backup did not work/);
  assert.equal(alertText({ kind: 'backup', status: 'failed', params: { by: 'weekly' } }), null);
  await w.care.tick();
  assert.equal(w.started.length, 1, 'still away: nothing is started');
  renameSync(join(w.base, 'drawer'), w.mount);
  w.state.later = 60_000; // the next minute
  await w.care.tick();
  assert.equal(w.started.length, 2);
  await w.care.tick();
  assert.equal(w.started.length, 2, 'one try each time it comes back');
  await runBackup();
  assert.equal(w.lines.at(-1).result.ok, true);
  assert.equal(readCare(w.data).weeklyFailed, null);
});

test('Check everything works: a chosen disk that is away is "Have a look", and a good one is good on either place', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  const line = async () => (await Promise.all(healthLines({ rootDir: w.base, dataDir: w.data, modules: {}, registry: [], jobs: { platform: 'darwin' }, care: w.care }).filter((l) => l.key === 'backup').map((l) => l.run())))[0];
  assert.equal((await line()).state, 'good');
  renameSync(w.mount, join(w.base, 'drawer'));
  assert.deepEqual(await line(), { state: 'look', code: 'disk' });
  renameSync(join(w.base, 'drawer'), w.mount);
  w.state.writable = false;
  assert.equal((await line()).code, 'disk-readonly');
  w.state.writable = true;
  await w.press('computer');
  assert.equal((await line()).code, 'other-place');
});

test('every disk code has its own words with what to do, the name only inside sens()', () => {
  const s = { place: { disk: { name: MARKER, connected: false } } };
  const said = new Set();
  for (const code of ['disk-away', 'disk-other', 'disk-two', 'disk-changed', 'disk-refused', 'disk-readonly', 'disk-gone', 'full', 'disk']) {
    const got = diskWords(s, code);
    const text = got?.__html ?? got;
    assert.match(text ?? '', /choose|Choose|Connect|Unplug|Allow/, code);
    assert.equal(text.split(MARKER).length, text.split(hidden).length, code);
    said.add(text);
  }
  assert.equal(said.size, 9);
  assert.equal(diskWords(s, 'write'), null);
});

test('unfinished folders on the chosen disk are cleared when Ownbuddy starts', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  const half = join(w.onDisk, '.ownbuddy-unfinished-0123456789abcdef');
  mkdirSync(half);
  writeFileSync(join(half, 'owner.json'), JSON.stringify({ pid: 999999999, copyId: readCare(w.data).copyId, host: hostname() }));
  await w.care.begin();
  assert.equal(existsSync(half), false);
});

async function checkedAgain(care, name, side) {
  assert.equal(await care.recheck(name, side), 'started');
  for (let i = 0; i < 500 && care.checkState(name, side) === 'running'; i++) await new Promise((ok) => setTimeout(ok, 10));
  return care.checkState(name, side);
}

// One name in both places: the computer's backup is copied to the disk under the same name.
async function twins(t) {
  const w = await setup(t);
  await w.press('computer');
  const r = await w.backupNow();
  const own = join(w.home, 'Ownbuddy Backups', r.name);
  cpSync(own, join(w.onDisk, r.name), { recursive: true });
  await w.press(diskKey(w.mount));
  const plan = (action, where) => actions[action].plan({ name: r.name, ...(where && { where }) }, { care: w.care, dataDir: w.data, jobs: { zone: 'UTC' } });
  const yes = (action, p, understood) => actions[action].confirmed(p, { care: w.care, fields: new URLSearchParams(understood ? { understood: '1' } : {}) });
  return { ...w, name: r.name, own, there: join(w.onDisk, r.name), plan: async (a, where) => ({ ...(await plan(a, where)), args: { name: r.name, where } }), yes };
}

test('two of one name: each press names its place, and only that one is deleted', async (t) => {
  const w = await twins(t);
  const html = await w.page();
  for (const where of ['disk', 'computer']) {
    for (const action of ['backup-restore', 'backup-delete', 'backup-show']) {
      assert.match(html, new RegExp(`action="/career/do/${action}" class="gr-inline">(<input type="hidden" [^>]*>){2}<input type="hidden" name="where" value="${where}">`), `${action} ${where}`);
    }
    assert.deepEqual(actions['backup-delete'].validate(new URLSearchParams({ name: w.name, where })).args, { name: w.name, where });
  }
  assert.ok(actions['backup-delete'].validate(new URLSearchParams({ name: w.name, where: 'x' })).error);
  const p = await w.plan('backup-delete', 'computer');
  assert.equal(p.sentence.startsWith('Delete the backup'), true, 'the twin counts: it is not the only one');
  assert.equal(p.rows[0], 'This backup is on this computer.');
  assert.equal((await w.plan('backup-delete', 'disk')).rows[0], 'This backup is on the outside disk.');
  assert.equal((await w.yes('backup-delete', p)).redirect.includes('deleted='), true);
  assert.deepEqual([existsSync(w.own), existsSync(w.there)], [false, true]);
  assert.equal((await w.plan('backup-delete', 'disk')).sentence, 'Delete your only complete backup?');
});

test('two of one name: the last backup noted on the disk stays noted when the other is deleted', async (t) => {
  const w = await twins(t);
  writeCare(w.data, { lastGood: { ...readCare(w.data).lastGood, place: `disk:${w.chosen.place.id}` } });
  await w.yes('backup-delete', await w.plan('backup-delete', 'computer'));
  assert.equal(readCare(w.data).lastGood?.name, w.name);
});

test('two of one name: without a place nothing is guessed, and a changed folder is not used at yes', async (t) => {
  const w = await twins(t);
  assert.deepEqual(await w.care.deleteBackup(w.name), { ok: false, code: 'moved' });
  assert.deepEqual(await w.care.restore(w.name), { ok: false, code: 'moved' });
  assert.deepEqual([existsSync(w.own), existsSync(w.there)], [true, true]);
  for (const action of ['backup-restore', 'backup-delete']) {
    const p = await w.plan(action, 'computer');
    renameSync(w.own, `${w.own}-aside`);
    cpSync(w.there, w.own, { recursive: true }); // another folder under the same name
    assert.match((await w.yes(action, p)).redirect, /said=(r|d)-moved/, action);
    assert.equal(existsSync(w.there) && existsSync(w.own), true);
    rmSync(w.own, { recursive: true });
    renameSync(`${w.own}-aside`, w.own);
  }
});

test('two of one name: Restore, Check again and Show take the one that was pressed', async (t) => {
  const w = await twins(t);
  writeFileSync(join(w.own, 'files', 'reminders.md'), 'spoiled');
  writeCare(w.data, { damaged: [w.name] }); // the computer's one was found damaged
  assert.deepEqual((await w.care.backups()).rows.map((b) => [b.where, b.state]).sort(), [['computer', 'damaged'], ['disk', 'ok']]);
  assert.equal(await checkedAgain(w.care, w.name, 'disk'), 'ok');
  assert.deepEqual(readCare(w.data).damaged, [w.name]);
  assert.equal(w.care.checkState(w.name, 'computer'), '', 'the twin was not checked');
  assert.match(words(await w.page(`checked=${w.name}&where=disk`)), /Checked again: that backup is fine/);
  const pressed = await actions['backup-recheck'].runDirect({ name: w.name, where: 'computer' }, { care: w.care });
  assert.equal(pressed.redirect, `/settings/backups?checked=${encodeURIComponent(w.name)}&where=computer#now`);
  assert.equal(await checkedAgain(w.care, w.name, 'computer'), 'damaged');
  assert.equal((await w.yes('backup-restore', await w.plan('backup-restore', 'disk'))).redirect, '/restore');
  assert.equal(readCare(w.data).restoring.place, w.onDisk);
  assert.equal(readCare(w.data).restoring.side, 'disk');
  rmSync(join(w.data, '.restore'), { recursive: true });
  const shown = [];
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, open: async (dir) => shown.push(dir) > 0 });
  await care.show(w.name, 'computer');
  await care.show(w.name, 'disk');
  assert.deepEqual(shown, [w.own, w.there]);
  assert.match((await actions['backup-show'].runDirect({ name: w.name, where: 'disk' }, { care: { show: async () => 'failed' } })).redirect, /said=show-failed-disk/);
  assert.match(words(await w.page('said=show-failed-disk')), /open Ownbuddy Backups on it/);
});

test('a damaged backup on the disk does not mark its twin on this computer', async (t) => {
  const w = await twins(t);
  writeFileSync(join(w.there, 'files', 'reminders.md'), 'spoiled');
  await w.yes('backup-restore', await w.plan('backup-restore', 'disk'));
  await careRestore({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, free: () => 1e12 });
  assert.deepEqual(readCare(w.data).damaged, [`disk/${w.name}`]);
  assert.deepEqual((await w.care.backups()).rows.map((b) => [b.where, b.state]).sort(), [['computer', 'ok'], ['disk', 'damaged']]);
});

test('Undo restore is the safety copy on this computer, not a backup of its name on the disk', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  writeFileSync(join(w.data, 'reminders.md'), 'changed');
  await w.care.restore(r.name, { side: 'disk' });
  await careRestore({ dataDir: w.data, out: w.out, stopped: () => false, disks: w.disks, free: () => 1e12 });
  const { safetyName, safetyId, side } = readCare(w.data).restoring;
  assert.match(safetyId, /^[0-9a-f]{16}$/);
  assert.equal(side, 'disk');
  rmSync(join(w.data, '.restore'), { recursive: true });
  cpSync(join(w.home, 'Ownbuddy Backups', safetyName), join(w.onDisk, safetyName), { recursive: true, force: false, errorOnExist: false });
  writeCare(w.data, { restoring: null, lastRestore: { at: new Date().toISOString(), ok: true, run: 'r1', name: safetyName, safetyName, safetyId, side: 'disk' } });
  const undo = () => w.page().then((h) => h.match(/<form [^>]*backup-restore" class="gr-inline">(?:<input type="hidden"[^>]*>){3}<button[^>]*id="undo-restore"/)?.[0] ?? '');
  assert.match(await undo(), /name="where" value="computer"/, 'also when the name restored from the disk is the safety copy’s');
  writeCare(w.data, { lastRestore: { ...readCare(w.data).lastRestore, safetyId: 'f'.repeat(16) } });
  assert.equal(await undo(), '');
});

test('a backup of another copy: the confirm page warns; one of this copy does not', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  const plan = () => actions['backup-restore'].plan({ name: r.name, where: 'disk' }, { care: w.care, dataDir: w.data, jobs: { zone: 'UTC' } });
  assert.equal((await plan()).warning, undefined);
  writeCare(w.data, { copyId: 'b'.repeat(16) });
  assert.match((await plan()).warning, /made by another copy of Ownbuddy\. It may hold another computer’s or another person’s files\./);
});

test('the sentence about anyone who has the disk is left out only for one known to be locked', async (t) => {
  const w = await setup(t);
  assert.match(words(card(await w.page())), /Anyone who has the disk can open the files/);
  w.state.locked = true;
  assert.doesNotMatch(words(card(await w.page())), /Anyone who has the disk/);
});

// ---- A code always has words ----
const sources = (...files) => files.map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
const found = (text, pattern) => [...new Set([...text.matchAll(pattern)].map((m) => m[1]))];

test('every code Restore and Delete can answer with has words on the Backups page', () => {
  const disk = found(sources('../../scripts/care/disks.mjs', '../../scripts/care/backup.mjs', '../src/care-spots.mjs', '../src/care-wiring.mjs'), /'(disk-[a-z]+)'/g);
  assert.ok(disk.length >= 8, String(disk));
  const wiring = sources('../src/care-wiring.mjs');
  const part = (from, to) => wiring.slice(wiring.indexOf(from), wiring.indexOf(to));
  const restore = part('async function restore(', 'const stopRestore');
  const remove = part('async function deleteBackup(', '// settle: false');
  const own = (text) => found(text, /(?:no\(|code: |\?\? )'([a-z-]+)'/g);
  assert.ok(own(restore).includes('moved') && own(remove).includes('busy'));
  const missing = [...[...disk, ...own(restore).filter((c) => c !== 'state')].map((c) => `r-${c}`), ...[...disk, ...own(remove)].map((c) => `d-${c}`)]
    .filter((c) => !SAID_CODES.includes(c));
  assert.deepEqual(missing, []);
});

test('every disk code the restore program can note has its own words on the Restore page', async () => {
  const codes = [...new Set([...found(sources('../tools/care-restore.mjs'), /'(disk-[a-z]+)'/g), ...found(String(lookAtDisk), /'(disk-[a-z]+)'/g)])];
  assert.ok(codes.length >= 3, String(codes));
  assert.deepEqual(codes.filter((c) => restoreWhy(c) === 'Try again.'), []);
});

test('Delete on a read-only disk is not offered, and a press from an old page is answered in words', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  assert.match(await w.page(), /backup-delete/);
  w.state.writable = false;
  assert.doesNotMatch(await w.page(), /backup-delete/);
  assert.match(words(await w.page('said=d-disk-readonly')), /Nothing was deleted\. The disk can only be read/);
  assert.match(words(await w.page('said=r-disk-away')), /Nothing was changed\. The disk is not connected\./);
});

// ---- Choosing this computer ----
test('choosing another place clears a weekly failure and makes the weekly backup due there', async (t) => {
  const w = await setup(t);
  await w.backupNow(); // a good one today
  w.care.setWeekly(true);
  writeCare(w.data, { weeklyFailed: { at: new Date().toISOString(), code: 'disk-away' }, lastTry: readCare(w.data).lastGood.day });
  await w.press('keep');
  assert.ok(readCare(w.data).weeklyFailed, 'the same place: nothing is forgotten');
  await w.press('computer');
  assert.equal(readCare(w.data).weeklyFailed, null);
  assert.equal(w.care.failed(), null);
  const before = w.started.length;
  await w.care.tick();
  assert.equal(w.started.length, before + 1);
});

// ---- A disk that never answers ----
test('a disk that never answers holds no page up, and is asked only once', async (t) => {
  const w = await setup(t, { wait: 150 });
  w.care.setWeekly(true);
  const app = await startApp({ dataDir: w.data, rootDir: join(w.base, 'app'), disks: w.disks });
  t.after(() => { app.server.closeAllConnections(); return app.close(); });
  w.state.hung = true;
  w.state.execs = 0;
  for (let i = 0; i < 2; i++) {
    for (const path of ['/', '/settings', '/settings/backups', '/settings/backups?look=1', '/reminders']) {
      const from = Date.now();
      const r = await Promise.race([get(app.port, path), new Promise((ok) => { setTimeout(ok, 10_000, {}).unref(); })]);
      assert.equal(r.status, 200, `${path}, after ${Date.now() - from} ms`);
    }
  }
  assert.match(words((await get(app.port, '/settings/backups')).body), /still looking for MARKER-disk/);
  assert.match(words((await get(app.port, '/settings/backups?look=1')).body), /Still looking at a disk that has not answered/);
  await w.care.tick();
  assert.equal(await w.press(diskKey(w.mount)), '/settings/backups?place=disk-looking#where');
  assert.ok(w.state.execs <= 2, `asked ${w.state.execs} times`); // once by the app, once by the test's own care
  const line = (await Promise.all(healthLines({ rootDir: w.base, dataDir: w.data, modules: {}, registry: [], jobs: { platform: 'darwin' }, care: w.care }).filter((l) => l.key === 'backup').map((l) => l.run())))[0];
  assert.notEqual(line.state, 'good');
  assert.notEqual(line.code, 'disk');
});

test('a folder on the disk that never answers is read once, not once a page', async (t) => {
  const w = await setup(t, { wait: 100 });
  let reads = 0;
  const readdir = w.disks.fs.readdir;
  w.disks.fs = { ...w.disks.fs, readdir: (p, o) => (p === w.onDisk ? (reads++, new Promise(() => {})) : readdir(p, o)) };
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) });
  for (let i = 0; i < 3; i++) assert.equal((await care.state()).place.problem, 'disk-looking');
  assert.equal(reads, 1);
});

test('disks are asked side by side, and one that does not answer is left out after the time', async (t) => {
  const w = await setup(t);
  const mounts = ['a', 'b', 'c'].map((n) => join(w.disks.volumes, n));
  for (const m of mounts) mkdirSync(m);
  const pending = new Map();
  let asked = 0, answering = 0, both;
  const together = new Promise((ok) => { both = ok; }); // the first two answer only when both were asked
  const exec = (_cmd, args) => {
    asked++;
    const at = args.at(-1);
    if (at.endsWith('/c')) return new Promise(() => {});
    if (++answering === 2) both(); // the silent one may be asked in between
    return together.then(() => `<plist><dict><key>MountPoint</key><string>${at}</string><key>VolumeName</key><string>${at.slice(-1)}</string><key>Internal</key><false/><key>FilesystemType</key><string>apfs</string></dict></plist>`);
  };
  const fs = fakeFs({ lstat: async (real, p, o) => { const st = await real(p, o); if (mounts.includes(p)) st.dev += 1; return st; } });
  const one = await listDisks({ platform: 'darwin', volumes: w.disks.volumes, exec, fs, pending, wait: 1500, only: (name) => name.length === 1 });
  assert.deepEqual([one.map((d) => d.name), one.waiting], [['a', 'b'], 1]);
  await listDisks({ platform: 'darwin', volumes: w.disks.volumes, exec, fs, pending, wait: 200, only: (name) => name === 'c' });
  assert.equal(asked, 3, 'the one that hangs is not asked again');
});

test('a disk that stays away is asked for less and less often by the weekly tick', async (t) => {
  const w = await setup(t);
  w.care.setWeekly(true);
  renameSync(w.mount, join(w.base, 'drawer'));
  writeCare(w.data, { weeklyFailed: { at: new Date().toISOString(), code: 'disk-away' }, lastTry: new Date().toLocaleDateString('sv') });
  let looks = 0;
  const lstat = w.disks.fs.lstat;
  w.disks.fs.lstat = (p, o) => { if (p === w.disks.volumes) looks++; return lstat(p, o); };
  for (let minute = 0; minute < 60; minute++) { w.state.later = minute * 60_000; await w.care.tick(); }
  assert.ok(looks >= 4 && looks <= 8, `${looks} looks in an hour`);
});

// ---- No disk is read before the person asks ----
test('without a chosen disk, no disk is touched until Look for disks is pressed', async (t) => {
  const w = await setup(t, { choose: false });
  w.care.setWeekly(true);
  let touched = 0;
  const { fs } = w.disks;
  for (const name of ['lstat', 'readdir', 'stat', 'statfs', 'realpath', 'open', 'readFile']) {
    const real = fs[name];
    fs[name] = (p, ...rest) => { if (String(p).startsWith(w.disks.volumes)) touched++; return real(p, ...rest); };
  }
  w.state.execs = 0;
  let html = await w.page();
  await w.care.state();
  await w.care.tick();
  assert.deepEqual([touched, w.state.execs], [0, 0]);
  assert.match(card(html), /value="computer" checked/);
  assert.match(words(card(html)), /Look for disks/);
  assert.doesNotMatch(card(html), /place-save|Look for disks again/);
  assert.equal(html.includes(MARKER), false);
  html = await w.page('look=1');
  assert.ok(w.state.execs > 0);
  assert.match(card(html), new RegExp(`value="${diskKey(w.mount)}">`));
  assert.match(card(html), /place-save/);
});

test('with a chosen disk only that one is asked, until Look for disks is pressed', async (t) => {
  const w = await setup(t);
  mkdirSync(join(w.disks.volumes, 'Other'));
  const asked = [];
  const exec = w.disks.exec;
  w.disks.exec = (cmd, args) => { asked.push(args.at(-1)); return exec(cmd, args); };
  const lstat = w.disks.fs.lstat;
  w.disks.fs.lstat = async (p, o) => { const st = await lstat(p, o); if (p === join(w.disks.volumes, 'Other')) st.dev += o?.bigint ? 2n : 2; return st; };
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) });
  await care.state();
  await care.places();
  assert.deepEqual([...new Set(asked)], [w.mount]);
  await care.places({ look: true });
  assert.ok(asked.includes(join(w.disks.volumes, 'Other')));
});

// ---- A settings file that cannot be read ----
test('a broken settings file: Back up now saves nothing anywhere and says why', async (t) => {
  const w = await setup(t);
  writeFileSync(join(w.stateDir, 'settings.json'), '{ not json');
  const built = RUN_KINDS.backup.build({ by: 'hand' }, { dataDir: w.data, stateDir: w.stateDir, runId: 'r1', today: '2026-12-26' });
  assert.ok(built.error);
  assert.deepEqual([readCare(w.data).lastResult.ok, readCare(w.data).lastResult.code], [false, 'settings']);
  assert.equal(existsSync(join(w.home, 'Ownbuddy Backups')), false);
  assert.match(words(await w.page()), /cannot read your settings file, which says where backups go, so no backup was made/);
});

// ---- Health and "was deleted" ----
test('health: only a disk that is away says "Connect it"', async (t) => {
  const s = (problem) => ({ state: async () => ({ place: { problem, disk: { name: MARKER, connected: false } }, backups: [], weekly: {} }) });
  const code = async (problem) => (await healthLines({ rootDir: '/', dataDir: '/', modules: {}, registry: [], jobs: { platform: 'darwin' }, care: s(problem) }).find((l) => l.key === 'backup').run()).code;
  assert.equal(await code('disk-away'), 'disk');
  for (const problem of ['disk-refused', 'disk-changed', 'disk-two', 'disk-other']) assert.equal(await code(problem), 'disk-other', problem);
});

test('"was deleted" is said when the twin in the other place is still there', async (t) => {
  const w = await twins(t);
  const { name } = w;
  const go = await w.yes('backup-delete', await w.plan('backup-delete', 'disk'), true);
  assert.match(go.redirect, /where=disk/);
  assert.match(words(await w.page(go.redirect.split('?')[1].split('#')[0])), /The backup of .* was deleted\./);
});

test('one answer of the disk serves the looks of the next few seconds', async (t) => {
  const w = await setup(t, { keep: 60_000 });
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) });
  w.state.execs = 0;
  await care.state();
  await care.places();
  await care.state();
  assert.equal(w.state.execs, 1);
});

// ---- The chosen disk under another name ----
function moved(w, to) { // the disk is renamed, or the Mac mounts it as "Name 1"; diskutil finds it by its uuid
  const UUID = '0A1B2C3D-0000-4000-8000-00000000ABCD';
  const at = { mount: w.mount, name: MARKER };
  const asked = [];
  w.disks.exec = async (_program, args) => {
    const what = args.at(-1);
    asked.push(what);
    if (what !== UUID && what !== at.mount) throw new Error('no such disk');
    return `<plist><dict><key>MountPoint</key><string>${at.mount}</string><key>VolumeName</key><string>${at.name}</string><key>VolumeUUID</key><string>${UUID}</string><key>Internal</key><false/><key>FilesystemType</key><string>apfs</string></dict></plist>`;
  };
  const lstat = w.disks.fs.lstat;
  w.disks.fs = { ...w.disks.fs, lstat: async (p, o) => { const st = await lstat(p, o); if (at.mount !== w.mount && (p === at.mount || p.startsWith(`${at.mount}/`))) st.dev += o?.bigint ? 1n : 1; return st; } };
  return { UUID, asked, at, to: () => { at.mount = join(w.disks.volumes, to.folder); at.name = to.name; renameSync(w.mount, at.mount); } };
}

for (const to of [{ folder: 'Holiday pictures', name: 'Holiday pictures' }, { folder: `${MARKER} 1`, name: MARKER }]) {
  test(`the chosen disk is found again as ${to.folder}, and no other disk is read`, async (t) => {
    const w = await setup(t, { choose: false });
    const other = join(w.disks.volumes, 'Other');
    mkdirSync(other);
    const disk = moved(w, to);
    const chosen = await chooseDisk(w.mount, w.disks);
    assert.equal(chosen.place.uuid, disk.UUID);
    writeFileSync(join(w.stateDir, 'settings.json'), JSON.stringify({ backup: { place: chosen.place } }));
    disk.to();
    disk.asked.length = 0;
    const s = await createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) }).state();
    assert.deepEqual([s.place.problem, s.place.path, s.place.disk.name], [null, join(disk.at.mount, 'Ownbuddy Backups'), to.name]);
    assert.ok(disk.asked.length >= 1);
    assert.deepEqual(disk.asked.filter((a) => a !== disk.UUID && a !== disk.at.mount), []);
  });
}

// ---- A disk that stops answering after the page loaded ----
test('Restore, Delete, Check again and Show never wait for a disk that stopped answering, and say so', async (t) => {
  const w = await setup(t, { wait: 1000, keep: 60_000 });
  const r = await w.backupNow();
  let hung = false;
  const { fs } = w.disks;
  const [lstat, readdir] = [fs.lstat, fs.readdir];
  const never = (p) => hung && String(p).startsWith(w.mount);
  w.disks.fs = { ...fs, lstat: (p, o) => (never(p) ? new Promise(() => {}) : lstat(p, o)), readdir: (p, o) => (never(p) ? new Promise(() => {}) : readdir(p, o)) };
  const shown = [];
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, open: async (dir) => shown.push(dir) > 0, getRuns: () => ({ list: () => [] }) });
  assert.equal((await care.state()).backups.length, 1, 'the page loaded');
  hung = true;
  const ctx = { care, dataDir: w.data, jobs: { zone: 'UTC' } };
  const args = { name: r.name, where: 'disk' };
  const from = Date.now();
  const got = await Promise.race([Promise.all([
    actions['backup-restore'].plan(args, ctx), actions['backup-delete'].plan(args, ctx),
    actions['backup-recheck'].runDirect(args, ctx), actions['backup-show'].runDirect(args, ctx),
    care.restore(r.name, { side: 'disk' }), care.deleteBackup(r.name, { side: 'disk', only: 'all' }),
  ]), new Promise((ok) => { setTimeout(ok, 15_000, null).unref(); })]);
  assert.ok(got, `still waiting after ${Date.now() - from} ms`);
  assert.deepEqual(got.slice(0, 4).map((g) => g.redirect.match(/said=([a-z-]+)/)?.[1]), ['r-disk-looking', 'd-disk-looking', 'c-disk-looking', 's-disk-looking']);
  assert.deepEqual(got.slice(4), [{ ok: false, code: 'disk-looking' }, { ok: false, code: 'disk-looking' }]);
  assert.deepEqual(shown, []);
  hung = false;
  for (const said of ['r', 'd', 'c', 's']) assert.match(words(await w.page(`said=${said}-disk-looking`)), /The disk has not answered yet/);
});

// ---- A check that stops half way, and one that is only slow ----
for (const slow of [false, true]) {
  test(`Check again on a disk ${slow ? 'that is slow but goes on is left to finish' : 'that stops answering gets an end: it could not be read'}`, async (t) => {
    const w = await setup(t);
    const r = await w.backupNow();
    writeCare(w.data, { damaged: [`disk/${r.name}`] });
    const { fs } = w.disks;
    let opens = 0;
    const open = (p, ...rest) => {
      if (!String(p).startsWith(join(w.onDisk, r.name, 'files'))) return fs.open(p, ...rest);
      opens++;
      return slow ? new Promise((ok) => setTimeout(ok, 150)).then(() => fs.open(p, ...rest)) : new Promise(() => {});
    };
    const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: { ...w.disks, stall: 600, fs: { ...fs, open } }, getRuns: () => ({ list: () => [] }) });
    assert.equal(await checkedAgain(care, r.name, 'disk'), slow ? 'ok' : 'unread');
    assert.deepEqual(readCare(w.data).damaged, slow ? [] : [`disk/${r.name}`], 'nothing is noted about one that was not read');
    if (slow) return assert.ok(opens >= 3, `${opens} files, together longer than the time without a step`);
    assert.equal(await care.recheck(r.name, 'disk'), 'unread', 'no second read is started on it');
    assert.equal(opens, 1);
  });
}

// ---- The restore branch's rules, with one name in both places ----
test('two of one name: "Undone" only for the safety copy on this computer', async (t) => {
  const w = await twins(t);
  writeCare(w.data, { lastRestore: { at: new Date().toISOString(), ok: true, run: 'r1', name: 'x', safetyName: w.name } });
  const undo = async (side) => {
    assert.equal((await w.care.restore(w.name, { side })).ok, true);
    const { undo: said } = readCare(w.data).restoring;
    rmSync(join(w.data, '.restore'), { recursive: true });
    return !!said;
  };
  assert.equal(await undo('disk'), false);
  assert.equal(await undo('computer'), true);
});

test('two of one name: the only-complete warning counts the twin, and says when it is another copy’s', async (t) => {
  const w = await twins(t);
  const plan = () => w.plan('backup-delete', 'computer');
  assert.equal((await plan()).warning, undefined);
  const file = join(w.there, 'ownbuddy-backup.json');
  writeFileSync(file, JSON.stringify(sealSummary({ ...JSON.parse(readFileSync(file, 'utf8')), copyId: 'b'.repeat(16) })));
  const p = await plan();
  assert.deepEqual([p.only, p.sentence.startsWith('Delete the backup of')], ['own', true]);
  assert.match(p.warning, /no complete backup of your own/);
  assert.match((await w.yes('backup-delete', p, true)).redirect, /deleted=.*&where=computer/);
});

// ---- What QA found with real disks ----
test('a delete that leaves files behind never says deleted, and says what happens next', async (t) => {
  const w = await setup(t);
  const r = await w.backupNow();
  const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) });
  const shut = join(w.onDisk, r.name, 'files'); // nothing can be taken out of it
  chmodSync(shut, 0o500);
  const got = await care.deleteBackup(r.name, { side: 'disk', only: 'all' });
  const left = readdirSync(w.onDisk).filter((n) => n.startsWith('.ownbuddy-deleting-'));
  assert.equal(left.length, 1);
  chmodSync(join(w.onDisk, left[0], 'files'), 0o700);
  assert.deepEqual(got, { ok: false, code: 'leftover' });
  assert.equal(readCare(w.data).lastGood, null, 'it is not the last backup any more');
  assert.match(words(await w.page('said=d-leftover')), /Not everything was deleted\. .*hidden folder in Ownbuddy Backups.*tries again/);
});

test('a try with the disk away, then the disk back: Check and Backups say the same', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  renameSync(w.mount, join(w.base, 'drawer'));
  await w.backupNow();
  const line = async () => (await healthLines({ rootDir: w.base, dataDir: w.data, modules: {}, registry: [], jobs: { platform: 'darwin' }, care: w.care }).find((l) => l.key === 'backup').run());
  renameSync(join(w.base, 'drawer'), w.mount);
  assert.match(words(await w.page()), /The backup did not work\. Your outside disk could not be used then\./);
  assert.equal((await line()).code, 'failed');
  await w.backupNow(); // one that works: nothing is told any more
  const after = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: w.disks, getRuns: () => ({ list: () => [] }) });
  assert.equal(after.failed(), null);
});

test('a restore that did not work is told once, and not after a later backup worked', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  const failed = (at) => writeCare(w.data, { lastRestore: { at, ok: false, code: 'disk-gone', run: 'r1' } });
  const said = /The disk was taken out while the backup was being read/;
  failed(new Date(Date.now() + 1000).toISOString());
  assert.match(words(await w.page()), said);
  assert.doesNotMatch(words(await w.page()), said, 'seen once');
  failed(new Date(Date.now() - 60_000).toISOString());
  assert.doesNotMatch(words(await w.page()), said, 'a backup worked since');
});

test('the chosen disk away and another of its name: the two are told apart, and the list says what is missing', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  rmSync(w.onDisk, { recursive: true }); // another disk, at the same path and with the same name
  const html = await w.page('look=1');
  assert.match(words(card(html)), /MARKER-disk ?\(another disk\)/);
  assert.match(words(card(html)), /It has the same name as your chosen disk, but it is not that disk\./);
  assert.match(words(html), /The backups on your outside disk are not in this list just now\. They show again when the disk is connected\./);
});

test('wording: before any try nothing is said to have been saved; spare room is explained', async (t) => {
  const w = await setup(t);
  renameSync(w.mount, join(w.base, 'drawer'));
  let text = words(await w.page());
  assert.match(text, /is not connected\. Connect it before your next backup\./);
  assert.doesNotMatch(text, /Nothing was saved anywhere else/);
  await w.backupNow();
  assert.match(words(await w.page()), /Nothing was saved anywhere else/);
  writeCare(w.data, { lastResult: { at: new Date().toISOString(), by: 'hand', ok: false, code: 'space', need: 56e6, free: 7.8e6 } });
  renameSync(join(w.base, 'drawer'), w.mount);
  assert.match(words(await w.page()), /is free\. That includes spare room to be safe\./);
  assert.match(restoreWords({ ok: false, code: 'safety', need: 56e6, free: 7.8e6 }).text, /spare room to be safe/);
  assert.match(String(diskWords({ place: { disk: { name: MARKER } } }, 'disk-other').__html), /press Look for disks and choose it again/);
});

test('a kept folder that does not open: the data folder’s place is named', async (t) => {
  const w = await setup(t);
  const go = await actions['kept-show'].runDirect({ name: 'x' }, { care: { showKept: async () => 'failed' } });
  assert.match(go.redirect, /said=show-failed-kept/);
  const html = await w.page('said=show-failed-kept');
  assert.ok(words(html).includes(join(w.data, '.restore-kept')), words(html).slice(0, 600));
});

// Every pair of (what the last backup did, how the disk is now), on all four places that speak of backups.
test('a backup that did not work is told until one works, whatever the disk does now', async (t) => {
  const w = await setup(t);
  await w.backupNow();
  const good = readCare(w.data);
  const mark = join(w.onDisk, MARK);
  const own = readFileSync(mark, 'utf8');
  const disks = {
    connected: () => {},
    away: () => { w.state.out = true; },
    'another of its name': () => { writeFileSync(mark, JSON.stringify({ app: 'ownbuddy', disk: 'e'.repeat(16) })); },
    'read only': () => { w.state.writable = false; },
    'not answering': () => { w.state.hung = true; },
    'not chosen any more': () => { writeFileSync(join(w.stateDir, 'settings.json'), JSON.stringify({ backup: {} })); },
  };
  const chosen = readFileSync(join(w.stateDir, 'settings.json'), 'utf8');
  const at = new Date(Date.now() + 1000).toISOString();
  const failed = (code, by = 'hand') => ({ lastResult: { at, by, ok: false, code, need: 2, free: 1 }, ...(by === 'weekly' && { weeklyFailed: { at, code } }) });
  const results = {
    none: { lastResult: null, lastGood: null }, 'worked': {}, stopped: failed('stopped'),
    ...Object.fromEntries(['disk-away', 'disk-gone', 'disk-readonly', 'space', 'write', 'full', 'unfinished'].map((c) => [c, failed(c)])),
    'weekly disk-away': failed('disk-away', 'weekly'), 'weekly disk-gone': failed('disk-gone', 'weekly'), 'weekly write': failed('write', 'weekly'),
    'weekly failed, then one was stopped': { weeklyFailed: { at, code: 'write' }, lastResult: { at: new Date(Date.now() + 2000).toISOString(), by: 'hand', ok: false, code: 'stopped' } },
  };
  const TOLD = /did not (work|finish)|Not enough space\. No backup was made/;
  for (const [disk, set] of Object.entries(disks)) {
    for (const [result, patch] of Object.entries(results)) {
      const where = `${result} / ${disk}`;
      Object.assign(w.state, { out: false, writable: true, hung: false });
      writeFileSync(mark, own);
      writeFileSync(join(w.stateDir, 'settings.json'), chosen);
      writeCare(w.data, { ...good, weeklyFailed: null, started: null, ...patch });
      set();
      const care = createCare({ rootDir: join(w.base, 'app'), dataDir: w.data, disks: { ...w.disks, wait: disk === 'not answering' ? 40 : 10_000 }, getRuns: () => ({ list: () => [] }) }); // a slow computer is not a disk that hangs
      t.after(() => care.close());
      const ctx = { csrf: 'tok', query: new URLSearchParams(), jobs: { zone: 'UTC', now: () => Date.now() }, care };
      const page = words((await render(ctx)).body.__html);
      const settingsCard = words(backupsCard(ctx, await care.state()).__html);
      const home = String(homeBackupLine(ctx).__html ?? '');
      const check = await healthLines({ rootDir: w.base, dataDir: w.data, modules: {}, registry: [], jobs: { platform: 'darwin' }, care }).find((l) => l.key === 'backup').run();
      const bad = !['none', 'worked', 'stopped'].includes(result);
      for (const [surface, text] of [['page', page], ['card', settingsCard]]) (bad ? assert.match : assert.doesNotMatch)(text, TOLD, `${where}: ${surface}`);
      (bad ? assert.match : assert.doesNotMatch)(home, /backup did not work/, `${where}: home`);
      assert.equal(['failed', 'unfinished'].includes(check.code), bad, `${where}: check says ${check.code}`);
      if (disk === 'away') assert.equal(page.includes('Connect it before your next backup.'), !bad, `${where}: the words for before a try`);
      if (disk === 'connected') assert.doesNotMatch(page, /is not connected/, where);
    }
  }
});
