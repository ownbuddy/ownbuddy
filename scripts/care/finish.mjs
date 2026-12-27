// The end of a restore, run at every start before the app is made: swaps the prepared data in, or goes back. It can be
// stopped after any single step and run again, and then ends with exactly today's data or exactly the backup's.
// Plain synchronous calls: nothing else may happen meanwhile.
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { dayOf, readCare, writeCare } from './care-state.mjs';
import { STATE_KEEP_DIRS, STATE_KEEP_FILES } from './kinds.mjs';
import { KEPT, sweepNoise, places, there, phaseOf, setPhase, syncDir, removeTree, digestOf, readJournal } from './journal.mjs';

const emptyDir = (fs, dir) => { try { return fs.readdirSync(dir).length === 0; } catch (err) { if (err?.code === 'ENOENT') return true; throw err; } };

// Where today's files are moved to must be a real folder: a link there would take them outside. A link is removed (the
// link only), anything else in the way is renamed.
function realFolder(fs, dir) {
  const st = there(fs, dir);
  if (!st || st.isDirectory()) return;
  if (st.isSymbolicLink()) return fs.unlinkSync(dir);
  let to = `${dir} other`;
  for (let n = 2; there(fs, to); n++) to = `${dir} other ${n}`;
  fs.renameSync(dir, to);
}

// Moves `dir` out of the way under .restore-kept/, never onto anything that is there.
function keep(fs, p, dir, name) {
  if (!there(fs, dir)) return;
  sweepNoise(fs, dir);
  if (emptyDir(fs, dir)) return fs.rmdirSync(dir);
  realFolder(fs, p.kept);
  fs.mkdirSync(p.kept, { recursive: true, mode: 0o700 });
  let to = join(p.kept, name);
  for (let n = 2; there(fs, to); n++) to = join(p.kept, `${name} ${n}`);
  fs.renameSync(dir, to);
  syncDir(fs, p.kept);
  syncDir(fs, p.data);
  syncDir(fs, p.root);
}

// The work parts go; .restore-kept stays. The hold and then the phase go last, so a stopped clearing is taken up again.
// .restore goes whole, unless old/ is in it: a folder left behind would refuse the next restore.
function clear(fs, p, phase) {
  for (const part of [p.new, p.journal, `${p.journal}.tmp`, p.hold, p.at(phase)]) removeTree(fs, part);
  if (!there(fs, p.old)) removeTree(fs, p.root);
}

// Gives up: today's data stays. The phase says so first, so a half removed new/ can never be swapped in.
export function goBack(fs, p, phase = phaseOf(fs, p)) {
  if (phase !== 'back') setPhase(fs, p, phase, 'back');
  keep(fs, p, p.old, 'set aside'); // only what a start in the middle of a swap had made
  clear(fs, p, 'back');
}

// A name that is in the way at the live place (made while a swap was cut off) is set aside, not lost.
function setAside(fs, p, live) {
  realFolder(fs, p.old);
  fs.mkdirSync(p.old, { recursive: true, mode: 0o700 });
  let n = 1;
  while (there(fs, join(p.old, `.stray-${n}`))) n++;
  fs.renameSync(live, join(p.old, `.stray-${n}`));
}

const sync = (fs, p) => { for (const dir of [p.data, p.old, p.new]) if (there(fs, dir)) syncDir(fs, dir); };

// Every step is decided by what is there, so it can be repeated from any point.
function swap(fs, p, j) {
  if (!there(fs, p.new)?.isDirectory()) throw new Error('no new folder'); // never through a link
  realFolder(fs, p.old);
  fs.mkdirSync(p.old, { recursive: true, mode: 0o700 });
  syncDir(fs, p.root);
  for (const name of new Set([...j.old, ...j.new])) {
    const live = join(p.data, name);
    const old = join(p.old, name);
    const fresh = join(p.new, name);
    if (j.old.includes(name) && !there(fs, old) && there(fs, live)) { fs.renameSync(live, old); sync(fs, p); }
    if (j.new.includes(name) && there(fs, fresh)) {
      if (there(fs, live)) setAside(fs, p, live);
      fs.renameSync(fresh, live);
      sync(fs, p);
    }
  }
}

function unswap(fs, p, j) {
  realFolder(fs, p.new);
  realFolder(fs, p.old);
  fs.mkdirSync(p.new, { recursive: true, mode: 0o700 });
  for (const name of [...new Set([...j.old, ...j.new])].reverse()) {
    const live = join(p.data, name);
    const old = join(p.old, name);
    const fresh = join(p.new, name);
    if (j.new.includes(name) && !there(fs, fresh) && there(fs, live) && (!j.old.includes(name) || there(fs, old))) { fs.renameSync(live, fresh); sync(fs, p); }
    if (there(fs, old)) {
      if (there(fs, live)) setAside(fs, p, live);
      fs.renameSync(old, live);
      sync(fs, p);
    }
  }
}

// What stays today's and may have been written after it was copied into new/: taken again from the old data.
// Not being able to (a full disk) must not keep the app shut.
function latest(fs, p) {
  const real = (dir) => !!there(fs, dir)?.isDirectory();
  // Never through a link: behind one, the old and the new place are the same folder.
  if (real(join(p.old, 'ui-state')) && real(join(p.data, 'ui-state'))) {
    for (const name of STATE_KEEP_DIRS) {
      const from = join(p.old, 'ui-state', name);
      const to = join(p.data, 'ui-state', name);
      try {
        if (!there(fs, from)) continue;
        removeTree(fs, to);
        fs.renameSync(from, to);
      } catch { /* what was copied before the restart stays */ }
    }
  }
  for (const name of STATE_KEEP_FILES) {
    const from = join(p.old, 'ui-state', name);
    const to = join(p.data, 'ui-state', name);
    try {
      if (!there(fs, from)?.isFile()) continue;
      fs.copyFileSync(from, `${to}.restore.tmp`);
      fs.renameSync(`${to}.restore.tmp`, to);
    } catch { /* the copy made before the restart stays */ }
  }
}

