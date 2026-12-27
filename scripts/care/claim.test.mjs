import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { takeClaim, claimed } from './claim.mjs';
import { world, put } from './helpers.mjs';

test('one claim at a time; a dead or old claim does not count', (t) => {
  const { data } = world(t);
  const state = join(data, 'ui-state');
  assert.equal(claimed(data), false);
  const first = takeClaim(data);
  assert.ok(first);
  assert.equal(claimed(data), true);
  assert.equal(takeClaim(data), null);
  assert.equal(readdirSync(state).length, 1); // the refused one left nothing
  first.release();
  assert.equal(claimed(data), false);
  put(data, 'ui-state/backup-111-0123abcd.lock', '');
  assert.equal(claimed(data, { isAlive: () => false }), false);
  assert.deepEqual(readdirSync(state), []); // the dead one is removed
  put(data, 'ui-state/backup-111-0123abcd.lock', '');
  const old = new Date(Date.now() - 3 * 3600000);
  utimesSync(join(state, 'backup-111-0123abcd.lock'), old, old);
  assert.equal(claimed(data, { isAlive: () => true }), false);
  const second = takeClaim(data, { isAlive: () => true });
  assert.ok(second);
  second.release();
});

test('a claim left behind does not count after the clock was set back, also when its pid is in use again', (t) => {
  const { data } = world(t);
  takeClaim(data);
  assert.equal(claimed(data, { isAlive: () => true, now: () => Date.now() - 3 * 60 * 60 * 1000 }), false);
});
