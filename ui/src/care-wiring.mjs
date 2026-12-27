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
//   busy()         a backup is being made, here or by another copy on this data     failed()  { at, code } of the weekly, else of the last one (byHand), or null
//   begin() / close()  first request and server stop     onSettled(run)  of every run
import { existsSync, realpathSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lookAtDisk } from '../../scripts/care/disks.mjs';
import { createSpots } from './care-spots.mjs';
import * as fsp from 'node:fs/promises';
import { careFile, copyIdOf, readCare, writeCare, recordBackup, dayOf } from '../../scripts/care/care-state.mjs';
import { claimed } from '../../scripts/care/claim.mjs';
import { cleanPlace } from '../../scripts/care/backup.mjs';
import { BACKUP_NAME, readSummary } from '../../scripts/care/manifest.mjs';
import { countKept, listKept, keptIdentity, removeKept as removeFolder } from '../../scripts/care/kept.mjs';
import { identityOf, removeBackup } from '../../scripts/care/remove.mjs';
import { damagedKey, findRow, onlyComplete, stillGood } from './care-last.mjs';
import { createRecheck } from './care-recheck.mjs';
import { readyRestore } from '../../scripts/care/restore.mjs';
import { KEPT, places, readJournal } from '../../scripts/care/journal.mjs';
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
  const { where, spots, spotOf, ready, placeState, all, cardPlaces, choose, forget } = createSpots({ rootDir, dataDir, stateDir, version, disks });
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

  async function restore(name, { incomplete = false, inside = true, side, expect } = {}) {
    const no = (code) => ({ ok: false, code });
    if (typeof name !== 'string' || !BACKUP_NAME.test(name)) return no('gone');
    const spot = await spotOf(name, side);
    const place = spot.path;
    if (!place) return no(spot.code ?? 'disk');
    if (expect !== undefined && (!expect || (await identityOf(place, name)) !== expect)) return no('moved');
    // A quick look first; the restore program checks everything.
    const { state, summary } = await readSummary(join(place, name), { version: version() });
    if (state === 'none') return no('gone');
    if (state !== 'ok' && state !== 'partial') return no(state);
    if (readCare(dataDir).damaged?.includes(damagedKey(name, !!spot.disk))) return no('damaged');
    if (state === 'partial' && !incomplete) return no('incomplete');
    const hold = await getHold().take({ inside, done: swapAndRestart });
    if (!hold.ok) return no(hold.why);
    try {
      const last = readCare(dataDir).lastRestore; // Undo: the safety copy of the last restore, on this computer, which was not itself one
      const undo = !spot.disk && last?.ok && !last.undo && last.safetyName === name && (!last.safetyId || summary?.id === last.safetyId);
      writeCare(dataDir, { restoring: { name, incomplete: incomplete === true, at: now().toISOString(), run: '', ...(undo && { undo }), ...(!where() && { place, side: spot.disk ? 'disk' : 'computer' }), ...(spot.disk && { disk: { id: spot.disk.id, name: spot.disk.name } }) } });
      const r = getRuns().start('restore', {});
      if (r?.ok) return { ok: true, run: r.run };
    } catch { /* told below */ }
    hold.release();
    return no('failed');
  }

  const stopRestore = (run = activeRestore()) => (run && getRuns().cancel(run.id).ok ? { ok: true } : { ok: false, code: 'none' });

  function restoreState({ tell = false } = {}) {
    const running = !!activeRestore() || held(dataDir);
    const stoppable = !!activeRestore(); // until the run ends nothing of today's files has changed
    const last = running ? null : readCare(dataDir).lastRestore ?? null;
    if (last && !last.told && tell) quiet(() => writeCare(dataDir, { lastRestore: { ...last, told: true } }));
    return { running, stoppable, last: last && { ...last, fresh: !last.told } };
  }

  function removeKept(name, { expect } = {}) {
    if (busy() || activeRestore() || held(dataDir)) return { ok: false, code: 'busy' };
    return removeFolder(dataDir, name, { expect });
  }

  async function handle(req, res, path, life) {
    if ((path !== '/restore' && path !== '/restore/state') || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    if (path === '/restore') life.page(200, restorePage(restoreState({ tell: req.method === 'GET' }), life.csrf));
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

  let tried = false, asked = 0, rest = 0; // one more try each time the disk is back; one that stays away is asked for after 1 minute, then less often, up to 15
  async function diskBack(care) {
    if (!['disk-away', 'disk-other', 'disk-gone'].includes(care.weeklyFailed?.code) || !weeklyWish().on) { rest = 0; return false; }
    if (now() - asked < rest) return false;
    asked = now().getTime();
    const { main } = await spots();
    if (!main.disk || !main.path) { tried = false; rest = Math.min(rest * 2 || 60_000, 15 * 60_000); return false; }
    rest = 0;
    return !tried;
  }
  const lastGoodDay = (care) => (care.placeSince && !(Date.parse(care.lastGood?.at) >= Date.parse(care.placeSince)) ? undefined : care.lastGood?.day); // none since the place was chosen: due
  async function tick() {
    const care = readCare(dataDir);
    const back = await diskBack(care);
    const due = back || weeklyDue({ now: now(), on: weeklyWish().on, lastGoodDay: lastGoodDay(care), lastTryDay: care.lastTry });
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

  function progressOf(run) {
    const events = run ? quiet(() => getRuns().events(run.id, 3), []) : [];
    for (const e of events.reverse()) {
      try { const p = JSON.parse(e.text).progress; if (p) return p; } catch { /* not a progress line */ }
    }
    return null;
  }

  async function show(name, side) {
    const row = findRow((await backups()).rows, name, side);
    const spot = await spotOf(name, row?.where ?? side);
    if (!spot.path) return spot.code ?? 'gone';
    if (!row) return 'gone';
    return (await open(join(spot.path, name), { platform })) ? 'ok' : 'failed';
  }

  const keptPlace = join(dataDir, KEPT);
  const showKept = async (name) => (listKept(dataDir).some((r) => r.name === name) ? ((await open(join(dataDir, KEPT, name), { platform })) ? 'ok' : 'failed') : 'gone');
  async function backups() {
    const care = readCare(dataDir);
    const { main, home } = await spots();
    const place = await placeState(care, main);
    const { rows } = await all(place, home, care, false, main);
    // Without an id of its own this copy cannot tell whose a backup is: then all count as the person's.
    return { place: place.path, rows: care.copyId ? rows : rows.map((r) => ({ ...r, mine: true })) };
  }

  // side: 'disk' or 'computer', the place pressed on; two places can hold one name.
  const identity = async (name, side) => identityOf((await spotOf(name, side)).path ?? '', name);
  const keptStamp = (name) => keptIdentity(dataDir, name);

  const { recheck, checkState } = createRecheck({ dataDir, blocked: () => busy() || !!activeRestore() || held(dataDir), backups, spotOf, forget, version, fs: disks.fs, stall: disks.stall });

  async function deleteBackup(name, { only = '', expect, side } = {}) {
    if (busy() || activeRestore() || held(dataDir)) return { ok: false, code: 'busy' };
    const { rows } = await backups();
    const row = findRow(rows, name, side);
    const spot = await spotOf(name, row?.where ?? side);
    if (!spot.path || !row) return { ok: false, code: spot.code ?? 'gone' };
    const bare = onlyComplete(rows, name, row.where);
    if (bare && only !== 'all' && only !== bare) return { ok: false, code: 'changed' }; // the page did not say so
    if (spot.disk && !spot.disk.writable) return { ok: false, code: 'disk-readonly' };
    let done = await removeBackup(spot.path, name, { copyId: copyIdOf(dataDir), version: version(), expect });
    if (!done.ok && spot.disk && !(await lookAtDisk(spot.path, spot.disk.id, { fs: disks.fs ?? fsp })).ok) done = { ok: false, code: 'disk-gone' };
    forget();
    const left = rows.filter((r) => r !== row && r.where === row.where);
    // Its twin in the other place is not the last backup: only the one that was noted is taken out of the notes.
    const at = readCare(dataDir).lastGood?.place;
    if ((done.ok || done.code === 'leftover') && (at === spot.key || (!row.where && !at?.startsWith('disk:')))) quiet(() => writeCare(dataDir, stillGood(readCare(dataDir), left, name, spot.key)));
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
    const { rows, other } = await all(place, home, care, running, main);
    let last = running ? null : care.lastResult ?? null;
    if (last?.ok) last = { ...last, missing: rows.find((r) => r.name === last.name && r.where !== 'computer')?.summary?.missing ?? rows.find((r) => r.name === last.name)?.summary?.missing ?? [] };
    const never = !care.lastGood && !rows.length;
    const wish = weeklyWish();
    let good = null;
    if (care.lastGood) { const { place: at, ...rest } = care.lastGood; good = { ...rest, ...(at.startsWith('disk:') && { onDisk: true }), here: at === main.key, broken: findRow(rows, rest.name, at.startsWith('disk:') ? 'disk' : 'computer')?.state === 'damaged' }; }
    // Started a moment ago and gone already: the page asks again until settle() can say it did not finish.
    const unsettled = !running && !!care.started && Math.abs(now() - Date.parse(care.started.at)) < GRACE;
    return {
      phase: running ? 'running' : 'idle', unsettled, unfinished: !running && ((!!care.started && !unsettled) || care.lastResult?.code === 'unfinished'), progress: progressOf(run), never,
      nothing: never && !running && !(await somethingToCopy(dataDir).catch(() => true)),
      last, good, weekly: { ...wish, next: weeklyNext({ now: now(), on: wish.on, lastGoodDay: lastGoodDay(care), lastTryDay: care.lastTry }) },
      failed: care.weeklyFailed ?? null, place, backups: rows, other,
      otherCopies: !!care.copyId, // without an id of its own this copy cannot tell whose a backup is
      notesBroken: existsSync(careFile(dataDir)) && !Object.keys(care).length,
    };
  }

  let begun = false, cleaning = Promise.resolve();
  // Not while a backup or a restore runs: it would end in another place than it started for.
  const choosePlace = async (value) => (busy() || activeRestore() || held(dataDir) ? { ok: false, code: 'busy' } : choose(value));
  return {
    places: cardPlaces, choosePlace, ready, start, setWeekly, state, busy, onSettled, tick, show, platform,
    restore, stopRestore, restoreState, removeKept, backups, deleteBackup, identity, keptStamp, recheck, checkState, showKept, keptPlace, countKept: (name) => countKept(dataDir, name), handle, kept: () => listKept(dataDir),
    failed: () => { const { weeklyFailed, lastResult: l } = readCare(dataDir); return weeklyFailed ?? (l && !l.ok && !['busy', 'empty', 'stopped'].includes(l.code) ? { ...l, byHand: true } : null); },
    begin(force = false) { // resolves when what an earlier run left has been cleared
      if (!begun) { begun = true; quiet(settle); cleaning = clean().catch(() => {}); }
      schedule.begin(force);
      return cleaning;
    },
    close: () => schedule.close(),
    scheduled: () => schedule.running,
  };
}
