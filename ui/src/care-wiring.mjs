// Backups, for the app: one object the pages and actions use, so they hold no logic.
//   start(by)      'hand' (default) or 'weekly' -> { ok: true, run } | { ok: false, code: 'busy'|'updating'|'restore'|'failed' }
//   setWeekly(on)  -> { ok: true } | { ok: false, code: 'settings' } (a settings file that cannot be read is left alone)
//   state()        everything the Settings card and the Backups page show (shape below)
//   restore(name, { incomplete, inside }) -> { ok: true, run } | { ok: false, code } : a code of hold.take(), or 'gone',
//                  'damaged', 'newer', 'incomplete', 'disk' or 'failed'. When the run ends well the app restarts.
//   stopRestore()  -> { ok: true } | { ok: false, code: 'none' }
//   restoreState({ tell }) { running, last: care.json lastRestore with `fresh` on the first telling }
//   backups()      { rows: as listBackups gives them } for a confirm page
//   deleteBackup(name, { only }) -> { ok: true } | { ok: false, code: 'busy'|'gone'|'mounted'|'failed'|'changed' }; only:
//                  the person was told it is the only complete one
//   kept()         today's files of earlier restores: [{ name, at, files, bytes }]
//   removeKept(name) -> { ok: true } | { ok: false, code: 'busy'|'gone'|'mounted'|'failed' }
//   handle(req, res, path, life)   the addresses /restore and /restore/state
//   busy()         a backup is being made, here or by another copy on this data     failed()  { at, code } of the weekly, or null
//   begin() / close()  first request and server stop     onSettled(run)  of every run
import { existsSync, realpathSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlace } from '../../scripts/care/place.mjs';
import { lookAtDisk } from '../../scripts/care/disks.mjs';
import { createSpots } from './care-spots.mjs';
import * as fsp from 'node:fs/promises';
import { careFile, copyIdOf, readCare, writeCare, recordBackup, dayOf } from '../../scripts/care/care-state.mjs';
import { claimed } from '../../scripts/care/claim.mjs';
import { cleanPlace } from '../../scripts/care/backup.mjs';
import { BACKUP_NAME, readSummary } from '../../scripts/care/manifest.mjs';
import { listKept, removeKept as removeFolder } from '../../scripts/care/kept.mjs';
import { removeBackup } from '../../scripts/care/remove.mjs';
import { onlyComplete, stillGood } from './care-last.mjs';
import { readyRestore } from '../../scripts/care/restore.mjs';
import { places, readJournal } from '../../scripts/care/journal.mjs';
import * as nodeFs from 'node:fs';
import { relaunchServer } from './run/update-exec.mjs';
import { restorePage } from './pages/restore.mjs';
import { somethingToCopy } from '../../scripts/care/walk.mjs';
import { BUSY } from '../tools/care-backup.mjs';
import { showFolder } from './run/jobs-exec.mjs';
import { readSettingsStrict, writeSettings } from './run/claude.mjs';
import { held } from './run/hold-state.mjs';
import { createWeeklySchedule, weeklyDue, weeklyNext } from './today/weekly.mjs';
import { updating } from './actions/update.mjs';

const ACTIVE = new Set(['queued', 'running']);
const GRACE = 60_000; // a backup just started may not have made its claim yet
// The Settings page with what its Backups card shows. A state that cannot be read leaves the card with its link only.
export const withCareState = (page) => async (ctx) => page({ ...ctx, careState: await Promise.resolve(ctx.care?.state()).catch(() => null) });
const quiet = (f, d) => { try { return f(); } catch { return d; } };

// The real restart, as a promise: it rejects when the new copy cannot start or ends at once.
const restart = ({ env }) => new Promise((ok, no) => relaunchServer({ env, leaving: ok, failed: () => no(new Error('no restart')) }));

