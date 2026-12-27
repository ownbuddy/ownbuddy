// A Mac lists a name on an exFAT disk in another written form and then cannot remove it by that name. The made-up disk
// here does the same: what has a plain name goes, the rest answers "not there" until it is renamed. Temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, join } from 'node:path';
import { backup, cleanPlace, removeFolder } from './backup.mjs';
import { removeBackup } from './remove.mjs';
import { removeTree } from './journal.mjs';
import { removeKept } from './kept.mjs';
import { fakeFs, fault, world } from './helpers.mjs';

const odd = (p) => /[^\x20-\x7e]/.test(basename(p));
const listedOtherwise = (names = ['unlink', 'rmdir']) => fakeFs(Object.fromEntries(names.map((n) => [n, (real, p, ...rest) => (odd(p) ? Promise.reject(fault('ENOENT')) : real(p, ...rest))])));
// fs.rm with force says nothing about a name it could not find.
const exfat = () => {
  const fs = listedOtherwise();
  fs.rm = async (p, opts) => { if (!odd(p) && !(opts?.recursive && nodeFs.existsSync(p) && nodeFs.statSync(p).isDirectory())) await fsp.rm(p, opts); };
  return fs;
};
const NAMES = ['Müller.md', 'café 😀.md', '한글.md'];
function filled(dir) {
  nodeFs.mkdirSync(join(dir, 'files', 'Zoë'), { recursive: true });
  for (const n of NAMES) nodeFs.writeFileSync(join(dir, 'files', 'Zoë', n), 'made up');
}

test('a folder with names listed in another form is removed whole, also by the steps of a restore', async (t) => {
  const { base } = world(t);
  const dir = join(base, 'one');
  filled(dir);
  await removeFolder(dir, exfat());
  assert.equal(nodeFs.existsSync(dir), false);
  filled(dir);
  const sync = { ...nodeFs };
  for (const n of ['unlinkSync', 'rmdirSync']) sync[n] = (p) => { if (odd(p)) throw fault('ENOENT'); return nodeFs[n](p); };
  removeTree(sync, dir);
  assert.equal(nodeFs.existsSync(dir), false);
});

test('a delete that cannot remove everything says so, and the next backup or start tries again', async (t) => {
  const w = world(t);
  const made = await backup({ dataDir: w.data, place: w.place, copyId: 'a'.repeat(16) });
  assert.equal(made.ok, true, made.code);
  nodeFs.writeFileSync(join(w.place, made.name, 'files', 'Müller.md'), 'made up');
  const stuck = fakeFs({ unlink: (real, p) => (p.endsWith('Müller.md') ? Promise.reject(fault('EIO')) : real(p)) });
  assert.deepEqual(await removeBackup(w.place, made.name, { copyId: 'a'.repeat(16), fs: stuck }), { ok: false, code: 'leftover' });
  const left = () => nodeFs.readdirSync(w.place).filter((n) => n.startsWith('.ownbuddy-deleting-'));
  assert.equal(left().length, 1);
  assert.equal(nodeFs.existsSync(join(w.place, made.name)), false);
  // The same program that asked for the delete still runs: that does not keep the leftover.
  assert.equal(await cleanPlace(w.place, { copyId: 'a'.repeat(16), isAlive: () => true }), 1);
  assert.deepEqual(left(), []);
});

test('the folder that cannot be removed at the last step keeps the note that lets it be tried again', async (t) => {
  const { base } = world(t);
  const dir = join(base, 'two');
  filled(dir);
  nodeFs.writeFileSync(join(dir, 'owner.json'), JSON.stringify({ pid: 2 ** 30, copyId: 'c', host: hostname() }));
  const busy = fakeFs({ rmdir: (real, p) => (p === dir ? Promise.reject(fault('ENOTEMPTY')) : real(p)) });
  await assert.rejects(removeFolder(dir, busy), /ENOTEMPTY/);
  assert.equal(nodeFs.existsSync(join(dir, 'owner.json')), true);
});

test('files kept from before a restore are removed with such names too', (t) => {
  const w = world(t);
  const name = '2026-12-27 10.00.00 0a1b2c';
  filled(join(w.data, '.restore-kept', name));
  const sync = { ...nodeFs };
  for (const n of ['unlinkSync', 'rmdirSync']) sync[n] = (p) => { if (odd(p)) throw fault('ENOENT'); return nodeFs[n](p); };
  assert.deepEqual(removeKept(w.data, name, { fs: sync }), { ok: true });
  assert.equal(nodeFs.existsSync(join(w.data, '.restore-kept', name)), false);
});

