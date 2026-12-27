// The maker with a made-up home and made-up Apple tools, so it runs on Linux too. real.test.mjs uses the real ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, renameSync, utimesSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { places, sourceStamp, status, SOURCE_DIR } from './place.mjs';
import { make, remove, openApp, tools } from './make.mjs';

function world(t, { fail = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mac-app-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'copy');
  mkdirSync(join(folder, 'data'), { recursive: true });
  writeFileSync(join(folder, 'data', 'reminders.md'), 'made up\n');
  writeFileSync(join(folder, 'version.txt'), '9.8.7\n');
  const env = { OWNBUDDY_MAC_APP_DIR: join(root, 'mac'), PORT: '3177' };
  const calls = [];
  const exec = async (file, args) => {
    const name = file.split('/').pop();
    calls.push([name, ...args]);
    if (fail[name]) throw fail[name];
    const after = (flag) => args[args.indexOf(flag) + 1];
    if (name === 'sw_vers') return { stdout: '14.5\n' };
    if (name === 'xcode-select') return { stdout: `${root}\n` };
    if (name === 'sysctl') return { stdout: '1\n' };
    if (name === 'xcrun') writeFileSync(after('-o'), 'program');
    if (name === 'sips') writeFileSync(after('--out'), 'png');
    if (name === 'iconutil') writeFileSync(after('-o'), 'icns');
    return { stdout: '' };
  };
  const opts = { env, folder, exec, platform: 'darwin' };
  return { root, folder, env, calls, opts, where: places(env) };
}
const config = (w) => JSON.parse(readFileSync(w.where.config, 'utf8'));
const plist = (w) => readFileSync(join(w.where.app, 'Contents', 'Info.plist'), 'utf8');
const data = (w) => readdirSync(join(w.folder, 'data'), { recursive: true }).map((n) => [n, readFileSync(join(w.folder, 'data', n), 'utf8')]);
const error = (code) => Object.assign(new Error(code), { code });

