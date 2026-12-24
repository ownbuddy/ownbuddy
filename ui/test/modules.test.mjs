import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MODULE_KEYS, DEFAULT_MODULES, ALL_ON, DESCRIPTIONS, readModules, setModule, isOn,
} from '../src/modules.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-modules-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(base, `d${n++}`);
const file = (d) => join(d, 'ui-state', 'settings.json');
function seed(text) {
  const d = fresh();
  mkdirSync(join(d, 'ui-state'), { recursive: true });
  writeFileSync(file(d), text);
  return d;
}
const seedJson = (o) => seed(JSON.stringify(o));

test('constants: seven keys, default only career, all on, a description each', () => {
  assert.deepEqual([...MODULE_KEYS], ['career', 'learn', 'letters', 'reminders', 'expenses', 'people', 'notes']);
  assert.deepEqual(Object.keys(DEFAULT_MODULES).filter((k) => DEFAULT_MODULES[k]), ['career']);
  assert.ok(MODULE_KEYS.every((k) => ALL_ON[k] === true));
  assert.ok(MODULE_KEYS.every((k) => typeof DESCRIPTIONS[k] === 'string' && DESCRIPTIONS[k]));
});

test('missing file gives the default and makes no ui-state folder', () => {
  const d = fresh();
  mkdirSync(d);
  assert.deepEqual(readModules(d), DEFAULT_MODULES);
  assert.equal(existsSync(join(d, 'ui-state')), false);
});

test('missing data folder gives the default', () => {
  assert.deepEqual(readModules(join(fresh(), 'nope')), DEFAULT_MODULES);
});

test('bad JSON gives the default', () => {
  assert.deepEqual(readModules(seed('{not json')), DEFAULT_MODULES);
});

test('file without modules key (the founder today) gives the default', () => {
  assert.deepEqual(readModules(seedJson({ claudePath: '/x', claudeLanes: 1 })), DEFAULT_MODULES);
});

test('modules as an array, string, number or null gives the default', () => {
  for (const bad of [['learn'], 'learn', 5, null, true]) {
    assert.deepEqual(readModules(seedJson({ modules: bad })), DEFAULT_MODULES, JSON.stringify(bad));
  }
});

test('true and false are kept; other values take that key default', () => {
  const m = readModules(seedJson({ modules: { career: false, learn: true, letters: 'yes', reminders: 1, expenses: null } }));
  assert.deepEqual(m, { career: false, learn: true, letters: false, reminders: false, expenses: false, people: false, notes: false });
  const m2 = readModules(seedJson({ modules: { career: 'no', learn: true } }));
  assert.equal(m2.career, true);
  assert.equal(m2.learn, true);
});

test('all false falls back to the default', () => {
  const allFalse = Object.fromEntries(MODULE_KEYS.map((k) => [k, false]));
  assert.deepEqual(readModules(seedJson({ modules: allFalse })), DEFAULT_MODULES);
});

test('unknown keys are ignored and not returned', () => {
  const m = readModules(seedJson({ modules: { career: true, home: false, project: false, bogus: true } }));
  assert.deepEqual(Object.keys(m), [...MODULE_KEYS]);
  assert.equal(m.career, true);
});

test('setModule turns one on, writes the file, keeps other keys', () => {
  const d = seedJson({ claudePath: '/opt/homebrew/bin/claude', claudeLanes: 2 });
  const r = setModule(d, 'learn', true);
  assert.equal(r.ok, true);
  assert.equal(r.modules.learn, true);
  assert.equal(r.modules.career, true);
  const saved = JSON.parse(readFileSync(file(d), 'utf8'));
  assert.equal(saved.claudePath, '/opt/homebrew/bin/claude');
  assert.equal(saved.claudeLanes, 2);
  assert.deepEqual(saved.modules, r.modules);
  assert.deepEqual(readModules(d), r.modules);
});

test('setModule works on a fresh data folder and writes under ui-state', () => {
  const d = fresh();
  mkdirSync(d);
  assert.equal(setModule(d, 'people', true).ok, true);
  assert.equal(existsSync(file(d)), true);
  assert.equal(readModules(d).people, true);
});

test('turning one off keeps the rest', () => {
  const d = fresh();
  mkdirSync(d);
  setModule(d, 'learn', true);
  const r = setModule(d, 'learn', false);
  assert.equal(r.ok, true);
  assert.deepEqual(r.modules, DEFAULT_MODULES);
});

test('the last module on cannot be turned off and the file stays as it was', () => {
  const d = seedJson({ claudeLanes: 1 });
  const before = readFileSync(file(d), 'utf8');
  assert.deepEqual(setModule(d, 'career', false), { error: 'last' });
  assert.equal(readFileSync(file(d), 'utf8'), before);
});

test('an unknown key is refused', () => {
  const d = fresh();
  mkdirSync(d);
  assert.deepEqual(setModule(d, 'home', true), { error: 'unknown' });
  assert.deepEqual(setModule(d, '__proto__', true), { error: 'unknown' });
  assert.equal(existsSync(join(d, 'ui-state')), false);
});

test('isOn: home and project are always on; others follow the map', () => {
  assert.equal(isOn(DEFAULT_MODULES, 'home'), true);
  assert.equal(isOn(DEFAULT_MODULES, 'project'), true);
  assert.equal(isOn(DEFAULT_MODULES, 'career'), true);
  assert.equal(isOn(DEFAULT_MODULES, 'learn'), false);
  assert.equal(isOn(ALL_ON, 'learn'), true);
  assert.equal(isOn(undefined, 'learn'), true);
});
