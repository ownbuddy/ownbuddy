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

test('a care.json that is good JSON but holds the wrong things: each bad field is left out', (t) => {
  const { data } = world(t);
  nodeFs.mkdirSync(join(data, 'ui-state'), { recursive: true });
  const save = (value) => nodeFs.writeFileSync(careFile(data), JSON.stringify(value));
  const at = '2026-12-26T14:05:00.000Z';
  const good = { at, day: '2026-12-26', name: 'n', place: 'p', complete: true, files: 1, bytes: 2, by: 'hand' };
  for (const bad of [{}, 'x', [], 7, { ...good, at: 'soon' }, { ...good, day: '2026-99-99' }, { ...good, files: '1' }, { ...good, bytes: -1 }, { ...good, complete: 'yes' }]) {
    save({ lastGood: bad, lastResult: bad, weeklyFailed: bad, started: bad, next: bad, lastTry: bad, copyId: bad, damaged: bad === 'x' ? bad : [1] });
    assert.deepEqual(readCare(data), {}, JSON.stringify(bad));
  }
  save({ lastGood: { ...good, links: 'many' }, lastResult: { at, by: 'hand', ok: false, code: 'space', need: 'much', free: 5 }, weeklyFailed: null });
  assert.deepEqual(readCare(data), { lastGood: good, lastResult: { at, by: 'hand', ok: false, code: 'space', free: 5 }, weeklyFailed: null });
});

test('a clock set back during a backup: the end is not dated before the start, the day stays the real one', (t) => {
  const { data } = world(t);
  const started = '2026-12-26T14:00:00.000Z';
  writeCare(data, { started: { run: 'r', by: 'hand', at: started } });
  const c = recordBackup(data, { by: 'hand', result: { ok: true, name: 'n', complete: true, files: 1, bytes: 1 }, now: new Date('2026-12-25T13:00:00.000Z') });
  assert.equal(c.lastResult.at, started);
  assert.equal(c.lastGood.at, '2026-12-25T13:00:00.000Z');
});

test('a try that was stopped does not hide the failure before it; a backup that worked does', (t) => {
  const { data } = world(t);
  const at = (minute) => new Date(Date.UTC(2026, 11, 28, 10, minute));
  const record = (minute, result) => recordBackup(data, { by: 'hand', result, place: '/p', now: at(minute) }).lastResult;
  assert.equal(record(0, { ok: false, code: 'stopped' }).code, 'stopped', 'nothing failed before it');
  record(1, { ok: false, code: 'disk-gone' });
  for (const [i, code] of ['stopped', 'empty', 'busy'].entries()) {
    writeCare(data, { started: { at: at(2 + i).toISOString(), by: 'hand' } });
    assert.deepEqual([record(2 + i, { ok: false, code }).code, readCare(data).started ?? null], ['disk-gone', null], code);
  }
  assert.equal(record(6, { ok: false, code: 'write' }).code, 'write', 'a newer failure takes its place');
  assert.equal(record(7, { ok: true, name: 'n', complete: true, files: 1, bytes: 1 }).ok, true);
  assert.equal(record(8, { ok: false, code: 'stopped' }).code, 'stopped');
});
