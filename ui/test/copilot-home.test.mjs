// Ownbuddy's Copilot folders and the finding of the program, with made-up files in temp folders. Never the real copilot,
// never the real ~/Library/Application Support/Ownbuddy or ~/.copilot, never a sign in.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkSignature, findCopilot, isCopilotProgram, parseVersion, SIGNER, signedOnce, versionState } from '../src/run/copilot-find.mjs';
import { hasSignIn, keepSignIn, makeRunFolder, ownCopilotFolder, removeRunFolder, signOut, sweepRunFolders } from '../src/run/copilot-home.mjs';
import * as words from '../src/run/providers/copilot-words.mjs';
import { ownFolder } from '../src/run/codex-home.mjs';

const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const fresh = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'copilot-test-'))); made.push(d); return d; };
const put = (file, text = 'made-up', mode = 0o600) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); chmodSync(file, mode); return file; };
const mode = (p) => lstatSync(p).mode & 0o777;
const TOKEN = '{"token":"MADE-UP-TOKEN"}';
const PKG = '@github/copilot-darwin-arm64';

function npm(prefix, version, { name = PKG, nested = true } = {}) {
  const dir = join(prefix, 'lib', 'node_modules', ...(nested ? ['@github', 'copilot', 'node_modules'] : []), '@github', 'copilot-darwin-arm64');
  put(join(dir, 'package.json'), JSON.stringify({ name, version }));
  return put(join(dir, 'copilot'), '#!/bin/sh\n', 0o755);
}
const brew = (root, version) => put(join(root, 'Caskroom', 'copilot-cli', version, 'copilot'), '#!/bin/sh\n', 0o755);
const look = (home, more = {}) => findCopilot({ home, arch: 'arm64', prefixes: [], brews: [], ...more });

test('finds the npm program under nvm, both package places, and never a script on PATH', () => {
  const home = fresh();
  const program = npm(join(home, '.nvm', 'versions', 'node', 'v24.0.0'), '1.0.128');
  const found = findCopilot({ home, arch: 'arm64', brews: [] });
  assert.deepEqual([found.path, found.version, found.state], [program, '1.0.128', 'ok']);
  const other = fresh();
  const flat = npm(join(other, 'p'), '1.0.130', { nested: false });
  assert.equal(look(other, { prefixes: [join(other, 'p')] }).path, flat);
  put(join(other, '.local', 'bin', 'copilot'), '#!/bin/sh\n', 0o755);
  assert.equal(look(other).path, null);
});

test('finds Homebrew, and of several versions the newest counts', () => {
  const home = fresh();
  const cask = brew(join(home, 'brew'), '1.0.129');
  assert.deepEqual(look(home, { brews: [join(home, 'brew')] }), { path: cask, source: 'found', version: '1.0.129', state: 'ok' });
  npm(join(home, 'a'), '1.0.128');
  const newest = npm(join(home, 'b'), '1.0.200');
  assert.equal(look(home, { prefixes: [join(home, 'a'), join(home, 'b')], brews: [join(home, 'brew')] }).path, newest);
});

test('a wrong package name, a version folder that is no version, or a program that cannot run is not found', () => {
  const home = fresh();
  npm(join(home, 'a'), '1.0.128', { name: '@made-up/copilot-darwin-arm64' });
  brew(join(home, 'brew'), 'latest');
  chmodSync(npm(join(home, 'b'), '1.0.128'), 0o644);
  assert.deepEqual(look(home, { prefixes: [join(home, 'a'), join(home, 'b')], brews: [join(home, 'brew')] }), { path: null, source: 'none' });
});

test('only 1.0.x from 1.0.128 is accepted', () => {
  for (const [v, state] of [['1.0.127', 'old'], ['0.9.999', 'old'], ['1.0.128', 'ok'], ['1.0.999', 'ok'], ['1.1.0', 'new'], ['2.0.0', 'new'], ['', 'old']]) assert.equal(versionState(v), state, v);
  assert.equal(parseVersion('GitHub Copilot CLI 1.0.128.\nRun copilot update\n'), '1.0.128');
  assert.equal(parseVersion('no version'), '');
  const home = fresh();
  npm(join(home, 'a'), '1.0.127');
  assert.equal(look(home, { prefixes: [join(home, 'a')] }).state, 'old');
});