// ---- What the security check found ----
const COPY = 'a'.repeat(16);
const leftover = (dir, name, owner) => {
  const at = join(dir, name);
  nodeFs.mkdirSync(join(at, 'files', 'other disk'), { recursive: true });
  nodeFs.writeFileSync(join(at, 'files', 'other disk', 'theirs.md'), 'made up');
  nodeFs.writeFileSync(join(at, 'files', 'mine.md'), 'made up');
  nodeFs.writeFileSync(join(at, 'owner.json'), JSON.stringify({ pid: 2 ** 30, copyId: COPY, host: hostname(), ...owner }));
  return at;
};
const mountedAt = (end) => fakeFs({ lstat: async (real, p, o) => { const st = await real(p, o); if (p.includes(end)) st.dev += 1; return st; } });

test('another disk mounted inside a leftover is not emptied, and nothing of that leftover is removed', async (t) => {
  const { base } = world(t);
  const dir = leftover(base, '.ownbuddy-deleting-1111111111111111');
  const theirs = join(dir, 'files', 'other disk', 'theirs.md');
  assert.equal(await cleanPlace(base, { copyId: COPY, fs: mountedAt('other disk') }), 0);
  assert.equal(nodeFs.existsSync(theirs), true);
  assert.equal(nodeFs.existsSync(join(dir, 'files', 'mine.md')), true);
  await assert.rejects(removeFolder(dir, mountedAt('other disk')), /mounted/);
  assert.equal(nodeFs.existsSync(theirs), true);
  const sync = { ...nodeFs, lstatSync: (p, o) => { const st = nodeFs.lstatSync(p, o); if (p.includes('other disk')) st.dev += typeof st.dev === 'bigint' ? 1n : 1; return st; } };
  assert.throws(() => removeTree(sync, dir), /mounted/);
  assert.equal(nodeFs.existsSync(theirs), true);
});

test('a folder swapped for a link just before it is read is not followed', async (t) => {
  const { base } = world(t);
  const outside = join(base, 'outside');
  const make = () => {
    nodeFs.rmSync(join(base, 'gone'), { recursive: true, force: true });
    nodeFs.mkdirSync(outside, { recursive: true });
    nodeFs.writeFileSync(join(outside, 'keep.md'), 'made up');
    nodeFs.mkdirSync(join(base, 'gone', 'files'), { recursive: true });
    return join(base, 'gone', 'files');
  };
  const swap = (p) => { if (p.endsWith(join('gone', 'files')) && !nodeFs.lstatSync(p).isSymbolicLink()) { nodeFs.rmdirSync(p); nodeFs.symlinkSync(outside, p); } };
  make();
  await assert.rejects(removeFolder(join(base, 'gone'), fakeFs({ readdir: (real, p, ...rest) => { swap(p); return real(p, ...rest); } })), /changed/);
  assert.equal(nodeFs.existsSync(join(outside, 'keep.md')), true);
  make();
  assert.throws(() => removeTree({ ...nodeFs, readdirSync: (p, o) => { swap(p); return nodeFs.readdirSync(p, o); } }, join(base, 'gone')), /changed/);
  assert.equal(nodeFs.existsSync(join(outside, 'keep.md')), true);
});

test('who may clear a leftover: anytime only on a delete and only when true; a delete of ours also after a rename of the computer', async (t) => {
  const { base } = world(t);
  const running = [['.ownbuddy-unfinished-1111111111111111', { anytime: true }], ['.ownbuddy-deleting-2222222222222222', { anytime: 'yes' }]];
  for (const [name, owner] of running) leftover(base, name, owner);
  assert.equal(await cleanPlace(base, { copyId: COPY, isAlive: () => true }), 0);
  for (const [name] of running) nodeFs.rmSync(join(base, name), { recursive: true });
  leftover(base, '.ownbuddy-deleting-3333333333333333', { host: 'made-up-old-name', anytime: true });
  leftover(base, '.ownbuddy-unfinished-4444444444444444', { host: 'made-up-old-name' });
  assert.equal(await cleanPlace(base, { copyId: COPY, isAlive: () => false }), 1);
  assert.equal(nodeFs.existsSync(join(base, '.ownbuddy-unfinished-4444444444444444')), true);
});
