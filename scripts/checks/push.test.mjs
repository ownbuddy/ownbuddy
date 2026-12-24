// Tests for scripts/push.sh on a fake repo with a fake hook and a local bare
// origin (PUSH_REMOTE). Nothing is pushed to GitHub. Run: node --test 'scripts/checks/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './test-env.mjs';

const PUSH = join(dirname(fileURLToPath(import.meta.url)), '..', 'push.sh');
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: testEnv() });

// A repo on a work branch with a hook that prints `hookOutput` and fails for the first
// `failTimes` runs; counts runs in <tmp>/count.
function setup(hookOutput, failTimes) {
  const tmp = mkdtempSync(join(tmpdir(), 'push-test-'));
  const repo = join(tmp, 'ownbuddy');
  const origin = join(tmp, 'origin.git');
  mkdirSync(join(repo, '.githooks'), { recursive: true });
  git(tmp, 'init', '-q', '--bare', origin);
  git(tmp, 'init', '-q', '-b', 'work', repo);
  git(repo, 'config', 'user.email', 'dev@example.com');
  git(repo, 'config', 'user.name', 'dev');
  git(repo, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, '.githooks', 'pre-push'),
    `#!/bin/sh\nn=$(cat "${tmp}/count" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${tmp}/count"\n` +
    `if [ "$n" -le ${failTimes} ]; then echo "${hookOutput}"; exit 1; fi\necho hook ok\n`);
  chmodSync(join(repo, '.githooks', 'pre-push'), 0o755);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { tmp, repo, origin, runs: () => Number(existsSync(join(tmp, 'count')) ? readFileSync(join(tmp, 'count'), 'utf8') : 0) };
}

function push(f, extraEnv = {}) {
  return spawnSync('bash', [PUSH], { cwd: f.repo, encoding: 'utf8', env: { ...testEnv(), PUSH_REMOTE: f.origin, PUSH_RETRY_WAIT: '0', OWNBUDDY_DATA_DIR: join(f.tmp, 'data'), ...extraEnv } });
}

