// Backups on a chosen outside disk, through the app: the run kinds, both programs, the list and delete. The "disk" is a
// temp folder that answers as another disk; no test reads this computer's disks. HOME is a temp folder too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { createCare } from '../src/care-wiring.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { careBackup } from '../tools/care-backup.mjs';
import { careRestore } from '../tools/care-restore.mjs';
import { chooseDisk, MARK } from '../../scripts/care/disks.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { world, fakeFs } from '../../scripts/care/helpers.mjs';
import { render, homeBackupLine } from '../src/pages/settings-backups.mjs';
import { actions } from '../src/actions/care.mjs';
import { healthLines } from '../src/data/health-lines.mjs';
import { alertText } from '../src/tasks/alerts.mjs';
import { diskKey } from '../src/care-spots.mjs';
import { sens } from '../src/html.mjs';
import { diskWords } from '../src/pages/settings-backups-place.mjs';

const MARKER = 'MARKER-disk';
async function setup(t, { choose = true } = {}) {
  const w = world(t);
  const home = join(w.base, 'home');
  const volumes = join(w.base, 'Volumes');
  const mount = join(volumes, MARKER);
  for (const dir of [home, mount]) mkdirSync(dir, { recursive: true });
  const env = { HOME: process.env.HOME, OWNBUDDY_BACKUP_DIR: process.env.OWNBUDDY_BACKUP_DIR };
  process.env.HOME = home;
  delete process.env.OWNBUDDY_BACKUP_DIR;
  t.after(() => { for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  const state = { out: false, writable: true, fs: 'apfs', locked: false };
  const disks = {
    platform: 'darwin', volumes,
    exec: async () => `<plist><dict><key>MountPoint</key><string>${mount}</string><key>VolumeName</key><string>${MARKER}</string><key>Internal</key><false/><key>FilesystemType</key><string>${state.fs}</string>${state.locked ? '<key>FileVault</key><true/>' : ''}${state.writable ? '' : '<key>WritableVolume</key><false/>'}</dict></plist>`,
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

const words = (html) => html.replace(/<input type="hidden"[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const hidden = sens(MARKER).__html;
const card = (html) => html.match(/<section class="card" id="where">.*?<\/section>/s)?.[0] ?? '';

test('the card: a disk is offered with the warning before the press, chosen, and the computer can be chosen again', async (t) => {
  const w = await setup(t, { choose: false });
  rmSync(w.onDisk, { recursive: true });
  w.state.fs = 'apfs'; // not known to be locked, so the sentence is said
  let html = await w.page();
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
  assert.match(words(html), /MARKER-disk is not connected\. Connect it, then press Back up now\. Nothing was saved anywhere else\./);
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
  w.care.begin();
  for (let i = 0; i < 200 && existsSync(half); i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal(existsSync(half), false);
});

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
  assert.equal(await w.care.recheck(w.name, 'disk'), 'ok');
  assert.deepEqual(readCare(w.data).damaged, [w.name]);
  assert.equal(await w.care.recheck(w.name, 'computer'), 'damaged');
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
  assert.match((await plan()).warning, /made by another copy of Ownbuddy or on another computer, so it may not be yours/);
});

test('the sentence about anyone who has the disk is left out only for one known to be locked', async (t) => {
  const w = await setup(t);
  assert.match(words(card(await w.page())), /Anyone who has the disk can open the files/);
  w.state.locked = true;
  assert.doesNotMatch(words(card(await w.page())), /Anyone who has the disk/);
});
