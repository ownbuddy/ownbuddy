import test from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { readyRestore } from './restore.mjs';
import { finishRestore } from './finish.mjs';
import { SUMMARY } from './manifest.mjs';
import { NOW } from './helpers.mjs';
import { take, release, scene, snap, faulty, keptOf } from './restore-scene.mjs';

// Cut, or a full disk, at every step of the preparation. One file for each long walk: node runs files side by side, so none of them takes long.

test('cut after every step of the preparation: the data stays, and the next start cleans up', { timeout: 600000 }, async (t) => {
  let points = 0;
  for (let n = 1; ; n++) {
    const w = await scene(t, { small: true });
    const old = snap(w.data);
    const cut = faulty({ at: n });
    take(w.data);
    const r = await w.restore({ fs: cut.fs });
    if (r.ok) readyRestore(w.data, { fs: cut.fs });
    const after = finishRestore(w.data, { now: () => NOW });
    assert.notEqual(after.state, 'blocked', `cut ${n}`);
    if (after.state === 'restored') assert.deepEqual(snap(keptOf(w.data)[0]), old, `cut ${n}`);
    else assert.deepEqual(snap(w.data), old, `cut ${n}`);
    assert.equal(nodeFs.existsSync(join(w.data, '.restore', 'hold')), false, `cut ${n}`);
    for (const name of nodeFs.readdirSync(w.place)) if (!name.startsWith('.')) assert.ok(nodeFs.existsSync(join(w.place, name, SUMMARY)), `cut ${n}: half a backup under a date`);
    if (cut.calls < n) break;
    points++;
  }
  t.diagnostic(`preparation: ${points} cut points`);
  assert.ok(points > 100);
});

test('a full disk at any point of the preparation leaves the data as it was', { timeout: 600000 }, async (t) => {
  for (let n = 1; ; n++) {
    const w = await scene(t, { small: true });
    const old = snap(w.data);
    const one = faulty({ at: n, dead: false, code: 'ENOSPC' });
    take(w.data);
    const r = await w.restore({ fs: one.fs });
    assert.doesNotMatch(JSON.stringify(r), /made|up\/|notes/);
    assert.deepEqual(snap(w.data), old, `call ${n}`);
    release(w.data);
    finishRestore(w.data);
    assert.deepEqual(snap(w.data), old, `call ${n}`);
    if (one.calls < n) break;
  }
});
