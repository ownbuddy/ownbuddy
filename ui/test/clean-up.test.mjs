import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanUp } from './clean-up.mjs';

const busy = () => Object.assign(new Error('still in use'), { code: 'ENOTEMPTY' });

test('every step runs, in order, also after one that fails, and the failure is told at the end', async () => {
  const done = [];
  await assert.rejects(cleanUp([() => done.push(1), () => { throw new Error('broken'); }, async () => done.push(3)]), /broken/);
  assert.deepEqual(done, [1, 3]);
});

test('a folder that is still written to is tried again, but not for ever', async () => {
  let n = 0;
  await cleanUp([() => { n += 1; if (n < 3) throw busy(); }], { waitMs: 1 });
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(cleanUp([() => { m += 1; throw busy(); }], { tries: 4, waitMs: 1 }), /still in use/);
  assert.equal(m, 4);
});