test('a program outside the temp folder does not count while tests run', () => {
  const home = fresh();
  const outside = join(home, 'a', 'lib', 'node_modules', '@github');
  mkdirSync(outside, { recursive: true });
  symlinkSync(process.execPath, join(put(join(outside, 'copilot-darwin-arm64', 'package.json'), JSON.stringify({ name: PKG, version: '1.0.128' })), '..', 'copilot'));
  assert.equal(look(home, { prefixes: [join(home, 'a')] }).path, null);
});

test('the signature rule names the identifier and GitHub, and is asked again only when the file changes', () => {
  assert.equal(SIGNER, 'anchor apple generic and identifier "copilot" and certificate leaf[subject.OU] = "VEKTX9H2N7"');
  const program = put(join(fresh(), 'copilot'), 'one', 0o755);
  let asked = 0;
  const signed = signedOnce(() => { asked += 1; });
  signed(program); signed(program);
  assert.equal(asked, 1);
  writeFileSync(program, 'changed');
  signed(program);
  assert.equal(asked, 2);
  assert.throws(() => signedOnce(() => { throw new Error('x'); })(program), { message: words.UNSIGNED });
});

test('the real codesign refuses an unsigned program', { skip: process.platform !== 'darwin' }, () => {
  assert.throws(() => checkSignature(put(join(fresh(), 'copilot'), '#!/bin/sh\n', 0o755)));
});

test('a run folder is new, for this user only, with its parts and Ownbuddy settings', () => {
  const temp = fresh();
  const run = makeRunFolder({ temp });
  assert.match(run.root.slice(temp.length + 1), new RegExp(`^ownbuddy-copilot-${process.pid}-[A-Za-z0-9]{6}$`));
  for (const d of [run.root, run.home, run.cache, run.tmp, run.work, run.own]) assert.equal(mode(d), 0o700, d);
  assert.deepEqual(readdirSync(run.work), []);
  assert.deepEqual(JSON.parse(readFileSync(join(run.home, 'settings.json'), 'utf8')), { storeTokenPlaintext: true, memory: false, autoUpdate: false });
  assert.equal(existsSync(join(run.home, 'config.json')), false);
  removeRunFolder(run.root);
  assert.equal(existsSync(run.root), false);
  assert.throws(() => makeRunFolder({ temp, free: () => 999_999_999 }), { message: words.NO_SPACE });
  assert.deepEqual(readdirSync(temp), []);
});

// A home with a sign in made the way Ownbuddy makes it. asked: what was run to leave the folder out of Time Machine.
function signedIn(temp = fresh()) {
  const home = fresh();
  const login = makeRunFolder({ temp });
  put(join(login.home, 'config.json'), TOKEN, 0o644);
  const asked = [];
  keepSignIn(home, login.home, { platform: 'darwin', ask: (program, args) => { asked.push([program, args[0], args.at(-1), existsSync(join(args.at(-1), 'config.json'))]); return '[Excluded]  made-up\n'; } });
  removeRunFolder(login.root);
  const own = join(home, 'Library', 'Application Support', 'Ownbuddy', 'copilot');
  return { home, own, file: join(own, 'config.json'), asked, temp };
}

test('the sign in is copied in as 0600 in a 0700 folder that Time Machine leaves out', () => {
  const { home, own, file, asked } = signedIn();
  assert.equal(readFileSync(file, 'utf8'), TOKEN);
  assert.deepEqual([mode(own), mode(file)], [0o700, 0o600]);
  assert.deepEqual(readdirSync(own), ['config.json']);
  assert.deepEqual(asked, [['/usr/bin/xattr', '-wx', own, false], ['/usr/bin/tmutil', 'isexcluded', own, false]]); // before the file is there
  assert.equal(hasSignIn(home), true);
  const run = makeRunFolder({ temp: fresh(), signInOf: home });
  assert.equal(readFileSync(join(run.home, 'config.json'), 'utf8'), TOKEN);
  assert.equal(mode(join(run.home, 'config.json')), 0o600);
});

