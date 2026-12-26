import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { readCare, writeCare, copyIdOf, careFile, recordBackup } from './care-state.mjs';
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

test('how a backup ended: good counts for the date, a weekly failure stays until a complete one', (t) => {
  const { data } = world(t);
  const now = new Date(2026, 11, 26, 23, 59);
  const good = { ok: true, name: 'n', complete: true, files: 2, bytes: 3 };
  const record = (by, result) => recordBackup(data, { by, result, place: '/p', now });
  let c = record('weekly', { ok: false, code: 'space', need: 2, free: 1 });
  assert.deepEqual([c.weeklyFailed.code, c.lastResult.need, c.started, c.lastGood], ['space', 2, null, undefined]);
  c = record('hand', { ...good, complete: false, missingCount: 1 });
  assert.deepEqual([c.lastGood.day, c.lastGood.complete, c.lastGood.place, c.weeklyFailed.code], ['2026-12-26', false, '/p', 'space']);
  c = record('weekly', { ...good, complete: false, missingCount: 1 });
  assert.equal(c.weeklyFailed.code, 'incomplete');
  c = record('hand', good);
  assert.equal(c.weeklyFailed, null);
  c = record('hand', { ok: false, code: 'write' });
  assert.equal(c.weeklyFailed, null); // the line is about the weekly backup
  for (const code of ['stopped', 'empty', 'busy']) assert.equal(record('weekly', { ok: false, code }).weeklyFailed, null, code);
  assert.equal(c.lastGood.name, 'n');
});
