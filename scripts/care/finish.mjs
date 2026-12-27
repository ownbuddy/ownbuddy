// The end of a restore, run at every start before the app is made: swaps the prepared data in, or goes back. It can be
// stopped after any single step and run again, and then ends with exactly today's data or exactly the backup's.
// Plain synchronous calls: nothing else may happen meanwhile.
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { dayOf, writeCare } from './care-state.mjs';
import { STATE_KEEP_FILES } from './kinds.mjs';
import { KEPT, places, there, phaseOf, setPhase, syncDir, removeTree, digestOf, readJournal } from './journal.mjs';

const emptyDir = (fs, dir) => { try { return fs.readdirSync(dir).length === 0; } catch (err) { if (err?.code === 'ENOENT') return true; throw err; } };

// Moves `dir` out of the way under .restore-kept/, never onto anything that is there.
function keep(fs, p, dir, name) {
  if (!there(fs, dir)) return;
  if (emptyDir(fs, dir)) return fs.rmdirSync(dir);
  fs.mkdirSync(p.kept, { recursive: true, mode: 0o700 });
  let to = join(p.kept, name);
  for (let n = 2; there(fs, to); n++) to = join(p.kept, `${name} ${n}`);
  fs.renameSync(dir, to);
  syncDir(fs, p.kept);
  syncDir(fs, p.data);
  syncDir(fs, p.root);
}

// The work parts go; .restore-kept stays. The hold and then the phase go last, so a stopped clearing is taken up again.
function clear(fs, p, phase) {
  removeTree(fs, p.new);
  for (const file of [p.journal, `${p.journal}.tmp`, p.hold, p.at(phase)]) if (there(fs, file)) fs.unlinkSync(file);
  if (emptyDir(fs, p.root) && there(fs, p.root)) fs.rmdirSync(p.root);
}

// Gives up: today's data stays. The phase says so first, so a half removed new/ can never be swapped in.
export function goBack(fs, p, phase = phaseOf(fs, p)) {
  if (phase !== 'back') setPhase(fs, p, phase, 'back');
  keep(fs, p, p.old, 'set aside'); // only what a start in the middle of a swap had made
  clear(fs, p, 'back');
}

// A name that is in the way at the live place (made while a swap was cut off) is set aside, not lost.
function setAside(fs, p, live) {
  fs.mkdirSync(p.old, { recursive: true, mode: 0o700 });
  let n = 1;
  while (there(fs, join(p.old, `.stray-${n}`))) n++;
  fs.renameSync(live, join(p.old, `.stray-${n}`));
}

const sync = (fs, p) => { for (const dir of [p.data, p.old, p.new]) if (there(fs, dir)) syncDir(fs, dir); };

// Every step is decided by what is there, so it can be repeated from any point.
function swap(fs, p, j) {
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

// Files that stay today's and may have been written after they were copied into new/: taken again from the old data.
// Not being able to (a full disk) must not keep the app shut.
function latest(fs, p) {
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
function done(fs, p, j, now) {
  const kept = `${j.stamp} ${j.id.slice(0, 6)}`;
  latest(fs, p);
  try { // nothing may start by itself on the restored data today, the weekly backup included
    writeCare(p.data, { started: null, lastTry: dayOf(now), lastRestore: { at: now.toISOString(), ok: true, run: j.run, id: j.id, name: j.name, kept: `${KEPT}/${kept}`, stayed: j.stayed, skipped: j.skipped } }, { fs });
  } catch { /* said in the result all the same */ }
  keep(fs, p, p.old, kept);
  clear(fs, p, 'done');
  return { state: 'restored', run: j.run, id: j.id, name: j.name, kept: `${KEPT}/${kept}`, stayed: j.stayed, skipped: j.skipped };
}

// Call once the port is ours and before the app is made. Never throws. Returns
//   { state: 'none' }                  no restore was under way
//   { state: 'restored', run, id, name, kept, stayed, skipped }   the backup's data is in place; today's is in `kept`
//   { state: 'back', code }            today's data, unchanged: 'unfinished', 'changed' or 'failed'
//   { state: 'blocked' }               neither could be finished: the app must not open. The next start tries again
// The same result is written to care.json as lastRestore: { at, ok, run, ... }.
export function finishRestore(dataDir, { fs = nodeFs, now = () => new Date() } = {}) {
  try {
    let data;
    try { data = fs.realpathSync(dataDir); } catch (err) { if (err?.code === 'ENOENT') return { state: 'none' }; throw err; }
    const p = places(data);
    if (!there(fs, p.root)?.isDirectory()) return { state: 'none' };
    let phase = phaseOf(fs, p);
    const back = (code) => {
      if (phase !== 'back') {
        try { writeCare(data, { lastRestore: { at: now().toISOString(), ok: false, code, run: readJournal(fs, p)?.run ?? '' } }, { fs }); } catch { /* the result still says it */ }
      }
      goBack(fs, p, phase);
      return { state: 'back', code };
    };
    if (phase === null) return there(fs, p.hold) || there(fs, p.new) || there(fs, p.journal) ? back('unfinished') : { state: 'none' };
    if (phase === 'back' || phase === 'preparing' || phase === 'staged') return back('unfinished');
    const j = readJournal(fs, p);
    if (phase === 'done' && !j) { clear(fs, p, 'done'); return { state: 'restored' }; } // only the last steps were left
    if (phase === 'ready') {
      if (!j || !j.new.every((n) => there(fs, join(p.new, n))) || !j.old.every((n) => there(fs, join(data, n)))) return back('failed');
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
