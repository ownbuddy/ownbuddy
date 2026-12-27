// A backup to a chosen disk. The "disk" is a folder that answers as another disk; nothing of this computer is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backup } from './backup.mjs';
import { MARK } from './disks.mjs';
import { SUMMARY } from './manifest.mjs';
import { world, fakeFs, fault, COPY, NOW } from './helpers.mjs';

const ID = '0123456789abcdef';
function disk(t) {
  const w = world(t);
  const mount = join(w.base, 'Disk');
  const place = join(mount, 'Ownbuddy Backups');
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, MARK), JSON.stringify({ app: 'ownbuddy', disk: ID }));
  const state = { out: false, dev: 1 };
  // The disk answers with its own number until it is out; after that nothing under its mount is there.
  const lstat = async (real, p, o) => {
    const st = await real(p, o);
    if (!state.out && (p === mount || p.startsWith(`${mount}/`))) st.dev += o?.bigint ? BigInt(state.dev) : state.dev;
    return st;
  };
  const fs = (over = {}) => fakeFs({ lstat, ...over });
  const pull = () => { state.out = true; rmSync(mount, { recursive: true, force: true }); };
  const run = (more = {}) => backup({ dataDir: w.data, place, disk: { id: ID }, copyId: COPY, now: () => NOW, free: () => 1e12, stopped: () => false, fs: fs(), ...more });
  return { ...w, mount, place, state, fs, pull, run };
}
const made = (place) => readdirSync(place).filter((n) => n !== MARK);

test('a backup on the chosen disk', async (t) => {
  const d = disk(t);
  const r = await d.run();
  assert.deepEqual([r.ok, r.complete, r.files], [true, true, 3]);
  assert.deepEqual(made(d.place), [r.name]);
});

test('not there at the start: its own code, and nothing is made where the disk was', async (t) => {
  const d = disk(t);
  d.pull();
  assert.deepEqual(await d.run(), { ok: false, code: 'disk-away' });
  assert.equal(existsSync(d.mount), false);
  mkdirSync(d.mount); // a folder left on the start disk
  assert.deepEqual(await d.run(), { ok: false, code: 'disk-away' });
  assert.deepEqual(readdirSync(d.mount), []);
  mkdirSync(d.place); // even with the folder and the id in it: the same disk as the folder above
  writeFileSync(join(d.place, MARK), JSON.stringify({ app: 'ownbuddy', disk: ID }));
  assert.deepEqual(await d.run(), { ok: false, code: 'disk-away' });
  assert.deepEqual(made(d.place), []);
});

test('taken out half way', async (t) => {
  for (const code of ['ENOENT', 'EIO', 'ENXIO']) {
    const d = disk(t);
    let n = 0;
    const fs = d.fs({ open: async (real, p, ...a) => { if (p.startsWith(d.place) && p.includes('/files/') && ++n === 2) { d.pull(); throw fault(code); } return real(p, ...a); } });
    assert.deepEqual(await d.run({ fs }), { ok: false, code: 'disk-gone' }, code);
    assert.equal(existsSync(d.mount), false, 'nothing is made again');
  }
});

test('taken out after the last file: not counted as done', async (t) => {
  const d = disk(t);
  const fs = d.fs({ open: async (real, p, ...a) => { if (p.endsWith(SUMMARY)) d.state.out = true; return real(p, ...a); } });
  assert.deepEqual(await d.run({ fs }), { ok: false, code: 'disk-gone' });
  assert.deepEqual(made(d.place).filter((n) => !n.startsWith('.')), []);
});

test('another disk in the same place after the copy is noticed', async (t) => {
  const d = disk(t);
  const fs = d.fs({ open: async (real, p, ...a) => { if (p.endsWith(SUMMARY)) d.state.dev = 2; return real(p, ...a); } });
  assert.deepEqual(await d.run({ fs }), { ok: false, code: 'disk-gone' });
});

test('read only, refused and full each have their own code', async (t) => {
  for (const [from, code] of [['EROFS', 'disk-readonly'], ['EPERM', 'disk-refused'], ['ENOSPC', 'full'], ['EACCES', 'write']]) {
    const d = disk(t);
    const fs = d.fs({ mkdir: async (real, p, o) => { if (p.startsWith(d.place)) throw fault(from); return real(p, o); } });
    assert.deepEqual(await d.run({ fs }), { ok: false, code }, from);
    assert.deepEqual(made(d.place), []);
  }
  const d = disk(t);
  assert.deepEqual(await d.run({ fs: d.fs({ access: () => { throw fault('EROFS'); } }) }), { ok: false, code: 'disk-readonly' });
  assert.equal((await d.run({ free: () => 0 })).code, 'space');
});

test('without a chosen disk nothing changes: the folder is made, and the codes are as before', async (t) => {
  const w = world(t);
  assert.equal((await w.run()).ok, true);
  renameSync(w.place, `${w.place}-old`);
  const fs = fakeFs({ mkdir: async (real, p, o) => { if (p.startsWith(w.place)) throw fault('EROFS'); return real(p, o); } });
  assert.deepEqual(await w.run({ fs }), { ok: false, code: 'write' });
});