test('without the Time Machine exclusion no sign in is kept', () => {
  const home = fresh();
  const from = fresh();
  put(join(from, 'config.json'), TOKEN);
  assert.throws(() => keepSignIn(home, from, { platform: 'darwin', ask: () => { throw new Error('refused'); } }), { message: words.NOT_EXCLUDED });
  assert.equal(hasSignIn(home), false);
  assert.throws(() => keepSignIn(home, from, { platform: 'darwin', ask: () => '[Included]  made-up\n' }), { message: words.NOT_EXCLUDED });
  assert.equal(hasSignIn(home), false);
  keepSignIn(home, from, { platform: 'linux', ask: () => assert.fail('nothing to ask there') });
  assert.equal(hasSignIn(home), true);
});

test('the real Time Machine tool sees the folder as left out', { skip: process.platform !== 'darwin' }, (t) => {
  const home = fresh();
  const from = fresh();
  put(join(from, 'config.json'), TOKEN);
  if (spawnSync('/usr/bin/tmutil', ['isexcluded', home]).status !== 0) return t.skip('tmutil cannot be used here');
  keepSignIn(home, from);
  const said = spawnSync('/usr/bin/tmutil', ['isexcluded', ownCopilotFolder(home)], { encoding: 'utf8' }).stdout;
  assert.match(said, /\[Excluded\]/);
});

test('links and another owner are refused', () => {
  const elsewhere = fresh();
  const home = fresh();
  mkdirSync(join(home, 'Library', 'Application Support', 'Ownbuddy'), { recursive: true });
  symlinkSync(elsewhere, join(home, 'Library', 'Application Support', 'Ownbuddy', 'copilot'));
  assert.throws(() => ownCopilotFolder(home), { message: words.NOT_SAFE });
  put(join(elsewhere, 'config.json'), TOKEN);
  assert.equal(hasSignIn(home), false);
  assert.throws(() => signOut(home, { temp: fresh() }), { message: words.NOT_SAFE });
  assert.equal(existsSync(join(elsewhere, 'config.json')), true);

  const from = fresh();
  symlinkSync(join(elsewhere, 'config.json'), join(from, 'config.json'));
  assert.throws(() => keepSignIn(fresh(), from, { platform: 'linux' }), { message: words.NOT_SAFE });

  const done = signedIn();
  rmSync(done.file);
  symlinkSync(join(elsewhere, 'config.json'), done.file);
  assert.equal(hasSignIn(done.home), false);
  assert.equal(existsSync(join(makeRunFolder({ temp: fresh(), signInOf: done.home }).home, 'config.json')), false);

  const mine = signedIn();
  const uid = process.getuid;
  process.getuid = () => uid() + 1;
  try {
    assert.throws(() => ownCopilotFolder(mine.home), { message: words.NOT_SAFE });
    assert.equal(hasSignIn(mine.home), false);
  } finally { process.getuid = uid; }
});

test('sign out removes only the sign in file, and sweeps', () => {
  const s = signedIn();
  put(join(s.own, 'other.txt'));
  const left = join(s.temp, 'ownbuddy-copilot-999999999-abc123');
  mkdirSync(left);
  signOut(s.home, { temp: s.temp, ask: () => '' });
  assert.deepEqual(readdirSync(s.own), ['other.txt']);
  assert.equal(hasSignIn(s.home), false);
  assert.equal(existsSync(left), false);
  const nothing = fresh();
  signOut(nothing, { temp: fresh() });
  assert.deepEqual(readdirSync(nothing), []); // makes nothing
});

test('the Codex folder is as before', () => {
  const home = fresh();
  assert.equal(ownFolder(home), join(home, 'Library', 'Application Support', 'Ownbuddy', 'codex'));
});

