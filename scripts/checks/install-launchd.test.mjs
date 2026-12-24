// Tests for job-search/local-jobs/install-launchd.sh --dry-run on a fake repo.
// Made-up data only. Never installs anything: only --dry-run is run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './test-env.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search', 'local-jobs', 'install-launchd.sh');

function fakeRepo(marker) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'launchd-test-')));
  const jobs = join(tmp, 'ownbuddy', 'job-search', 'local-jobs');
  mkdirSync(jobs, { recursive: true });
  mkdirSync(join(tmp, 'ownbuddy', 'data', 'career'), { recursive: true });
  copyFileSync(SCRIPT, join(jobs, 'install-launchd.sh'));
  if (marker !== null) writeFileSync(join(tmp, 'ownbuddy', 'job-search', '.job-search-data'), marker + '\n');
  return { tmp, jobs, co: join(tmp, 'ownbuddy', 'job-search'), data: join(tmp, 'ownbuddy', 'data', 'career') };
}
// The script reads JOB_SEARCH_DATA_DIR before the marker, so a real one in the
// caller's shell must not leak in.
function cleanEnv(f) {
  const env = { ...testEnv(), HOME: f.tmp };
  for (const k of Object.keys(env)) if (k.startsWith('JOB_SEARCH_') || k.startsWith('OWNBUDDY_')) delete env[k];
  return env;
}
// The installer is a zsh script for macOS launchd; Linux CI runners have no zsh.
const NO_ZSH = spawnSync('zsh', ['-c', 'true']).status !== 0 && 'zsh is not installed (macOS-only installer)';
const dry = (f) => spawnSync('zsh', [join(f.jobs, 'install-launchd.sh'), '--dry-run'], { encoding: 'utf8', env: cleanEnv(f) });

test('a relative marker is resolved against the module folder', { skip: NO_ZSH }, () => {
  const f = fakeRepo('../data/career');
  try {
    const r = dry(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`<string>${f.data}</string>`), 'data folder is absolute');
    assert.ok(r.stdout.includes(`${f.data}/data/workable-watch.log`));
    assert.ok(r.stdout.includes(`${f.data}/data/interview-reminder.log`));
    assert.ok(r.stdout.includes(`<key>WorkingDirectory</key> <string>${f.co}</string>`));
    assert.ok(!r.stdout.includes('..'), 'no relative parts are left');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('an absolute marker still works', { skip: NO_ZSH }, () => {
  const f = fakeRepo(null);
  try {
    writeFileSync(join(f.co, '.job-search-data'), f.data + '\n');
    const r = dry(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`${f.data}/data/workable-watch.log`));
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('a marker that points nowhere stops with a clear message', { skip: NO_ZSH }, () => {
  const f = fakeRepo('../data/missing');
  try {
    const r = dry(f);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /Data folder not found/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});
