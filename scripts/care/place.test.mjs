import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join, parse } from 'node:path';
import { placeOf, checkPlace, guardPlace } from './place.mjs';
import { world, put, fakeFs, fault } from './helpers.mjs';

test('which place: the test variable, else the home folder; a chosen disk is never replaced', (t) => {
  const { base } = world(t);
  assert.equal(placeOf({ home: base, env: {} }), join(base, 'Ownbuddy Backups'));
  assert.equal(placeOf({ home: base, env: { OWNBUDDY_BACKUP_DIR: join(base, 'x') } }), join(base, 'x'));
  assert.equal(placeOf({ home: base, env: {}, settings: { backup: { place: { id: 'i', name: 'Disk' } } } }), null);
  assert.equal(placeOf({ home: base, env: {}, settings: { backup: { place: null } } }), join(base, 'Ownbuddy Backups'));
});

test('while tests run a place outside the temp folder throws', (t) => {
  const { base } = world(t);
  const outside = join(parse(base).root, 'ownbuddy-made-up-home');
  assert.throws(() => placeOf({ home: outside, env: {} }), /temp folder/);
  assert.throws(() => placeOf({ home: base, env: { OWNBUDDY_BACKUP_DIR: outside } }), /temp folder/);
  assert.throws(() => guardPlace(outside), /temp folder/);
  symlinkSync(parse(base).root, join(base, 'up'));
  assert.throws(() => guardPlace(join(base, 'up', 'ownbuddy-made-up-home')), /temp folder/);
});

test('every refusal', async (t) => {
  const { base, data, place } = world(t);
  const app = join(base, 'app');
  mkdirSync(join(app, 'sub'), { recursive: true });
  put(base, 'file');
  symlinkSync(data, join(base, 'to-data'));
  symlinkSync(app, join(base, 'to-app'));
  symlinkSync(join(base, 'nowhere'), join(base, 'dangling'));
  const check = (p, more = {}) => checkPlace({ place: p, dataDir: data, rootDir: app, ...more });
  assert.deepEqual(await check(place), { ok: true, exists: false });
  mkdirSync(place);
  assert.deepEqual(await check(place), { ok: true, exists: true });
  const table = [
    ['relative', 'backups'], ['link', join(base, 'to-data')], ['link', join(base, 'dangling')], ['file', join(base, 'file')], ['file', join(base, 'file', 'x')],
    ['inside-data', data], ['inside-data', join(data, 'x', 'y')], ['inside-data', join(base, 'to-data', 'x')], ['data-inside', base],
    ['inside-app', app], ['inside-app', join(app, 'sub', 'new')], ['inside-app', join(base, 'to-app', 'new')],
  ];
  for (const [code, p] of table) assert.deepEqual(await check(p), { ok: false, code }, `${code} ${p.slice(base.length)}`);
  assert.deepEqual(await check(place, { dataDir: join(base, 'none') }), { ok: false, code: 'data' });
  assert.deepEqual(await check(place, { fs: fakeFs({ lstat: () => { throw fault('EACCES'); } }) }), { ok: false, code: 'unreadable' });
  // Another spelling of the same folder (capitals on a Mac) is caught by its disk and number.
  const fs = fakeFs({ stat: async (real, p, o) => real(p.replace(join(base, 'DATA'), data), o) });
  assert.deepEqual(await check(join(base, 'DATA', 'x'), { fs }), { ok: false, code: 'inside-data' });
});