export function createCare({ rootDir, dataDir, getRuns, getHold, relaunch = restart, now = () => new Date(), every, platform = process.platform, open = showFolder, disks = {} }) {
  const stateDir = join(dataDir, 'ui-state');
  const runsList = () => quiet(() => getRuns()?.list?.() ?? [], []);
  const activeRun = () => runsList().find((r) => r.kind === 'backup' && ACTIVE.has(r.status));
  const busy = () => !!activeRun() || claimed(dataDir);
  const version = () => quiet(() => readFileSync(join(rootDir, 'version.txt'), 'utf8').trim(), '');
  const { where, spots, spotOf, listAt, withHome, cardPlaces, choose } = createSpots({ stateDir, version, disks });
  const weeklyWish = () => {
    try { return { on: readSettingsStrict(stateDir).backup?.weekly === true, broken: false }; } catch { return { on: false, broken: true }; }
  };

  // A backup that was started and is neither here nor anywhere else did not finish (stop, restart, crash).
  function settle() {
    const { started } = readCare(dataDir);
    if (!started || busy() || Math.abs(now() - Date.parse(started.at)) < GRACE) return;
    quiet(() => recordBackup(dataDir, { by: started.by, result: { ok: false, code: 'unfinished' }, now: now() }));
  }

  const activeRestore = () => runsList().find((r) => r.kind === 'restore' && ACTIVE.has(r.status));
  const note = (code, run) => quiet(() => writeCare(dataDir, { restoring: null, lastRestore: { at: now().toISOString(), ok: false, code, run } }));

  // The run ended well: ask for the swap and restart. A failure here lets the hold go, and nothing has changed.
  async function swapAndRestart(run) {
    const id = quiet(() => readJournal(nodeFs, places(realpathSync(dataDir)))?.id, '') ?? '';
    const ready = readyRestore(dataDir);
    if (!ready.ok) { note('failed', run.id); throw new Error('not ready'); }
    try { await relaunch({ env: { OWNBUDDY_RESTORE: id } }); } catch (err) { note('restart', run.id); throw err; }
  }

  async function restore(name, { incomplete = false, inside = true } = {}) {
    const no = (code) => ({ ok: false, code });
    if (typeof name !== 'string' || !BACKUP_NAME.test(name)) return no('gone');
    const spot = await spotOf(name);
    const place = spot.path;
    if (!place) return no(spot.code ?? 'disk');
    // A quick look first; the restore program checks everything.
    const { state } = await readSummary(join(place, name), { version: version() });
    if (state === 'none') return no('gone');
    if (state === 'damaged' || state === 'newer') return no(state);
    if (readCare(dataDir).damaged?.includes(name)) return no('damaged');
    if (state === 'partial' && !incomplete) return no('incomplete');
    const hold = await getHold().take({ inside, done: swapAndRestart });
    if (!hold.ok) return no(hold.why);
    try {
      writeCare(dataDir, { restoring: { name, incomplete: incomplete === true, at: now().toISOString(), run: '', ...(!where() && { place }), ...(spot.disk && { disk: { id: spot.disk.id, name: spot.disk.name } }) } });
      const r = getRuns().start('restore', {});
      if (r?.ok) return { ok: true, run: r.run };
    } catch { /* told below */ }
    hold.release();
    return no('failed');
  }

  function stopRestore() {
    const run = activeRestore();
    return run && getRuns().cancel(run.id).ok ? { ok: true } : { ok: false, code: 'none' };
  }

  function restoreState({ tell = false } = {}) {
    const running = !!activeRestore() || held(dataDir);
    const last = running ? null : readCare(dataDir).lastRestore ?? null;
    if (last && !last.told && tell) quiet(() => writeCare(dataDir, { lastRestore: { ...last, told: true } }));
    return { running, last: last && { ...last, fresh: !last.told } };
  }

  function removeKept(name) {
    if (busy() || activeRestore() || held(dataDir)) return { ok: false, code: 'busy' };
    return removeFolder(dataDir, name);
  }

  async function handle(req, res, path, life) {
    if (path !== '/restore' && path !== '/restore/state') return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    if (path === '/restore') life.page(200, restorePage(restoreState({ tell: req.method === 'GET' })));
    else life.send(200, 'application/json; charset=utf-8', JSON.stringify({ phase: restoreState().running ? 'running' : 'idle' }), { 'Cache-Control': 'no-store' });
    return true;
  }

  function onSettled(run) {
    if (run?.kind === 'restore') {
      // A run that failed in its own way saved its code already; one that was stopped or lost did not.
      if (run.status !== 'done' && !ACTIVE.has(run.status) && readCare(dataDir).lastRestore?.run !== run.id) note(run.status === 'cancelled' ? 'stopped' : 'failed', run.id);
      return;
    }
    if (run?.kind !== 'backup') return;
    const { started } = readCare(dataDir);
    if (started?.run !== run.id) return; // the program saved how it ended
    if (run.exitCode === BUSY) { // another one has it: nothing failed, and a weekly one may still be made today
      quiet(() => writeCare(dataDir, { started: null, ...(started.by === 'weekly' && { lastTry: null }) }));
      return;
    }
    const code = run.status === 'cancelled' ? 'stopped' : run.status === 'failed' ? 'failed' : 'unfinished';
    quiet(() => recordBackup(dataDir, { by: started.by, result: { ok: false, code }, now: now() }));
  }

  function start(by = 'hand') {
    if (updating.value) return { ok: false, code: 'updating' };
    if (held(dataDir)) return { ok: false, code: 'restore' };
    if (busy()) return { ok: false, code: 'busy' };
    const r = getRuns()?.start?.('backup', { by: by === 'weekly' ? 'weekly' : 'hand' });
    return r?.ok ? { ok: true, run: r.run } : { ok: false, code: 'failed' };
  }

  function setWeekly(on) {
    try {
      const { backup } = readSettingsStrict(stateDir);
      writeSettings(stateDir, { backup: { ...(backup && typeof backup === 'object' ? backup : {}), weekly: on === true } });
    } catch { return { ok: false, code: 'settings' }; }
    if (on !== true) quiet(() => writeCare(dataDir, { weeklyFailed: null }));
    return { ok: true };
  }

  let tried = false; // one more try each time the disk is back
  async function diskBack(care) {
    if (!['disk-away', 'disk-other', 'disk-gone'].includes(care.weeklyFailed?.code) || !weeklyWish().on) return false;
    const { main } = await spots();
    if (!main.disk || !main.path) { tried = false; return false; }
    return !tried;
  }
  async function tick() {
    const care = readCare(dataDir);
    const back = await diskBack(care);
    const due = back || weeklyDue({ now: now(), on: weeklyWish().on, lastGoodDay: care.lastGood?.day, lastTryDay: care.lastTry });
    if (!due || updating.value || held(dataDir) || claimed(dataDir) || runsList().some((r) => ACTIVE.has(r.status))) return; // waits for the next minute
    if (!(await somethingToCopy(dataDir).catch(() => true))) { writeCare(dataDir, { lastTry: dayOf(now()) }); return; } // if it cannot tell, the run says why
    if (runsList().some((r) => ACTIVE.has(r.status))) return;
    writeCare(dataDir, { lastTry: dayOf(now()) });
    if (start('weekly').ok && back) tried = true;
  }
  const schedule = createWeeklySchedule({ tick, every });

  // Removes half copies an earlier run of this copy left. Without a copy id there never was a backup.
  async function clean() {
    const { main, home } = await spots(); // the chosen disk too, when it is connected
    const { copyId } = readCare(dataDir);
    for (const place of [main.path, home]) if (place && copyId) await cleanPlace(place, { copyId });
  }

  async function placeState(care, spot) {
    const { path } = spot;
    const named = spot.disk ? { disk: { name: spot.disk.name, connected: !!path } } : {};
    if (!path) return { path: null, exists: false, gone: false, problem: spot.code ?? 'disk', ...named };
    const r = await checkPlace({ place: path, dataDir: quiet(() => realpathSync(dataDir), dataDir), rootDir });
    if (r.ok && r.exists && quiet(() => !readdirSync(path), true)) return { path, exists: true, gone: false, problem: spot.disk ? 'disk-refused' : 'unreadable', ...named };
    const problem = r.ok ? (spot.disk && !spot.disk.writable ? 'disk-readonly' : null) : r.code;
    return { path, exists: !!r.exists, gone: r.ok && !r.exists && care.lastGood?.place === spot.key, problem, ...named };
  }

  function progressOf(run) {
    const events = run ? quiet(() => getRuns().events(run.id, 3), []) : [];
    for (const e of events.reverse()) {
      try { const p = JSON.parse(e.text).progress; if (p) return p; } catch { /* not a progress line */ }
    }
    return null;
  }

  // While a backup runs the page asks again every few seconds: the folders are read once for that time, not each time.
  let kept = null;
  const all = async (place, home, care, running) => {
    const list = await listed(place, care, running);
    return home ? withHome({ ...list, at: place.path }, home, care) : list;
  };
  async function listed(place, care, running) {
    if (place.problem && place.problem !== 'disk-readonly') return { rows: [], other: 0 }; // a read-only disk can still give files back
    if (running && kept?.path === place.path) return kept.list;
    const list = await listAt(place.path, care);
    kept = running ? { path: place.path, list } : null;
    return list;
  }

  async function show(name) {
    const care = readCare(dataDir);
    const spot = await spotOf(name);
    const { rows } = await listed(await placeState(care, spot), care, false);
    if (!rows.some((r) => r.name === name)) return 'gone';
    return (await open(join(spot.path, name), { platform })) ? 'ok' : 'failed';
  }

  async function backups() {
    const care = readCare(dataDir);
    const { main, home } = await spots();
    const place = await placeState(care, main);
    return { place: place.path, rows: (await all(place, home, care, false)).rows };
  }

  async function deleteBackup(name, { only = false } = {}) {
    if (busy() || activeRestore() || held(dataDir)) return { ok: false, code: 'busy' };
    const { rows } = await backups();
    const row = rows.find((r) => r.name === name);
    const spot = await spotOf(name);
    if (!row) return { ok: false, code: spot.code ?? 'gone' };
    if (onlyComplete(rows, name) && !only) return { ok: false, code: 'changed' }; // the page did not say so
    if (spot.disk && !spot.disk.writable) return { ok: false, code: 'disk-readonly' };
    let done = await removeBackup(spot.path, name, { copyId: copyIdOf(dataDir), version: version() });
    if (!done.ok && spot.disk && !(await lookAtDisk(spot.path, spot.disk.id, { fs: disks.fs ?? fsp })).ok) done = { ok: false, code: 'disk-gone' };
    const left = rows.filter((r) => r !== row && r.where === row.where);
    if (done.ok) quiet(() => writeCare(dataDir, stillGood(readCare(dataDir), left, name, spot.key)));
    return done;
  }

  // settle: false for a view that must change nothing (Check everything works).
  // { phase: 'idle'|'running', unsettled, unfinished, progress: { files, totalFiles, bytes, totalBytes }|null, never, nothing,
  //   last: { at, by, ok, code?, name?, complete?, files?, bytes?, missingCount?, missing?, links?, git?, need?, free? }|null,
  //   good: { at, day, name, complete, files, bytes, by, here }|null, weekly: { on, next: 'YYYY-MM-DD'|null, broken },
  //   failed: { at, code }|null, place: { path, exists, gone, problem, disk? }, backups: rows of listBackups, other }
  // With a chosen disk: place.disk { name, connected }, place.problem may be a disk code, and each row has
  // where: 'disk'|'computer'.
  async function state({ settle: write = true } = {}) {
    if (write) settle();
    const care = readCare(dataDir);
    const run = activeRun();
    const running = !!run || claimed(dataDir);
    const { main, home } = await spots();
    const place = await placeState(care, main);
    const { rows, other } = await all(place, home, care, running);
    let last = running ? null : care.lastResult ?? null;
    if (last?.ok) last = { ...last, missing: rows.find((r) => r.name === last.name)?.summary?.missing ?? [] };
    const never = !care.lastGood && !rows.length;
    const wish = weeklyWish();
    let good = null;
    if (care.lastGood) { const { place: at, ...rest } = care.lastGood; good = { ...rest, ...(at.startsWith('disk:') && { onDisk: true }), here: at === main.key, broken: rows.some((r) => r.name === rest.name && r.state === 'damaged') }; }
    // Started a moment ago and gone already: the page asks again until settle() can say it did not finish.
    const unsettled = !running && !!care.started && Math.abs(now() - Date.parse(care.started.at)) < GRACE;
    return {
      phase: running ? 'running' : 'idle', unsettled, unfinished: !running && ((!!care.started && !unsettled) || care.lastResult?.code === 'unfinished'), progress: progressOf(run), never,
      nothing: never && !running && !(await somethingToCopy(dataDir).catch(() => true)),
      last, good, weekly: { ...wish, next: weeklyNext({ now: now(), on: wish.on, lastGoodDay: care.lastGood?.day, lastTryDay: care.lastTry }) },
      failed: care.weeklyFailed ?? null, place, backups: rows, other,
      otherCopies: !!care.copyId, // without an id of its own this copy cannot tell whose a backup is
      notesBroken: existsSync(careFile(dataDir)) && !Object.keys(care).length,
    };
  }

  let begun = false;
  // Not while a backup or a restore runs: it would end in another place than it started for.
  const choosePlace = async (value) => (busy() || activeRestore() || held(dataDir) ? { ok: false, code: 'busy' } : choose(value));
  return {
    places: cardPlaces, choosePlace, start, setWeekly, state, busy, onSettled, tick, show, platform,
    restore, stopRestore, restoreState, removeKept, backups, deleteBackup, handle, kept: () => listKept(dataDir),
    failed: () => readCare(dataDir).weeklyFailed ?? null,
    begin(force = false) {
      if (!begun) { begun = true; quiet(settle); clean().catch(() => {}); }
      schedule.begin(force);
    },
    close: () => schedule.close(),
    scheduled: () => schedule.running,
  };
}