// The new data is in place: note it, keep the old, and open the way again.
const told = (j) => ({ skipped: j.skipped, addons: j.addons, lists: j.lists, leftOut: j.leftOut, paused: j.paused, missing: j.missing });
function done(fs, p, j, now) {
  const kept = `${j.stamp} ${j.id.slice(0, 6)}`;
  latest(fs, p);
  try { // nothing may start by itself on the restored data today, the weekly backup included
    const before = readCare(p.data, { fs });
    // Cut after this note was written, the next start comes here again: what it said then is still so.
    const again = before.lastRestore?.id === j.id ? before.lastRestore : null;
    const said = before.restoring?.safetyName ? before.restoring : again ?? {};
    const kin = Object.fromEntries(['safetyName', 'safetyId', 'side'].filter((k) => said[k]).map((k) => [k, said[k]]));
    const undo = before.restoring?.undo ?? again?.undo;
    writeCare(p.data, { started: null, restoring: null, restoredOn: dayOf(now), lastTry: dayOf(now), lastRestore: { at: now.toISOString(), ok: true, run: j.run, id: j.id, name: j.name, kept: `${KEPT}/${kept}`, stayed: j.stayed, ...told(j), ...kin, ...(undo && { undo }), ...(j.named && { named: j.named }) } }, { fs });
  } catch { /* said in the result all the same */ }
  keep(fs, p, p.old, kept);
  clear(fs, p, 'done');
  return { state: 'restored', run: j.run, id: j.id, name: j.name, kept: `${KEPT}/${kept}`, stayed: j.stayed, ...told(j) };
}

// Call once the port is ours and before the app is made. Never throws. Returns
//   { state: 'none' }                  no restore was under way
//   { state: 'restored', run, id, name, kept, stayed, skipped, addons }   the backup's data is in place; today's is in `kept`
//   { state: 'back', code }            today's data, unchanged: 'unfinished', 'changed' or 'failed'
//   { state: 'blocked' }               neither could be finished: the app must not open. The next start tries again
// The same result is written to care.json as lastRestore: { at, ok, run, ... }.
export function finishRestore(dataDir, { fs = nodeFs, now = () => new Date() } = {}) {
  let data;
  let p;
  try { // until it is known that a restore was under way, nothing here keeps the app shut
    data = fs.realpathSync(dataDir);
    p = places(data);
    const root = there(fs, p.root);
    if (!root) return { state: 'none' };
    if (!root.isDirectory()) { fs.unlinkSync(p.root); return { state: 'none' }; } // a link or a file: it only shuts the app
  } catch { return { state: 'none' }; }
  try {
    let phase = phaseOf(fs, p);
    const back = (code) => {
      if (phase !== 'back') {
        try { writeCare(data, { lastRestore: { at: now().toISOString(), ok: false, code, run: readJournal(fs, p)?.run ?? '' } }, { fs }); } catch { /* the result still says it */ }
      }
      goBack(fs, p, phase);
      return { state: 'back', code };
    };
    sweepNoise(fs, p.root);
    sweepNoise(fs, p.old);
    // old/ holds today's files only once a swap has begun. Found with a phase that says it has not, or with none, the data
    // is mixed: it is put back from the journal, and without one the app stays shut.
    if (![ 'swapping', 'undoing', 'done', 'back' ].includes(phase) && there(fs, p.old)?.isDirectory() && !emptyDir(fs, p.old)) {
      if (!readJournal(fs, p)) return { state: 'blocked' };
      setPhase(fs, p, phase, 'undoing');
      phase = 'undoing';
    }
    if (phase === null) {
      if (there(fs, p.hold) || there(fs, p.new) || there(fs, p.journal)) return back('unfinished');
      removeTree(fs, p.root); // old/ is empty or not there: a rest of an earlier one
      return { state: 'none' };
    }
    if (phase === 'back' || phase === 'preparing' || phase === 'staged') return back('unfinished');
    const j = readJournal(fs, p);
    if (phase === 'done' && !j) { keep(fs, p, p.old, 'set aside'); clear(fs, p, 'done'); return { state: 'restored' }; } // only the last steps were left
    if (phase === 'ready') {
      const sound = !!there(fs, p.new)?.isDirectory() && (there(fs, p.kept)?.isDirectory() ?? true);
      if (!j || !sound || !j.new.every((n) => there(fs, join(p.new, n))) || !j.old.every((n) => there(fs, join(data, n)))) return back('failed');
      let same;
      try { same = digestOf(fs, data, { run: j.run }) === j.digest; } catch { return back('failed'); }
      if (!same) return back('changed'); // worked on since: that work is not thrown away
      setPhase(fs, p, 'ready', 'swapping');
      phase = 'swapping';
    }
    if (!j) return { state: 'blocked' };
    if (phase === 'swapping') {
      try {
        swap(fs, p, j);
        setPhase(fs, p, 'swapping', 'done');
        phase = 'done';
      } catch {
        setPhase(fs, p, 'swapping', 'undoing');
        phase = 'undoing';
      }
    }
    if (phase === 'undoing') { unswap(fs, p, j); return back('failed'); }
    return done(fs, p, j, now());
  } catch { return { state: 'blocked' }; }
}
