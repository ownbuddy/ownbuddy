// tests/ui-dispatch.test.mjs — the two dispatchers the web UI calls: help, unknown commands,
// the --in state-folder check, and "not built yet" for every stub command. Made-up data only.
//
// Run:  node --test tests/ui-dispatch.test.mjs

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testContextGuard } from '../lib/ui-dispatch.mjs';
import { COMMANDS as READ } from '../ui-read.mjs';
import { COMMANDS as WRITE } from '../ui-write.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const data = realpathSync(mkdtempSync(join(tmpdir(), 'co-ui-dispatch-')));
mkdirSync(join(data, 'ui-state'));
writeFileSync(join(data, 'ui-state', 'in.json'), '{}');
writeFileSync(join(data, 'outside.json'), '{}');
after(() => rmSync(data, { recursive: true, force: true }));

function run(script, args) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: data, encoding: 'utf-8', timeout: 30_000, env: { ...process.env, OWNBUDDY_DATA_DIR: data },
  });
}

for (const script of ['ui-read.mjs', 'ui-write.mjs']) {
  test(`${script} --help prints usage and exits 0`, () => {
    const r = run(script, ['--help']);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^Usage:/m);
  });
  test(`${script} refuses an unknown command and an unknown flag`, () => {
    assert.equal(run(script, ['nope', '--json']).status, 1);
    assert.notEqual(run(script, ['--bogus']).status, 0);
  });
}

// Commands a task has built are tested in their own contract test files.
test('every read command is a stub that says not built yet, as JSON, exit 1', () => {
  assert.ok(READ.length >= 6);
  for (const c of READ) {
    const r = run('ui-read.mjs', [c, '--json']);
    const out = JSON.parse(r.stdout); // a command that has been built answers its own JSON: only the stubs say not built yet
    if (out.error === 'not built yet') assert.equal(r.status, 1, c);
    else assert.equal(typeof out.ok, 'boolean', c);
  }
});

test('every write command accepts --in inside the state folder and refuses it outside', () => {
  assert.ok(WRITE.length >= 13);
  for (const c of WRITE) {
    const ok = run('ui-write.mjs', [c, '--in', join(data, 'ui-state', 'in.json'), '--dry-run', '--json']);
    assert.doesNotMatch(String(JSON.parse(ok.stdout).error ?? ''), /state folder/, c);
    const bad = run('ui-write.mjs', [c, '--in', join(data, 'outside.json'), '--json']);
    assert.equal(bad.status, 1, c);
    assert.match(JSON.parse(bad.stdout).error, /state folder/);
  }
});

test('--in without OWNBUDDY_DATA_DIR is refused', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'ui-write.mjs'), 'cv-save', '--in', join(data, 'ui-state', 'in.json'), '--json'],
    { encoding: 'utf-8', env: { ...process.env, OWNBUDDY_DATA_DIR: '' } });
  assert.equal(r.status, 1);
});

// Privacy guard: under node --test a command never reaches the founder's real data folder.
test('under node --test, both dispatchers refuse to run when no data folder was set on purpose', () => {
  for (const script of ['ui-read.mjs', 'ui-write.mjs']) {
    const cmd = script === 'ui-read.mjs' ? 'profile' : 'cv-save';
    const r = spawnSync(process.execPath, [join(ROOT, script), cmd, '--json'],
      { cwd: data, encoding: 'utf-8', timeout: 30_000, env: { PATH: process.env.PATH, HOME: data, NODE_TEST_CONTEXT: 'child-v8' } });
    assert.equal(r.status, 1, script);
    assert.match(JSON.parse(r.stdout).error, /Refusing to run under node --test/);
  }
});

test('under node --test with a data folder set, the command runs on that folder (the marker file is not followed)', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'ui-read.mjs'), 'profile', '--json'],
    { cwd: data, encoding: 'utf-8', timeout: 30_000, env: { PATH: process.env.PATH, HOME: data, NODE_TEST_CONTEXT: 'child-v8', OWNBUDDY_DATA_DIR: data } });
  const out = JSON.parse(r.stdout);
  assert.equal(typeof out.ok, 'boolean');
  assert.doesNotMatch(r.stdout, /Refusing to run/);
});

test('testContextGuard refuses a data or career folder that is the repo data folder or inside it (fake repo root)', () => {
  const fake = realpathSync(mkdtempSync(join(tmpdir(), 'co-fake-repo-')));
  try {
    mkdirSync(join(fake, 'data', 'career'), { recursive: true });
    const t = (extra) => testContextGuard({ NODE_TEST_CONTEXT: 'child', ...extra }, fake);
    assert.match(t({ OWNBUDDY_DATA_DIR: join(fake, 'data') }), /Refusing/);
    assert.match(t({ OWNBUDDY_DATA_DIR: join(fake, 'data', 'sub') }), /Refusing/);
    assert.match(t({ JOB_SEARCH_DATA_DIR: join(fake, 'data', 'career') }), /Refusing/);
    assert.match(t({ OWNBUDDY_DATA_DIR: join(fake, 'data', '..', 'data') }), /Refusing/);
    assert.match(t({ OWNBUDDY_DATA_DIR: '/made/up', JOB_SEARCH_DATA_DIR: join(fake, 'data', 'career') }), /Refusing/);
    assert.equal(t({ OWNBUDDY_DATA_DIR: '/made/up' }), null);
    assert.equal(t({ OWNBUDDY_DATA_DIR: join(fake, 'data-other') }), null);
  } finally { rmSync(fake, { recursive: true, force: true }); }
});

test('testContextGuard: outside node --test nothing changes; with only OWNBUDDY_DATA_DIR the career folder is pinned under it', () => {
  const plain = { OWNBUDDY_DATA_DIR: '/made/up' };
  assert.equal(testContextGuard(plain), null);
  assert.equal(plain.JOB_SEARCH_DATA_DIR, undefined);
  const inTest = { NODE_TEST_CONTEXT: 'child', OWNBUDDY_DATA_DIR: '/made/up' };
  assert.equal(testContextGuard(inTest), null);
  assert.equal(inTest.JOB_SEARCH_DATA_DIR, join('/made/up', 'career'));
  const own = { NODE_TEST_CONTEXT: 'child', JOB_SEARCH_DATA_DIR: '/made/own' };
  assert.equal(testContextGuard(own), null);
  assert.equal(own.JOB_SEARCH_DATA_DIR, '/made/own');
  assert.match(testContextGuard({ NODE_TEST_CONTEXT: 'child', JOB_SEARCH_DATA_DIR: ' ', OWNBUDDY_DATA_DIR: '' }), /Refusing/);
});
