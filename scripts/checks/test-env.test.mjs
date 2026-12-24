import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testEnv, REPO_VARS } from './test-env.mjs';

test('testEnv drops every repository variable and keeps the rest', () => {
  const env = { PATH: '/bin', HOME: '/h', GIT_AUTHOR_NAME: 'x' };
  for (const k of REPO_VARS) env[k] = '/real/.git';
  const out = testEnv(env);
  for (const k of REPO_VARS) assert.equal(out[k], undefined, k);
  assert.equal(out.PATH, '/bin');
  assert.equal(out.GIT_AUTHOR_NAME, 'x');
  assert.equal(env.GIT_DIR, '/real/.git', 'input is not changed');
});

test('testEnv drops the data folder variables and the module data prefix', () => {
  const env = { PATH: '/bin', OWNBUDDY_DATA_DIR: '/made/up', OWNBUDDY_ROOT: '/made/root', JOB_SEARCH_DATA_DIR: '/made/c', JOB_SEARCH_ROOT: '/made/r', JOB_SEARCH_X: '1', MY_JOB_SEARCH_Y: 'keep' };
  const out = testEnv(env);
  assert.deepEqual(Object.keys(out).sort(), ['MY_JOB_SEARCH_Y', 'PATH']);
  assert.equal(env.OWNBUDDY_DATA_DIR, '/made/up', 'input is not changed');
});

test('a fixture repo started with testEnv cannot reach the repo named by GIT_DIR', () => {
  const real = mkdtempSync(join(tmpdir(), 'lo-real-'));
  const fixture = mkdtempSync(join(tmpdir(), 'lo-fix-'));
  try {
    spawnSync('git', ['init', '-q', real]);
    const leaked = { ...process.env, GIT_DIR: join(real, '.git') };
    const r = spawnSync('git', ['init', '-q'], { cwd: fixture, env: testEnv(leaked) });
    assert.equal(r.status, 0);
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'fixture'], { cwd: fixture, env: testEnv(leaked) });
    const realLog = spawnSync('git', ['log', '--oneline'], { cwd: real, encoding: 'utf8' });
    assert.equal(realLog.stdout.trim(), '', 'the real repo got no commit');
  } finally {
    rmSync(real, { recursive: true, force: true });
    rmSync(fixture, { recursive: true, force: true });
  }
});