test('pushes the work branch through a clone and leaves the real repo untouched', () => {
  const f = setup('x', 0);
  try {
    const r = push(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /real repo untouched/);
    assert.match(r.stdout, /they match/);
    assert.equal(git(f.tmp, '--git-dir', f.origin, 'rev-parse', 'work').stdout, git(f.repo, 'rev-parse', 'HEAD').stdout);
    assert.equal(git(f.repo, 'config', '--get', 'core.bare').stdout.trim(), 'false');
    assert.equal(git(f.repo, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim(), 'work');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('the hook sees only the remote\'s refs, so a first push to an empty remote scans every commit', () => {
  const f = setup('x', 0);
  try {
    // The hook records the remote-tracking refs it can see in the clone.
    writeFileSync(join(f.repo, '.githooks', 'pre-push'), `#!/bin/sh\ngit for-each-ref --format='%(refname)' refs/remotes > "${f.tmp}/remotes"\necho hook ok\n`);
    git(f.repo, 'add', '.');
    git(f.repo, 'commit', '-q', '-m', 'hook');
    git(f.repo, 'branch', 'old-main');
    const r = push(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(readFileSync(join(f.tmp, 'remotes'), 'utf8').trim(), '', 'local branches leaked in as remote refs');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('retries a timing failure and then succeeds', () => {
  const f = setup('test took 912 ms, expected it stays under 500 ms', 2);
  try {
    const r = push(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(f.runs(), 3);
    assert.match(r.stdout, /push try 3 of 3/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('gives up after three timing failures', () => {
  const f = setup('operation timed out', 9);
  try {
    const r = push(f);
    assert.notEqual(r.status, 0);
    assert.equal(f.runs(), 3);
    assert.match(r.stdout, /NOT pushed/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('does not retry a personal data finding or another failure', () => {
  for (const out of ['Push blocked: a commit being pushed holds personal data or a secret. Nothing was pushed.', 'some test failed, took 5 ms']) {
    const f = setup(out, 9);
    try {
      const r = push(f);
      assert.notEqual(r.status, 0);
      if (out.startsWith('Push blocked')) assert.equal(f.runs(), 1, out);
    } finally { rmSync(f.tmp, { recursive: true, force: true }); }
  }
});

test('refuses a dirty tracked file, main, the old backups and linked worktrees', () => {
  const f = setup('x', 0);
  try {
    writeFileSync(join(f.repo, 'a.txt'), 'changed\n');
    let r = push(f);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /uncommitted/);
    git(f.repo, 'checkout', '-q', '--', 'a.txt');
    writeFileSync(join(f.repo, 'untracked.txt'), 'u\n');
    git(f.repo, 'checkout', '-q', '-b', 'main');
    r = push(f);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /main is protected/);
    git(f.repo, 'checkout', '-q', '-b', 'old-main');
    r = push(f);
    assert.match(r.stderr, /never pushed/);
    git(f.repo, 'checkout', '-q', 'work');
    const wt = join(f.tmp, 'wt');
    git(f.repo, 'worktree', 'add', '-q', '-b', 'wtb', wt);
    r = spawnSync('bash', [PUSH], { cwd: wt, encoding: 'utf8', env: { ...testEnv(), PUSH_REMOTE: f.origin } });
    assert.match(r.stderr, /linked git worktree/);
    assert.equal(git(f.tmp, '--git-dir', f.origin, 'rev-parse', '--verify', '-q', 'work').status, 1, 'nothing was pushed');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('without OWNBUDDY_DATA_DIR the hook gets <repo>/data, never a folder next to the repo', () => {
  const f = setup('x', 0);
  try {
    writeFileSync(join(f.repo, '.githooks', 'pre-push'), `#!/bin/sh\necho "$OWNBUDDY_DATA_DIR" > "${f.tmp}/seen"\n`);
    git(f.repo, 'add', '.');
    git(f.repo, 'commit', '-q', '-m', 'hook');
    const env = { ...testEnv(), PUSH_REMOTE: f.origin, PUSH_RETRY_WAIT: '0' };
    delete env.OWNBUDDY_DATA_DIR; delete env.LIFE_OPS_DATA_DIR;
    const r = spawnSync('bash', [PUSH], { cwd: f.repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const seen = readFileSync(join(f.tmp, 'seen'), 'utf8').trim();
    assert.equal(realpathSync(dirname(seen)), realpathSync(f.repo));
    assert.equal(seen.split('/').pop(), 'data');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('first push to an empty origin prints the first push notice', () => {
  const f = setup('x', 0);
  try {
    const r = push(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /first push: every check runs/);
    // a second push, with the branch already on the origin, does not print it
    writeFileSync(join(f.repo, 'b.txt'), 'b\n');
    git(f.repo, 'add', '.'); git(f.repo, 'commit', '-q', '-m', 'second');
    const r2 = push(f);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.doesNotMatch(r2.stdout, /first push/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('the remote is taken from git config origin when PUSH_REMOTE is not set', () => {
  const f = setup('x', 0);
  try {
    git(f.repo, 'remote', 'add', 'origin', f.origin);
    // A fake gh stands in for the GitHub login, so nothing real is used.
    const bin = join(f.tmp, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho fake-token-for-test\n');
    chmodSync(join(bin, 'gh'), 0o755);
    const r = spawnSync('bash', [PUSH], { cwd: f.repo, encoding: 'utf8', env: { ...testEnv(), PUSH_RETRY_WAIT: '0', OWNBUDDY_DATA_DIR: join(f.tmp, 'data'), PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(git(f.tmp, '--git-dir', f.origin, 'rev-parse', 'work').stdout, git(f.repo, 'rev-parse', 'HEAD').stdout);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('stops with a message when there is no origin and no override', () => {
  const f = setup('x', 0);
  try {
    const r = spawnSync('bash', [PUSH], { cwd: f.repo, encoding: 'utf8', env: testEnv() });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no remote named origin/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('a rejected push stops with a clear message and never forces', () => {
  const f = setup('x', 0);
  try {
    // another clone puts a different commit on the origin first
    const other = join(f.tmp, 'other');
    git(f.tmp, 'clone', '-q', f.origin, other);
    git(other, 'config', 'user.email', 'dev@example.com'); git(other, 'config', 'user.name', 'dev');
    git(other, 'config', 'commit.gpgsign', 'false');
    // seed the origin with the same first commit, then diverge
    git(f.repo, 'push', '-q', f.origin, 'work');
    git(f.tmp, '--git-dir', f.origin, 'update-ref', 'refs/heads/work', git(f.repo, 'rev-parse', 'HEAD').stdout.trim());
    writeFileSync(join(other, 'x.txt'), 'x\n');
    git(other, 'pull', '-q', 'origin', 'work');
    git(other, 'add', '.'); git(other, 'commit', '-q', '-m', 'remote only');
    git(other, 'push', '-q', 'origin', 'HEAD:work');
    const remoteOnly = git(f.tmp, '--git-dir', f.origin, 'rev-parse', 'work').stdout;
    writeFileSync(join(f.repo, 'y.txt'), 'y\n');
    git(f.repo, 'add', '.'); git(f.repo, 'commit', '-q', '-m', 'local only');
    const r = push(f);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /never force-pushes/);
    assert.equal(f.runs(), 1, 'not retried');
    assert.equal(git(f.tmp, '--git-dir', f.origin, 'rev-parse', 'work').stdout, remoteOnly, 'origin untouched');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('the pre-push hook refuses a push to main before it runs any check', () => {
  const hook = join(dirname(PUSH), 'checks', 'pre-push.mjs');
  const sha = 'a'.repeat(40);
  const r = spawnSync(process.execPath, [hook], { cwd: join(dirname(PUSH), '..'), encoding: 'utf8', env: testEnv(), input: `refs/heads/work ${sha} refs/heads/main ${sha}\n` });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /main is protected/);
});
