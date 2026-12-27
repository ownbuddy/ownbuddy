// The hold of a running server while a backup is put back: {DATA}/.restore/hold is made, requests under way are waited
// for, script writes and new runs stop, and work that is going on is looked for. The hold is let go again in every case,
// except when the restore run ended well: then the new copy of the server takes it away when it starts.
// createHold({ dataDir, rootDir?, getRuns, care?, signIn?, waitMs?, now?, alive? }) ->
//   on()            a hold stands, made here or by another server on this data
//   refusal(path)   [type, body] of the answer a post gets meanwhile
//   wrap(handler)   counts the requests under way
//   take({ inside?, done? }) -> { ok: true, release(), keep() } | { ok: false, why } with why: 'held', 'requests', 'task',
//                   'backup', 'update', 'signin', 'job', 'data' or 'failed'. inside: called from a request, which is not waited for.
//                   done(run): after the restore run ended well (journal, restart); if it throws, the hold is let go.
//   onSettled(run)  of every run
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BEAT_MS, readOwner } from '../../../scripts/care/owner.mjs';
import { NOISE } from '../../../scripts/care/journal.mjs';
import { holdWrites, isWriting } from './exec.mjs';
import { held, HELD } from './hold-state.mjs';
import { BUSY as SIGNING_IN } from './signin.mjs';
import { updating } from '../actions/update.mjs';

const ACTIVE = new Set(['queued', 'running']);
const JOB_RUNS_FOR = 2 * 60 * 60 * 1000; // an older mark does not count as running
const WAIT_MS = 10000;

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// A job that runs by itself leaves a mark (own-job.mjs in the career module). It looks for the hold again after making it, and
// the hold is made before the marks are read here, so one of the two always sees the other.
function jobRuns(dataDir, at, alive) {
  const dir = join(dataDir, 'ui-state', 'jobs');
  let names = [];
  try { names = readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.filter((n) => n.endsWith('.json')).some((n) => {
    try {
      const m = JSON.parse(readFileSync(join(dir, n), 'utf8'));
      return !m.end && at - Date.parse(m.start) < JOB_RUNS_FOR && Number.isInteger(m.pid) && m.pid > 0 && alive(m.pid);
    } catch { return false; }
  });
}

// An update started from a terminal leaves this mark while it runs (scripts/update/update.mjs).
function updateRuns(dataDir, alive) {
  try {
    const pid = Number(readFileSync(join(dataDir, 'ui-state', 'update.lock'), 'utf8'));
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch { return false; }
}

// A data folder that is not there is made only when it is the normal one inside Ownbuddy and simply missing: never
// through a link that leads nowhere, and never for an outside folder (its disk may be unplugged).
function folderThere(dataDir, rootDir) {
  if (existsSync(dataDir)) return true;
  try { lstatSync(dataDir); return false; } catch (e) { if (e.code !== 'ENOENT') return false; }
  if (!rootDir || resolve(dataDir) !== join(resolve(rootDir), 'data')) return false;
  mkdirSync(dataDir, { mode: 0o700 });
  return true;
}

export function createHold({ dataDir, rootDir, getRuns, care, signIn, waitMs = WAIT_MS, now = Date.now, alive = processAlive }) {
  const dir = join(dataDir, '.restore');
  let under = 0; // requests under way
  let waiting = null; // { most, done } while take() waits for them
  let current = null; // the hold this process made

  const wrap = (handler) => async (req, res) => {
    under += 1;
    try { return await handler(req, res); } finally {
      under -= 1;
      if (waiting && under <= waiting.most) waiting.done(true);
    }
  };

  // True when at most `most` requests are under way, false when that took too long (an upload, a page that hangs).
  const drained = (most) => new Promise((done) => {
    if (under <= most) { done(true); return; }
    const end = (ok) => { clearTimeout(timer); waiting = null; done(ok); };
    const timer = setTimeout(end, waitMs, false);
    waiting = { most, done: end };
  });

  function busyWhy() {
    if (isWriting() || (getRuns()?.list?.() ?? []).some((r) => ACTIVE.has(r.status))) return 'task';
    if (care?.busy()) return 'backup';
    if (updating.value || updateRuns(dataDir, alive)) return 'update';
    if (SIGNING_IN.includes(signIn?.get().phase)) return 'signin'; // it notes its result when it ends
    return jobRuns(dataDir, now(), alive) ? 'job' : '';
  }

  function drop(mine) {
    if (current !== mine || mine.kept) return;
    // A restore program that was just stopped may still be writing: its folder is removed once it is gone.
    const { child } = readOwner(dataDir);
    if (Number.isInteger(child) && child > 0 && alive(child)) { setTimeout(drop, 100, mine); return; }
    current = null;
    clearInterval(mine.beat);
    try {
      // old/ holds the person's files after a swap: only the start of the app may touch that
      const old = join(dir, 'old');
      if (!existsSync(old) || readdirSync(old).every((n) => NOISE.test(n))) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } finally {
      holdWrites(false);
      getRuns()?.resume?.();
    }
  }

  async function take({ inside = false, done } = {}) {
    const no = (why) => ({ ok: false, why });
    if (current) return no('held');
    try { if (!folderThere(dataDir, rootDir)) return no('data'); } catch { return no('failed'); }
    try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { return no(e.code === 'EEXIST' ? 'held' : 'failed'); }
    const mine = { done, kept: false };
    current = mine;
    const release = () => drop(mine);
    const keep = () => { mine.kept = true; };
    try {
      writeFileSync(join(dir, 'hold'), JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
      // Touched while this server lives, so another start can tell (scripts/care/owner.mjs).
      mine.beat = setInterval(() => { try { const t = new Date(); utimesSync(join(dir, 'hold'), t, t); } catch { /* the swap has it */ } }, BEAT_MS);
      mine.beat.unref?.();
      holdWrites('drain');
      let why = (await drained(inside ? 1 : 0)) ? '' : 'requests';
      if (!why) { holdWrites(true); why = busyWhy(); }
      if (why) { release(); return no(why); }
    } catch { release(); return no('failed'); }
    return { ok: true, release, keep };
  }

  // The restore run has ended. A failed, cancelled or killed one lets go; so does a done() that throws.
  function onSettled(run) {
    const mine = current;
    if (!mine || run?.kind !== 'restore' || ACTIVE.has(run.status)) return;
    if (run.status !== 'done' || !mine.done) { drop(mine); return; }
    new Promise((ok) => ok(mine.done(run))).then(() => { mine.kept = true; }, () => drop(mine)).catch(() => { /* the folder stays for the next start */ });
  }

  return {
    on: () => held(dataDir),
    refusal: (path) => (path === '/speak/record' // speak.js reads JSON
      ? ['application/json; charset=utf-8', JSON.stringify({ error: HELD })] : ['text/plain; charset=utf-8', HELD]),
    wrap, take, onSettled,
  };
}
