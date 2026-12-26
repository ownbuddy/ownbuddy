// Backups, for the app: one object the pages and actions use, so they hold no logic.
//   start(by)      'hand' (default) or 'weekly' -> { ok: true, run } | { ok: false, code: 'busy'|'updating'|'restore'|'failed' }
//   setWeekly(on)  -> { ok: true } | { ok: false, code: 'settings' } (a settings file that cannot be read is left alone)
//   state({ tell }) everything the Settings card and the Backups page show (shape below). tell: this view says
//                  "did not finish", which is said once.
//   busy()         a backup is being made, here or by another copy on this data     failed()  { at, code } of the weekly, or null
//   begin() / close()  first request and server stop     onSettled(run)  of every run
import { realpathSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlace, placeOf } from '../../scripts/care/place.mjs';
import { readCare, writeCare, recordBackup, dayOf } from '../../scripts/care/care-state.mjs';
import { claimed } from '../../scripts/care/claim.mjs';
import { cleanPlace } from '../../scripts/care/backup.mjs';
import { listBackups } from '../../scripts/care/manifest.mjs';
import { somethingToCopy } from '../../scripts/care/walk.mjs';
import { BUSY } from '../tools/care-backup.mjs';
import { readSettings, readSettingsStrict, writeSettings } from './run/claude.mjs';
import { held } from './run/run-kinds/care.mjs';
import { createWeeklySchedule, weeklyDue, weeklyNext } from './today/weekly.mjs';
import { updating } from './actions/update.mjs';

const ACTIVE = new Set(['queued', 'running']);
const quiet = (f, d) => { try { return f(); } catch { return d; } };

export function createCare({ rootDir, dataDir, getRuns, now = () => new Date(), every }) {
  const stateDir = join(dataDir, 'ui-state');
  const runsList = () => quiet(() => getRuns()?.list?.() ?? [], []);
  const activeRun = () => runsList().find((r) => r.kind === 'backup' && ACTIVE.has(r.status));
  const busy = () => !!activeRun() || claimed(dataDir);
  const version = () => quiet(() => readFileSync(join(rootDir, 'version.txt'), 'utf8').trim(), '');
  const where = () => quiet(() => placeOf({ settings: readSettings(stateDir) }), null);
  const weeklyWish = () => {
    try { return { on: readSettingsStrict(stateDir).backup?.weekly === true, broken: false }; } catch { return { on: false, broken: true }; }
  };

  // A backup that was started and is neither here nor anywhere else did not finish (stop, restart, crash).
  function settle() {
    const { started } = readCare(dataDir);
    if (!started || busy()) return;
    quiet(() => recordBackup(dataDir, { by: started.by, result: { ok: false, code: 'unfinished' }, now: now() }));
  }

  function onSettled(run) {
    if (run?.kind !== 'backup' || run.exitCode === BUSY) return;
    const { started } = readCare(dataDir);
    if (started?.run !== run.id) return; // the program saved how it ended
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

  async function tick() {
    const care = readCare(dataDir);
    const due = weeklyDue({ now: now(), on: weeklyWish().on, lastGoodDay: care.lastGood?.day, lastTryDay: care.lastTry });
    if (!due || updating.value || held(dataDir) || claimed(dataDir) || runsList().some((r) => ACTIVE.has(r.status))) return; // waits for the next minute
    if (!(await somethingToCopy(dataDir).catch(() => true))) { writeCare(dataDir, { lastTry: dayOf(now()) }); return; } // if it cannot tell, the run says why
    if (runsList().some((r) => ACTIVE.has(r.status))) return;
    writeCare(dataDir, { lastTry: dayOf(now()) });
    start('weekly');
  }
  const schedule = createWeeklySchedule({ tick, every });

  // Removes half copies an earlier run of this copy left. Without a copy id there never was a backup.
  async function clean() {
    const place = where();
    const { copyId } = readCare(dataDir);
    if (place && copyId) await cleanPlace(place, { copyId });
  }

  async function placeState(care) {
    const path = where();
    if (!path) return { path: null, exists: false, gone: false, problem: 'disk' };
    const r = await checkPlace({ place: path, dataDir: quiet(() => realpathSync(dataDir), dataDir), rootDir });
    return { path, exists: !!r.exists, gone: r.ok && !r.exists && care.lastGood?.place === path, problem: r.ok ? null : r.code };
  }

  function progressOf(run) {
    const events = run ? quiet(() => getRuns().events(run.id, 3), []) : [];
    for (const e of events.reverse()) {
      try { const p = JSON.parse(e.text).progress; if (p) return p; } catch { /* not a progress line */ }
    }
    return null;
  }

  // { phase: 'idle'|'running', progress: { files, totalFiles, bytes, totalBytes }|null, never, nothing,
  //   last: { at, by, ok, code?, name?, complete?, files?, bytes?, missingCount?, missing?, links?, git?, need?, free? }|null,
  //   good: { at, day, name, complete, files, bytes, by, here }|null, weekly: { on, next: 'YYYY-MM-DD'|null, broken },
  //   failed: { at, code }|null, place: { path, exists, gone, problem }, backups: rows of listBackups, other }
  async function state({ tell = false } = {}) {
    settle();
    const care = readCare(dataDir);
    const run = activeRun();
    const running = !!run || claimed(dataDir);
    const place = await placeState(care);
    const { rows, other } = place.problem ? { rows: [], other: 0 } : await listBackups(place.path, { copyId: care.copyId, version: version(), damaged: Array.isArray(care.damaged) ? care.damaged : [] });
    let last = running ? null : care.lastResult ?? null;
    if (last?.code === 'unfinished') {
      if (last.told) last = null;
      else if (tell) quiet(() => writeCare(dataDir, { lastResult: { ...last, told: true } }));
    }
    if (last?.ok) last = { ...last, missing: rows.find((r) => r.name === last.name)?.summary?.missing ?? [] };
    const never = !care.lastGood && !rows.length;
    const wish = weeklyWish();
    let good = null;
    if (care.lastGood) { const { place: at, ...rest } = care.lastGood; good = { ...rest, here: at === place.path }; }
    return {
      phase: running ? 'running' : 'idle', progress: progressOf(run), never,
      nothing: never && !running && !(await somethingToCopy(dataDir).catch(() => true)),
      last, good, weekly: { ...wish, next: weeklyNext({ now: now(), on: wish.on, lastGoodDay: care.lastGood?.day, lastTryDay: care.lastTry }) },
      failed: care.weeklyFailed ?? null, place, backups: rows, other,
    };
  }

  let begun = false;
  return {
    start, setWeekly, state, busy, onSettled, tick,
    failed: () => readCare(dataDir).weeklyFailed ?? null,
    begin(force = false) {
      if (!begun) { begun = true; quiet(settle); clean().catch(() => {}); }
      schedule.begin(force);
    },
    close: () => schedule.close(),
    scheduled: () => schedule.running,
  };
}
