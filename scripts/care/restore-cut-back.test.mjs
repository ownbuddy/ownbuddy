import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { finishRestore } from './finish.mjs';
import { put, fault, NOW } from './helpers.mjs';
import { snap, faulty, prepared, ends, quiet, oneOfTwo } from './restore-scene.mjs';

// Cut while going back, and one failing call. One file for each long walk: node runs files side by side, so none of them takes long.

test('cut at every step while it goes back: from a failed swap, and from changed data', { timeout: 600000 }, async (t) => {
  const want = await ends(t, true);
  const w = await prepared(t, true);
  // one move of the swap fails, as between two disks
  const broken = () => {
    let moves = 0;
    return { ...nodeFs, renameSync: (a, b) => { if (/\/new\/[^/]+$/.test(a) && ++moves === 2) throw fault('EXDEV'); return nodeFs.renameSync(a, b); } };
  };
  let undoing = 0;
  for (let n = 1; ; n++) {
    w.reset();
    const cut = faulty({ at: n, base: broken() });
    finishRestore(w.data, { fs: cut.fs, now: () => NOW });
    const wasUndoing = nodeFs.existsSync(join(w.data, '.restore', 'at-undoing')) || nodeFs.existsSync(join(w.data, '.restore', 'at-back'));
    const r = finishRestore(w.data, { fs: quiet(), now: () => NOW });
    oneOfTwo(w, r, want, `undo, cut ${n}`);
    if (wasUndoing) { undoing++; assert.deepEqual(snap(w.data), want.old, `undo, cut ${n}`); }
    if (cut.calls < n) break;
  }
  let changed = 0;
  w.reset();
  put(w.data, 'notes/late.md', 'late');
  const late = snap(w.data);
  const saved = join(w.base, 'late');
  nodeFs.cpSync(w.data, saved, { recursive: true, preserveTimestamps: true });
  for (let n = 1; ; n++) {
    nodeFs.rmSync(w.data, { recursive: true });
    nodeFs.cpSync(saved, w.data, { recursive: true, preserveTimestamps: true });
    const cut = faulty({ at: n });
    finishRestore(w.data, { fs: cut.fs });
    assert.notEqual(finishRestore(w.data, { fs: quiet() }).state, 'blocked');
    assert.deepEqual(snap(w.data), late, `changed, cut ${n}`);
    assert.equal(nodeFs.existsSync(join(w.data, '.restore', 'hold')), false); // an empty .restore may stay
    if (cut.calls < n) break;
    changed++;
  }
  t.diagnostic(`going back: ${undoing} cuts while undoing a swap, ${changed} cuts while giving up over changed data`);
  assert.ok(undoing > 20 && changed > 20);
});

test('one failing call anywhere in the finishing: all old or all new', { timeout: 600000 }, async (t) => {
  const want = await ends(t);
  const w = await prepared(t);
  let fresh = 0;
  let old = 0;
  for (const code of ['ENOSPC', 'EACCES', 'EXDEV']) {
    for (let n = 1; ; n++) {
      w.reset();
      const one = faulty({ at: n, dead: false, code });
      const r = finishRestore(w.data, { fs: one.fs, now: () => NOW });
      if (r.state === 'blocked') finishRestore(w.data, { fs: quiet(), now: () => NOW });
      oneOfTwo(w, finishRestore(w.data, { fs: quiet(), now: () => NOW }), want, `${code} at ${n}`);
      if (snap(w.data)['reminders.md'] === 'then') fresh++; else old++;
      if (one.calls < n) break;
    }
  }
  assert.ok(fresh > 0 && old > 0);
  t.diagnostic(`one failing call: ${fresh + old} tries, ${fresh} ended new, ${old} ended old`);
});
