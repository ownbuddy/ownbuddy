// scripts/merge.sh with a made-up gh: it merges only a commit that is green on GitHub and fully tested here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './test-env.mjs';

const SCRIPT = fileURLToPath(new URL('../merge.sh', import.meta.url));
const SHA = 'a'.repeat(40);

function merge({ checks, note, arg = '7' }) {
  const dir = mkdtempSync(join(tmpdir(), 'merge-'));
  try {
    execFileSync('git', ['init', '-q', dir], { env: testEnv() });
    if (note) writeFileSync(join(dir, '.git', 'ownbuddy-full-check'), `${note}\n`);
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\ncase "$*" in *headRefOid*) echo ${SHA} ;; *statusCheckRollup*) printf '${checks.map((c) => `${c}\\n`).join('')}' ;; *"pr merge"*) echo "$*" > merged ;; esac\n`);
    chmodSync(join(dir, 'gh'), 0o755);
    const r = spawnSync('bash', [SCRIPT, arg], { cwd: dir, encoding: 'utf8', env: { ...testEnv(), PATH: `${dir}:${process.env.PATH}`, MERGE_REPO: 'example/example' } });
    return { status: r.status, out: r.stdout + r.stderr, merged: existsSync(join(dir, 'merged')) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('merges when every check is green and all tests passed here for that commit', () => {
  const r = merge({ checks: ['SUCCESS', 'SUCCESS'], note: SHA });
  assert.equal(r.status, 0, r.out);
  assert.ok(r.merged);
});

test('refuses a red, running or missing check, another tested commit, and a wrong number', () => {
  for (const c of [
    { checks: ['SUCCESS', 'FAILURE'], note: SHA }, { checks: ['IN_PROGRESS', 'SUCCESS'], note: SHA }, { checks: [], note: SHA },
    { checks: ['SUCCESS'], note: 'b'.repeat(40) }, { checks: ['SUCCESS'] }, { checks: ['SUCCESS'], note: SHA, arg: '7; x' },
  ]) {
    const r = merge(c);
    assert.notEqual(r.status, 0, JSON.stringify(c));
    assert.match(r.out, /Nothing was merged/);
    assert.equal(r.merged, false);
  }
});

test('the real filter: a check that is still running is never read as green', (t) => {
  if (spawnSync('jq', ['--version']).status !== 0) return t.skip('no jq');
  const filter = /JQ='([^']+)'/.exec(readFileSync(SCRIPT, 'utf8'))[1];
  const rollup = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS', conclusion: '' }, { status: 'QUEUED', conclusion: null }, { state: 'PENDING' }, {}];
  const r = spawnSync('jq', ['-r', filter], { input: JSON.stringify({ statusCheckRollup: rollup }), encoding: 'utf8' });
  assert.deepEqual(r.stdout.trim().split('\n'), ['SUCCESS', 'IN_PROGRESS', 'QUEUED', 'PENDING', 'unknown'], r.stderr);
});