test('make puts the app and its settings in place, data untouched', async (t) => {
  const w = world(t);
  const before = data(w);
  assert.deepEqual(await make(w.opts), { ok: true, reason: '' });
  assert.match(plist(w), /<string>io\.ownbuddy\.app\.test<\/string>/);
  assert.match(plist(w), new RegExp(`<key>OwnbuddyStamp</key>\\s*<string>${sourceStamp({ test: true })}</string>`));
  assert.match(plist(w), /<string>9\.8\.7<\/string>/);
  assert.doesNotMatch(plist(w), /\{\{/);
  assert.deepEqual({ ...config(w), folder: undefined }, { v: 1, folder: undefined, node: process.execPath, port: 3177, earlierUse: true });
  assert.ok(config(w).folder.endsWith('/copy'));
  if (process.platform !== 'win32') assert.equal(statSync(w.where.config).mode & 0o777, 0o600);
  const compile = w.calls.find((c) => c[0] === 'xcrun');
  assert.ok(compile.includes('arm64-apple-macosx13.0') && compile.includes('OWNBUDDY_TEST'));
  assert.ok(w.calls.some((c) => c[0] === 'codesign' && c.includes('runtime')));
  assert.deepEqual(readdirSync(w.where.support).sort(), ['make.log']);
  assert.deepEqual(data(w), before);
  assert.equal(status(w.opts).state, 'ready');
});

test('a saved data folder is kept, and the first set-up is marked', async (t) => {
  const w = world(t);
  w.env.LIFE_OPS_DATA_DIR = '/made/up/data';
  await make({ ...w.opts, firstSetup: true });
  assert.equal(config(w).dataDir, '/made/up/data');
  assert.equal(config(w).earlierUse, false);
});

test('making the app again keeps a saved earlierUse, both ways', async (t) => {
  for (const firstSetup of [true, false]) {
    const w = world(t);
    await make({ ...w.opts, firstSetup });
    await make({ ...w.opts, firstSetup: !firstSetup });
    assert.equal(config(w).earlierUse, !firstSetup);
    const other = join(w.root, 'other copy'); // "Make it open this copy" keeps it too
    mkdirSync(other);
    await make({ ...w.opts, folder: other, firstSetup: !firstSetup });
    assert.equal(config(w).earlierUse, !firstSetup);
  }
});

test('every reason code', async (t) => {
  const cases = [
    ['platform', { platform: 'linux' }],
    ['old-macos', { sw_vers: { stdout: '12.7\n' } }],
    ['tools', { fail: { 'xcode-select': error(2) } }],
    ['disk', { freeBytes: () => 100 * 1024 * 1024 }],
    ['disk', { fail: { xcrun: error('ENOSPC') } }],
    ['disk', { fail: { xcrun: Object.assign(error(1), { stderr: 'error: No space left on device' }) } }],
    ['no-write', { fail: { xcrun: error('EPERM') } }],
    ['slow', { fail: { xcrun: Object.assign(error(null), { killed: true }) } }],
    ['slow', { deadlineMs: -1 }],
    ['failed', { fail: { codesign: error(1) } }],
  ];
  for (const [reason, set] of cases) {
    const w = world(t, { fail: set.fail });
    const exec = set.sw_vers ? async (f, a) => (f.endsWith('sw_vers') ? set.sw_vers : w.opts.exec(f, a)) : w.opts.exec;
    assert.deepEqual(await make({ ...w.opts, exec, platform: set.platform ?? 'darwin', freeBytes: set.freeBytes, deadlineMs: set.deadlineMs }), { ok: false, reason });
    assert.equal(existsSync(w.where.app), false, reason);
    assert.equal(existsSync(join(w.where.support, 'making')), false, reason);
  }
});

test('a folder that may not be written is no-write', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const w = world(t);
  mkdirSync(w.where.applications, { recursive: true });
  chmodSync(w.where.applications, 0o500);
  try { assert.deepEqual(await make(w.opts), { ok: false, reason: 'no-write' }); } finally { chmodSync(w.where.applications, 0o700); }
});

test('something else with the name is never replaced or removed', async (t) => {
  const foreign = [
    (w) => { mkdirSync(join(w.where.app, 'Contents'), { recursive: true }); writeFileSync(join(w.where.app, 'Contents', 'Info.plist'), '<key>CFBundleIdentifier</key><string>com.example.other</string>'); },
    (w) => { mkdirSync(w.where.app, { recursive: true }); writeFileSync(join(w.where.app, 'keep'), 'x'); },
    (w) => { mkdirSync(w.where.applications, { recursive: true }); writeFileSync(w.where.app, 'a file'); },
    (w) => { // a link to an app of ours is still not ours
      const real = join(w.root, 'real.app', 'Contents');
      mkdirSync(real, { recursive: true });
      writeFileSync(join(real, 'Info.plist'), `<key>CFBundleIdentifier</key><string>${w.where.bundleId}</string>`);
      mkdirSync(w.where.applications, { recursive: true });
      symlinkSync(join(w.root, 'real.app'), w.where.app);
    },
  ];
  for (const put of foreign) {
    const w = world(t);
    put(w);
    const look = () => JSON.stringify(readdirSync(w.where.applications, { recursive: true, withFileTypes: true }).map((e) => [e.name, e.isSymbolicLink()]));
    const before = look();
    assert.deepEqual(await make(w.opts), { ok: false, reason: 'name-taken' });
    assert.deepEqual(await remove(w.opts), { ok: false, reason: 'name-taken' });
    assert.equal(status(w.opts).state, 'name-taken');
    assert.equal(look(), before);
  }
});

test('when the new app cannot be put in place, the old one is back', async (t) => {
  const w = world(t);
  await make(w.opts);
  writeFileSync(join(w.where.app, 'mine'), 'old');
  const rename = (from, to) => { if (from.includes('draft-')) throw error('EPERM'); renameSync(from, to); };
  assert.deepEqual(await make({ ...w.opts, rename }), { ok: false, reason: 'no-write' });
  assert.equal(readFileSync(join(w.where.app, 'mine'), 'utf8'), 'old');
  assert.deepEqual(readdirSync(w.where.support).sort(), ['make.log']);
});

test('lock: a live maker answers busy, a dead one is taken over', async (t) => {
  const w = world(t);
  const lock = join(w.where.support, 'making');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(process.pid));
  assert.deepEqual(await make(w.opts), { ok: false, reason: 'busy' });
  assert.deepEqual(await remove(w.opts), { ok: false, reason: 'busy' });
  writeFileSync(join(lock, 'pid'), '999999999');
  assert.deepEqual(await make(w.opts), { ok: true, reason: '' });
  assert.equal(existsSync(lock), false);
});

test('lock: an old one is dead although its pid lives (taken by another program after a power cut)', async (t) => {
  const w = world(t);
  const lock = join(w.where.support, 'making');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(process.pid));
  const old = new Date(Date.now() - 10 * 60000);
  utimesSync(lock, old, old);
  assert.deepEqual(await make(w.opts), { ok: true, reason: '' });
});

test('a failure before the compile step is written to the maker log with its step', async (t) => {
  const w = world(t);
  const exec = async (file, args) => {
    if (file.endsWith('sw_vers')) throw Object.assign(new Error('made-up trouble'), { code: 1 });
    return w.opts.exec(file, args);
  };
  assert.deepEqual(await make({ ...w.opts, exec }), { ok: false, reason: 'failed' });
  assert.match(readFileSync(join(w.where.support, 'make.log'), 'utf8'), /^sw_vers: made-up trouble$/m);
  const full = () => { throw new Error('no space figure'); };
  assert.deepEqual(await make({ ...w.opts, freeBytes: full }), { ok: false, reason: 'failed' });
  assert.match(readFileSync(join(w.where.support, 'make.log'), 'utf8'), /^look at what is there: no space figure$/m);
});

