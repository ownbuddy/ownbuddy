// With Apple's real tools, on a Mac only: both processors compile and the made app is in order. No window is opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flags, MIN_MACOS, places, SOURCE_DIR } from './place.mjs';
import { make, remove } from './make.mjs';

const tools = process.platform === 'darwin' && spawnSync('/usr/bin/xcode-select', ['-p']).status === 0;
const skip = !tools && 'needs a Mac with Apple\'s developer tools';

test('a normal build compiles for both processors and has no test driver', { skip }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-app-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const swift = readdirSync(SOURCE_DIR).filter((n) => n.endsWith('.swift')).map((n) => join(SOURCE_DIR, n));
  for (const arch of ['arm64', 'x86_64']) {
    const out = join(dir, arch);
    execFileSync('/usr/bin/xcrun', ['swiftc', ...flags(false), '-warnings-as-errors', '-target', `${arch}-apple-macosx${MIN_MACOS}`, '-o', out, ...swift]);
    assert.equal(readFileSync(out).includes('ownbuddyTestDriver'), false, arch);
  }
});

test('the made app is signed, readable and removed again', { skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-app-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { OWNBUDDY_MAC_APP_DIR: dir, PORT: '3177' };
  assert.deepEqual(await make({ env }), { ok: true, reason: '' });
  const { app } = places(env);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);
  execFileSync('/usr/bin/plutil', ['-lint', join(app, 'Contents', 'Info.plist')], { stdio: 'pipe' });
  const signed = spawnSync('/usr/bin/codesign', ['-d', '--entitlements', '-', '--verbose=2', app], { encoding: 'utf8' });
  assert.match(signed.stderr, /runtime/);
  assert.match(signed.stdout, /audio-input/);
  assert.ok(readFileSync(join(app, 'Contents', 'MacOS', 'Ownbuddy')).includes('ownbuddyTestDriver'));
  assert.deepEqual(await remove({ env }), { ok: true, reason: '' });
});
