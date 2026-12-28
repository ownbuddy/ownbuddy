// "Turn on updates" for a ZIP copy. A made-up origin on this computer and a ZIP made by `git archive`, which fills
// export-subst the way GitHub does. Nothing reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, zipVersion, zipNotice, check, update, undo, preflight, REPOSITORY } from './update.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const g = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function world() {
  const base = mkdtempSync(join(tmpdir(), 'lo-zip-'));
  const origin = join(base, 'origin.git');
  const seed = join(base, 'seed');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', seed]);
  mkdirSync(join(seed, 'scripts', 'update'), { recursive: true });
  for (const f of ['.gitattributes', 'scripts/update/zip-version.txt']) cpSync(join(REPO, f), join(seed, f)); // the shipped files
  writeFileSync(join(seed, '.gitignore'), 'data/\nproject/\n');
  writeFileSync(join(seed, 'app.txt'), 'v1');
  writeFileSync(join(seed, 'version.txt'), '0.1.0\n');
  writeFileSync(join(seed, 'start.command'), '#!/bin/sh\n', { mode: 0o755 });
  g(seed, 'add', '-A'); g(seed, 'commit', '-q', '-m', 'first');
  g(seed, 'remote', 'add', 'origin', origin);
  g(seed, 'tag', 'ownbuddy-v0.1.0');
  g(seed, 'push', '-q', 'origin', 'main', 'ownbuddy-v0.1.0');
  const zip = (name, ref = 'main') => {
    const root = join(base, name);
    execFileSync('git', ['-C', seed, 'archive', '--format=zip', `--output=${root}.zip`, ref]);
    execFileSync('unzip', ['-q', `${root}.zip`, '-d', root]);
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', 'reminders.md'), '- [ ] 2026-12-30 made-up reminder\n');
    mkdirSync(join(root, 'project'));
    writeFileSync(join(root, 'project', 'notes.md'), 'made up\n');
    return root;
  };
  // more: a change on main; with a version it is published too.
  const more = (text, version) => {
    writeFileSync(join(seed, 'app.txt'), text); if (version) writeFileSync(join(seed, 'version.txt'), `${version}\n`);
    g(seed, 'commit', '-qam', `feat: ${text}`); g(seed, 'push', '-q', 'origin', 'main');
    if (version) { g(seed, 'tag', `ownbuddy-v${version}`); g(seed, 'push', '-q', 'origin', `ownbuddy-v${version}`); }
  };
  return { base, origin, seed, zip, more, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
// Every file of the folder (not .git) with its bytes, time and mode.
function snapshot(root, dir = root, out = {}) {
  for (const name of readdirSync(dir)) {
    if (name === '.git') continue;
    const full = join(dir, name);
    const st = lstatSync(full);
    if (st.isDirectory()) snapshot(root, full, out);
    else out[full.slice(root.length)] = `${st.mode}|${st.mtimeMs}|${readFileSync(full, 'base64')}`;
  }
  return out;
}
const leftovers = (root) => readdirSync(root).filter((n) => n.startsWith('.git-connecting'));
const private_ = (all) => Object.fromEntries(Object.entries(all).filter(([k]) => /^\/(data|project)\//.test(k)));

test('the address is fixed, and a git copy has no ZIP version', () => {
  assert.equal(REPOSITORY, 'https://github.com/ownbuddy/ownbuddy');
  assert.equal(zipVersion(REPO), '');
});

test('a ZIP copy: connect, update to a newer version, undo; the personal folders stay byte for byte', () => {
  const w = world();
  try {
    const root = w.zip('copy');
    const id = g(w.seed, 'rev-parse', 'HEAD');
    assert.equal(zipVersion(root), id, 'git archive wrote the version into the file');
    const before = snapshot(root);
    w.more('v2', '0.2.0');
    w.more('v3'); // merged, not published
    const r = connect({ root, remote: w.origin });
    assert.deepEqual([r.ok, r.reason, r.changed], [true, 'Updates are on.', []]);
    assert.equal(g(root, 'rev-parse', 'HEAD'), id);
    assert.equal(g(root, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
    assert.equal(g(root, 'status', '--porcelain', '--untracked-files=no'), '');
    assert.deepEqual(preflight({ root }), []);
    assert.equal(zipVersion(root), '');
    assert.deepEqual(leftovers(root), []);
    const after = snapshot(root);
    const marker = '/scripts/update/zip-version.txt';
    delete before[marker]; delete after[marker];
    assert.deepEqual(after, before, 'no other file was touched');
    const personal = private_(after);
    const dataDir = join(w.base, 'state');
    assert.equal(check({ root, dataDir }).behind, 1);
    assert.equal(update({ root, dataDir, run: () => {} }).ok, true);
    assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'v2');
    assert.equal(undo({ root, dataDir, run: () => {} }).ok, true);
    assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'v1');
    assert.deepEqual(private_(snapshot(root)), personal);
    assert.equal(connect({ root, remote: w.origin }).code, 'already');
  } finally { w.cleanup(); }
});

test('files that differ are named and left as they are', () => {
  const w = world();
  try {
    const root = w.zip('copy');
    appendFileSync(join(root, 'app.txt'), ' my edit');
    const r = connect({ root, remote: w.origin });
    assert.equal(r.ok, true);
    assert.deepEqual(r.changed, ['app.txt']);
    assert.match(r.reason, /One file differs from that version and was left as it is: app\.txt/);
    assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'v1 my edit');
    assert.deepEqual(preflight({ root }).map((p) => p.code), ['changed']);
  } finally { w.cleanup(); }
});

test('refusals change nothing and leave no git folder behind', () => {
  const w = world();
  try {
    const refused = (root, code, opts = {}) => {
      const before = snapshot(root);
      const r = connect({ root, remote: w.origin, ...opts });
      assert.deepEqual([r.ok, r.code], [false, code], r.reason);
      assert.deepEqual(snapshot(root), before, code);
      assert.deepEqual(leftovers(root), [], code);
      assert.equal(existsSync(join(root, '.git')), false, code);
      return r;
    };
    const root = w.zip('copy');
    refused(root, 'offline', { remote: join(w.base, 'missing.git') });
    assert.match(refused(root, 'nogit', { gitProgram: join(w.base, 'no-git-here') }).reason, /Start Ownbuddy/);
    for (const text of ['$Format:%H$\n', 'abc123\n', `${'g'.repeat(40)}\n`, '--upload-pack=x\n']) {
      writeFileSync(join(root, 'scripts', 'update', 'zip-version.txt'), text);
      assert.equal(zipVersion(root), '');
      refused(root, 'noid');
    }
    rmSync(join(root, 'scripts', 'update', 'zip-version.txt'));
    refused(root, 'noid');
    assert.match(check({ root, dataDir: join(w.base, 'no-id-data') }).reason, /Download a new ZIP/);
    g(w.seed, 'checkout', '-q', '-b', 'side');
    writeFileSync(join(w.seed, 'app.txt'), 'side work'); g(w.seed, 'commit', '-qam', 'side'); g(w.seed, 'push', '-q', 'origin', 'side');
    refused(w.zip('from-side', 'side'), 'notmain');
    const outer = join(w.base, 'outer');
    execFileSync('git', ['init', '-q', outer]);
    const inner = w.zip('outer/inner');
    assert.equal(zipVersion(inner), '');
    refused(inner, 'inside');
    // the outer repository has a newer version waiting: neither check nor update may touch it
    g(outer, 'remote', 'add', 'origin', w.origin); g(outer, 'fetch', '-q', 'origin'); g(outer, 'checkout', '-q', '-B', 'main', 'origin/main~0');
    const head = g(outer, 'rev-parse', 'HEAD');
    g(w.seed, 'checkout', '-q', 'main'); writeFileSync(join(w.seed, 'app.txt'), 'newer'); g(w.seed, 'commit', '-qam', 'newer'); g(w.seed, 'push', '-q', 'origin', 'main');
    const own = join(w.base, 'own-data');
    const c = check({ root: inner, dataDir: own });
    assert.deepEqual([c.ok, c.behind], [false, 0]); assert.match(c.reason, /inside another git folder/);
    const u = update({ root: inner, dataDir: own, run: () => { throw new Error('must not install'); } });
    assert.equal(u.ok, false); assert.match(u.reason, /inside another git folder/);
    assert.equal(g(outer, 'rev-parse', 'HEAD'), head);
    g(outer, 'remote', 'remove', 'origin');
    assert.equal(g(outer, 'remote'), '', 'the other repository was not touched');
  } finally { w.cleanup(); }
});

test('an existing git folder is never removed; Home is told once for each version', () => {
  const w = world();
  try {
    const root = w.zip('copy');
    const dataDir = join(w.base, 'state');
    assert.equal(zipNotice({ root, dataDir }), true);
    assert.equal(zipNotice({ root, dataDir }), false);
    w.more('v2');
    assert.equal(zipNotice({ root: w.zip('newer'), dataDir }), true);
    writeFileSync(join(dataDir, 'ui-state', 'update-zip.json'), 'null');
    assert.equal(zipNotice({ root, dataDir }), true, 'a damaged file does not stop Home');
    writeFileSync(join(root, '.git'), 'gitdir: elsewhere\n');
    assert.equal(connect({ root, remote: w.origin }).code, 'already');
    assert.equal(readFileSync(join(root, '.git'), 'utf8'), 'gitdir: elsewhere\n');
    assert.equal(zipNotice({ root, dataDir: join(w.base, 'other-state') }), false);
  } finally { w.cleanup(); }
});

test('a shortcut in place of scripts, scripts/update or the version file is refused before anything is made', () => {
  const w = world();
  try {
    for (const [i, part] of ['scripts', 'scripts/update', 'scripts/update/zip-version.txt'].entries()) {
      const root = w.zip(`copy${i}`);
      const elsewhere = join(w.base, `elsewhere${i}`);
      renameSync(join(root, part), elsewhere);
      symlinkSync(elsewhere, join(root, part));
      const r = connect({ root, remote: w.origin });
      assert.deepEqual([r.ok, r.code], [false, 'link'], part);
      assert.match(r.reason, /shortcut to another place/);
      assert.equal(existsSync(join(root, '.git')), false, part);
      assert.deepEqual(leftovers(root), [], part);
    }
  } finally { w.cleanup(); }
});

test('inherited GIT_ variables cannot point connect or the update at another repository', () => {
  const w = world();
  const other = join(w.base, 'other');
  const names = { GIT_DIR: join(other, '.git'), GIT_COMMON_DIR: join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, 'index'), GIT_OBJECT_DIRECTORY: join(other, 'objects') };
  const had = Object.fromEntries(Object.keys(names).map((k) => [k, process.env[k]]));
  try {
    const root = w.zip('copy');
    execFileSync('git', ['init', '-q', '-b', 'main', other]);
    const before = snapshot(other);
    const config = readFileSync(join(other, '.git', 'config'), 'utf8');
    w.more('v2', '0.2.0');
    Object.assign(process.env, names);
    assert.equal(connect({ root, remote: w.origin }).ok, true);
    const dataDir = join(w.base, 'state');
    assert.equal(check({ root, dataDir }).behind, 1);
    assert.equal(update({ root, dataDir, run: () => {} }).ok, true);
    assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'v2');
    assert.deepEqual(snapshot(other), before);
    assert.equal(readFileSync(join(other, '.git', 'config'), 'utf8'), config);
    assert.deepEqual(readdirSync(join(other, '.git', 'refs', 'heads')), []);
  } finally {
    for (const [k, v] of Object.entries(had)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    w.cleanup();
  }
});