test('the sweep removes folders of a dead process or an hour old, keeps a live one, touches nothing else', () => {
  const temp = fresh();
  const folder = (name) => { const d = join(temp, name); put(join(d, 'home', 'config.json'), TOKEN); return d; };
  const dead = folder('ownbuddy-copilot-999999999-abc123');
  const live = folder(`ownbuddy-copilot-${process.pid}-abc123`);
  const old = folder(`ownbuddy-copilot-${process.pid}-old123`);
  const before = new Date(Date.now() - 2 * 60 * 60 * 1000);
  utimesSync(old, before, before);
  utimesSync(live, new Date(), new Date()); // by the clock of the test, which can be moved ahead
  const others = ['ownbuddy-codex-999999999-abc123', 'ownbuddy-copilot-abc123', 'ownbuddy-copilot-999999999-abc123-more'].map(folder);
  const target = fresh();
  put(join(target, 'kept.txt'));
  const link = join(temp, 'ownbuddy-copilot-999999999-link12');
  symlinkSync(target, link);
  sweepRunFolders({ temp, platform: 'linux' });
  assert.deepEqual([dead, old].map((d) => existsSync(d)), [false, false]);
  for (const d of [live, ...others, link, join(target, 'kept.txt')]) assert.equal(existsSync(d), true, d);
  sweepRunFolders({ temp: join(temp, 'not-there') }); // never throws
});

test('before a folder is removed, the Copilot still running from it is ended, by program and folder', () => {
  const temp = fresh();
  const left = join(temp, 'ownbuddy-copilot-999999999-abc123');
  mkdirSync(join(left, 'work'), { recursive: true });
  const copilot = `/made/up/lib/node_modules/${PKG}/copilot`;
  const running = { 101: [`${left}/work`, copilot], 102: [`${left}/work`, '/bin/sleep'], 103: ['/made/up/elsewhere', copilot], 104: [left, '/made/up/Caskroom/copilot-cli/1.0.128/copilot'], [process.pid]: [left, copilot] };
  const ask = (program, args) => {
    assert.equal(program, '/usr/sbin/lsof');
    if (args.includes('cwd')) return Object.entries(running).map(([pid, [cwd]]) => `p${pid}\nfcwd\nn${cwd}\n`).join('');
    const pid = args[args.indexOf('-p') + 1];
    return `p${pid}\nftxt\nn${running[pid][1]}\nftxt\nn/usr/lib/dyld\n`;
  };
  const ended = [];
  sweepRunFolders({ temp, platform: 'darwin', ask, kill: (pid, signal) => { assert.equal(existsSync(left), true); ended.push([pid, signal]); } });
  assert.deepEqual(ended, [[101, 'SIGKILL'], [104, 'SIGKILL']]);
  assert.equal(existsSync(left), false);
});

test('when the running programs cannot be listed, the folder waits for the next sweep', () => {
  const temp = fresh();
  const left = join(temp, 'ownbuddy-copilot-999999999-abc123');
  mkdirSync(left);
  sweepRunFolders({ temp, platform: 'darwin', ask: () => { throw new Error('timed out'); } });
  assert.equal(existsSync(left), true);
  sweepRunFolders({ temp, platform: 'darwin', ask: () => { throw Object.assign(new Error('refused'), { status: 1, out: 'p1\nfcwd\nn/\n' }); } });
  assert.equal(existsSync(left), false);
});

test('the real lsof finds and ends a made-up program left in a run folder', { skip: process.platform !== 'darwin' }, async (t) => {
  if (spawnSync('/usr/sbin/lsof', ['-a', '-p', String(process.pid), '-d', 'cwd', '-Fn']).status !== 0) return t.skip('lsof cannot be used here');
  const temp = fresh();
  const work = join(temp, 'ownbuddy-copilot-999999999-abc123', 'work');
  mkdirSync(work, { recursive: true });
  const child = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { cwd: work, stdio: ['ignore', 'pipe', 'ignore'] });
  const closed = new Promise((ok) => child.once('close', (code, signal) => ok(signal)));
  try {
    await new Promise((ok) => child.stdout.once('data', ok));
    sweepRunFolders({ temp, isProgram: (p) => p === realpathSync(process.execPath) });
    assert.equal(await Promise.race([closed, new Promise((ok) => setTimeout(ok, 5000, 'still running').unref())]), 'SIGKILL');
  } finally { child.kill('SIGKILL'); }
});

test('program paths of Copilot, and nothing else', () => {
  assert.equal(isCopilotProgram('/a/lib/node_modules/@github/copilot-darwin-x64/copilot'), true);
  assert.equal(isCopilotProgram('/opt/homebrew/Caskroom/copilot-cli/1.0.129/copilot'), true);
  for (const p of ['/usr/local/bin/copilot', '/a/@github/copilot-darwin-arm64/copilot-helper', '/bin/sleep']) assert.equal(isCopilotProgram(p), false, p);
});
