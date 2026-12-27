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