test('something else that takes the old app\'s place while it is being moved is put back', async (t) => {
  const w = world(t);
  await make(w.opts);
  let swapped = false;
  const rename = (from, to) => {
    if (!swapped && from === w.where.app) { // between the last look and the move
      swapped = true;
      rmSync(from, { recursive: true });
      mkdirSync(from);
      writeFileSync(join(from, 'keep'), 'theirs');
    }
    renameSync(from, to);
  };
  assert.deepEqual(await make({ ...w.opts, rename }), { ok: false, reason: 'name-taken' });
  assert.equal(readFileSync(join(w.where.app, 'keep'), 'utf8'), 'theirs');
  assert.deepEqual(readdirSync(w.where.support).sort(), ['make.log']);
});

test('another copy: status says so, make points the app here without building again', async (t) => {
  const w = world(t);
  await make(w.opts);
  const other = join(w.root, 'other copy');
  mkdirSync(other);
  assert.deepEqual(status({ ...w.opts, folder: other }), { state: 'other-copy', app: w.where.app, folderName: 'copy' });
  w.calls.length = 0;
  assert.deepEqual(await make({ ...w.opts, folder: other }), { ok: true, reason: '' });
  assert.equal(w.calls.some((c) => c[0] === 'xcrun'), false);
  assert.ok(config(w).folder.endsWith('/other copy'));
});

test('stamp: the same for the same source, changed by a change, and an older app is "newer"', async (t) => {
  const w = world(t);
  const src = join(w.root, 'src');
  mkdirSync(src);
  for (const name of readdirSync(SOURCE_DIR)) writeFileSync(join(src, name), readFileSync(join(SOURCE_DIR, name)));
  const first = sourceStamp({ srcDir: src, test: true });
  assert.equal(sourceStamp({ srcDir: src, test: true }), first);
  assert.notEqual(sourceStamp({ srcDir: src, test: false }), first);
  await make({ ...w.opts, srcDir: src });
  writeFileSync(join(src, 'Rules.swift'), '// changed\n');
  assert.notEqual(sourceStamp({ srcDir: src, test: true }), first);
  assert.equal(status({ ...w.opts, srcDir: src }).state, 'newer');
});

test('remove takes the app and its settings, never the data', async (t) => {
  const w = world(t);
  await make(w.opts);
  const before = data(w);
  assert.deepEqual(await remove(w.opts), { ok: true, reason: '' });
  assert.equal(existsSync(w.where.app), false);
  assert.equal(existsSync(w.where.config), false);
  assert.deepEqual(data(w), before);
  assert.equal(status(w.opts).state, 'none');
  assert.deepEqual(await remove(w.opts), { ok: true, reason: '' });
});

test('open and tools use fixed programs', async (t) => {
  const w = world(t);
  assert.deepEqual(await openApp(w.opts), { ok: false, reason: 'not-opened' });
  await make(w.opts);
  w.calls.length = 0;
  assert.deepEqual(await openApp(w.opts), { ok: true, reason: '' });
  assert.deepEqual(await tools(w.opts), { ok: true, reason: '' });
  assert.deepEqual(w.calls, [['open', w.where.app], ['xcode-select', '--install']]);
});

test('the test folder must be inside the temporary folder, and a test without it is refused', async (t) => {
  assert.throws(() => places({ OWNBUDDY_MAC_APP_DIR: join(homedir(), 'nope') }), /temporary folder/);
  assert.throws(() => places({ OWNBUDDY_MAC_APP_DIR: tmpdir() }), /temporary folder/);
  const normal = places({ HOME: '/made/up' });
  assert.equal(normal.app, '/made/up/Applications/Ownbuddy.app');
  assert.equal(normal.config, '/made/up/Library/Application Support/Ownbuddy/mac-app.json');
  assert.equal(normal.bundleId, 'io.ownbuddy.app');
  const w = world(t);
  for (const run of [make, remove, openApp]) await assert.rejects(run({ ...w.opts, env: { HOME: join(w.root, 'home') } }), /test/);
  assert.equal(w.calls.length, 0);
});

test('Swift files are 300 lines or less and name no outside address', () => {
  for (const name of readdirSync(SOURCE_DIR).filter((n) => n.endsWith('.swift'))) {
    const text = readFileSync(join(SOURCE_DIR, name), 'utf8');
    assert.ok(text.split('\n').length <= 301, `${name} is too long`);
    for (const [, host] of text.matchAll(/https?:\/\/([^/"'\s:\\)]+)/g)) assert.ok(['127.0.0.1', 'localhost', 'nodejs.org'].includes(host), `${name}: ${host}`);
  }
});
