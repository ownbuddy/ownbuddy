import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { readCare, writeCare, copyIdOf, careFile } from './care-state.mjs';
import { world, put, fault } from './helpers.mjs';

test('care.json: empty at first, merged, private, copy id made once', (t) => {
  const { data } = world(t);
  assert.deepEqual(readCare(data), {});
  const id = copyIdOf(data);
  assert.match(id, /^[0-9a-f]{16}$/);
  writeCare(data, { lastTry: '2026-12-26' });
  assert.equal(copyIdOf(data), id);
  assert.deepEqual(readCare(data), { copyId: id, lastTry: '2026-12-26' });
  assert.equal(nodeFs.statSync(careFile(data)).mode & 0o777, 0o600);
});

test('a broken care.json reads as empty; a failed write keeps the old one and no temp file', (t) => {
  const { data } = world(t);
  put(data, 'ui-state/care.json', '[1');
  assert.deepEqual(readCare(data), {});
  writeCare(data, { a: 1 });
  const fs = { ...nodeFs, renameSync: () => { throw fault('EIO'); } };
  assert.throws(() => writeCare(data, { a: 2 }, { fs }), /EIO/);
  assert.deepEqual(readCare(data), { a: 1 });
  assert.deepEqual(nodeFs.readdirSync(join(data, 'ui-state')), ['care.json']);
});
