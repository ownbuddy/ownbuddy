import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { finishRestore } from './finish.mjs';
import { NOW } from './helpers.mjs';
import { faulty, phaseAfter, prepared, ends, shape, quiet, oneOfTwo } from './restore-scene.mjs';

// Cut at every step of the finishing. One file for each long walk: node runs files side by side, so none of them takes long.

test('cut after every step of the finishing, and again while it is repeated: all old or all new', { timeout: 600000 }, async (t) => {
  const want = await ends(t, true);
  let points = 0;
  let again = 0;
  const ended = { old: 0, fresh: 0 };
  const seen = new Set(); // what a cut left on disk: the same leftovers behave the same, so they are cut again once
  const w = await prepared(t, true);
  for (let n = 1; ; n++) {
    w.reset();
    const first = faulty({ at: n });
    const r = finishRestore(w.data, { fs: first.fs, now: () => NOW });
    if (first.calls < n) { oneOfTwo(w, r, want, `no cut ${n}`); break; }
    points++;
    const left = JSON.stringify(shape(w.data));
    ended[phaseAfter(w)]++;
    if (seen.has(left)) { oneOfTwo(w, finishRestore(w.data, { now: () => NOW }), want, `cut ${n}`); continue; }
    seen.add(left);
    // cut the repeat at every point too, and then once more
    const cutAt = join(w.base, 'cut');
    nodeFs.rmSync(cutAt, { recursive: true, force: true });
    nodeFs.cpSync(w.data, cutAt, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    for (let m = 1; ; m++) {
      nodeFs.rmSync(w.data, { recursive: true });
      nodeFs.cpSync(cutAt, w.data, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
      const second = faulty({ at: m });
      finishRestore(w.data, { fs: second.fs, now: () => NOW });
      finishRestore(w.data, { fs: faulty({ at: 3 + (m % 7) }).fs, now: () => NOW });
      oneOfTwo(w, finishRestore(w.data, { fs: quiet(), now: () => NOW }), want, `cut ${n} then ${m}`);
      if (second.calls < m) break;
      again++;
    }
  }
  t.diagnostic(`finishing: ${points} cut points, ${seen.size} different leftovers, ${again} second cuts`);
  // Once the restart was asked for, a cut never turns a restore into the old data: the next start goes on.
  assert.deepEqual(ended, { old: 0, fresh: points });
  assert.ok(points > 100);
});
