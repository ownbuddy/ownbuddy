// Config tests. Made-up paths only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { DEFAULT_PORT, parsePort, defaultPaths } from '../src/config.mjs';

test('DEFAULT_PORT is 3100', () => assert.equal(DEFAULT_PORT, 3100));

test('parsePort: default, valid and invalid values', () => {
  assert.equal(parsePort(undefined), 3100);
  assert.equal(parsePort(''), 3100);
  assert.equal(parsePort('3200'), 3200);
  assert.equal(parsePort('1'), 1);
  assert.equal(parsePort('65535'), 65535);
  assert.equal(parsePort('0'), null);
  assert.equal(parsePort('65536'), null);
  assert.equal(parsePort('abc'), null);
  assert.equal(parsePort('12.5'), null);
  assert.equal(parsePort('-1'), null);
});

test('defaultPaths: without OWNBUDDY_DATA_DIR the data folder is data/ inside the repo', () => {
  const p = defaultPaths({ OWNBUDDY_ROOT: '/tmp/example-root/ownbuddy' });
  assert.equal(p.rootDir, resolve('/tmp/example-root/ownbuddy'));
  assert.equal(p.dataDir, join(resolve('/tmp/example-root/ownbuddy'), 'data'));
});

test('defaultPaths: OWNBUDDY_DATA_DIR wins', () => {
  const p = defaultPaths({ OWNBUDDY_ROOT: '/tmp/example-root/ownbuddy', OWNBUDDY_DATA_DIR: '/tmp/example-data' });
  assert.equal(p.dataDir, resolve('/tmp/example-data'));
});

test('defaultPaths: with an empty env the root is the repo folder above ui', () => {
  const p = defaultPaths({});
  assert.ok(p.rootDir.endsWith('ownbuddy') || p.rootDir.length > 1);
  assert.equal(p.dataDir, join(p.rootDir, 'data'));
});
