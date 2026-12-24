// Tests for the .githooks/commit-msg hook: no Co-authored-by trailer. Made-up messages only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.githooks', 'commit-msg');
function run(message) {
  const tmp = mkdtempSync(join(tmpdir(), 'commit-msg-test-'));
  try {
    const file = join(tmp, 'MSG');
    writeFileSync(file, message);
    return spawnSync('sh', [HOOK, file], { encoding: 'utf8' });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test('accepts a plain message', () => {
  assert.equal(run('feat: add a thing\n\nSome body text.\n').status, 0);
});

test('refuses a Co-authored-by trailer in any letter case', () => {
  for (const line of ['Co-authored-by: Someone <someone@example.com>', 'Co-Authored-By: Someone <someone@example.com>', 'CO-AUTHORED-BY : X <x@example.com>', '  co-authored-by: X <x@example.com>']) {
    const r = run(`fix: a thing\n\nbody\n\n${line}\n`);
    assert.equal(r.status, 1, line);
    assert.match(r.stderr, /Co-authored-by/);
  }
});

test('allows the words in the middle of a sentence', () => {
  assert.equal(run('docs: explain the co-authored-by rule\n').status, 0);
});

test('the hook file is executable', async () => {
  const { statSync } = await import('node:fs');
  assert.ok(statSync(HOOK).mode & 0o100);
});
