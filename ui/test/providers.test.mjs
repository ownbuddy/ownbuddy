// The adapter between the runs manager and the AI. What Claude receives is covered by claude-golden.test.mjs;
// these are the parts of the adapter that record does not see. Made-up files only; nothing is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provider } from '../src/run/providers/index.mjs';
import { candidatePaths } from '../src/run/claude.mjs';

test('Claude is the adapter, and it adds no environment or input of its own', () => {
  assert.equal(provider.id, 'claude');
  assert.ok(Object.isFrozen(provider));
  assert.equal('env' in provider, false);
  assert.equal('stdin' in provider, false);
});

test('find takes only the state folder, the given path and the home folder: never its own list of places', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ownbuddy-adapter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = join(dir, 'claude');
  writeFileSync(program, '#!/bin/sh\n');
  chmodSync(program, 0o755);
  assert.deepEqual(provider.find({ claudePath: program }), { path: program, source: 'given' });
  assert.notEqual(provider.find({ home: dir, candidates: [program] }).path, program);
});

test('the places where the Claude program is looked for, in order', () => {
  const home = '/made-up-home';
  for (const platform of ['darwin', 'linux']) {
    assert.deepEqual(candidatePaths(home, platform), [join(home, '.local/bin/claude'), join(home, '.claude/local/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'], platform);
  }
});

test('on Windows the real program is looked for, never the claude.cmd of npm, which needs a shell', () => {
  const home = 'C:\\made-up-home';
  const places = candidatePaths(home, 'win32');
  for (const place of ['.local\\bin\\claude.exe', 'AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe']) assert.ok(places.includes(`${home}\\${place}`), place);
  assert.equal(places.some((p) => p.endsWith('.cmd')), false);
});
