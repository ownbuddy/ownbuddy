// Outside disks: which are connected, and which one the person chose. It is recognised by a random id in a small file in
// its "Ownbuddy Backups" folder, never by its name. Listing only reads; chooseDisk() makes that folder and that file.
// Mac: the folders of /Volumes that are another disk, asked about with diskutil. Linux: what is mounted under
// /media/<user> and /run/media/<user>. Left out: the start disk, other inner disks, disk images and network folders.
import * as nodeFs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { PLACE_NAME } from './place.mjs';

export const MARK = 'ownbuddy-disk.json';
export const DISK_ID = /^[0-9a-f]{16}$/;
const MAX_MARK = 1000;
const NETWORK = /^(smbfs|cifs|smb3|nfs|nfs4|afpfs|webdav|davfs|ftp|ncpfs|9p)$/i;

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (all, e) => (e[0] !== '#' ? ENTITY[e]
  : String.fromCodePoint(Math.min(Number(e[1] === 'x' ? `0${e.slice(1)}` : e.slice(1)), 0x10ffff))));

// An XML property list, as `diskutil -plist` prints it. Throws when it is not one.
export function parsePlist(text) {
  const tags = /<(\/?)(plist|dict|array|key|string|integer|real|date|data|true|false)(?:\s[^>]*?)?(\/?)>/g;
  const next = () => { const m = tags.exec(text); if (!m) throw new Error('not a property list'); return m; };
  const inner = (name) => { const from = tags.lastIndex; const end = next(); if (end[1] !== '/' || end[2] !== name) throw new Error('not a property list'); return text.slice(from, end.index); };
  function value(m, depth) {
    const [, closing, name, empty] = m;
    if (closing || depth > 20) throw new Error('not a property list');
    if (name === 'true' || name === 'false') { if (!empty) inner(name); return name === 'true'; }
    if (name === 'dict' || name === 'array') {
      const out = name === 'dict' ? {} : [];
      while (!empty) {
        const item = next();
        if (item[1] === '/' && item[2] === name) break;
        if (name === 'array') { out.push(value(item, depth + 1)); continue; }
        if (item[2] !== 'key' || item[1]) throw new Error('not a property list');
        const key = item[3] ? '' : decode(inner('key'));
        const v = value(next(), depth + 1);
        if (key !== '__proto__') out[key] = v;
      }
      return out;
    }
    const body = empty ? '' : inner(name);
    return name === 'integer' || name === 'real' ? Number(body) : decode(body);
  }
  let first = next();
  if (first[2] === 'plist') first = next();
  return value(first, 0);
}

// The answer of `diskutil info -plist <mount>` -> { mount, name, fs, writable, size } or null when it is not a disk
// Ownbuddy may offer. images: also disk images (only for a try with a made image).
export function macDisk(info, { images = false } = {}) {
  if (!info || typeof info !== 'object') return null;
  const mount = typeof info.MountPoint === 'string' ? info.MountPoint : '';
  const fs = String(info.FilesystemType ?? '');
  if (!mount || mount === '/' || NETWORK.test(fs)) return null;
  // An inner disk counts only when what is in it can be taken out (a card in the built-in reader).
  if (info.Internal !== false && info.RemovableMedia !== true) return null;
  if (!images && info.BusProtocol === 'Disk Image') return null;
  return {
    mount, name: String(info.VolumeName ?? '').slice(0, 100) || 'Disk', fs,
    writable: (info.WritableVolume ?? info.Writable) !== false, size: Number(info.TotalSize ?? info.Size) || 0,
    uuid: String(info.VolumeUUID ?? '').slice(0, 64), locked: info.FileVault === true, // locked: only when it is known
  };
}

const unescape = (s) => s.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)));

// /proc/self/mountinfo -> the outside disks among them: [{ mount, name, fs, writable }].
export function linuxDisks(text, { user, images = false } = {}) {
  const lines = String(text).split('\n').map((line) => {
    const [left, right] = line.split(' - ');
    if (!right) return null;
    const a = left.split(' ');
    const b = right.split(' ');
    return { mount: Buffer.from(unescape(a[4] ?? ''), 'latin1').toString('utf8'), options: (a[5] ?? '').split(','), fs: b[0] ?? '', source: unescape(b[1] ?? ''), more: (b[2] ?? '').split(',') };
  }).filter(Boolean);
  const start = lines.find((l) => l.mount === '/')?.source;
  const roots = [`/media/${user}/`, `/run/media/${user}/`];
  return lines.filter((l) => {
    const root = roots.find((r) => l.mount.startsWith(r));
    if (!root || l.mount.slice(root.length).includes('/') || l.mount.length === root.length) return false;
    if (!l.source.startsWith('/dev/') || l.source === start || NETWORK.test(l.fs)) return false;
    return images || !l.source.startsWith('/dev/loop');
  }).map((l) => ({ source: l.source, mount: l.mount, name: l.mount.slice(l.mount.lastIndexOf('/') + 1).slice(0, 100), fs: l.fs, writable: !l.options.includes('ro') && !l.more.includes('ro'), uuid: '', locked: false }));
}

// The same name written two ways: a folder listing and diskutil write an accent differently on a Mac.
const same = (a, b) => String(a).normalize('NFC') === String(b).normalize('NFC');

// Linux: the id of the file system, from the names the system keeps for each of them. '' when there is none.
async function linuxUuid(source, fs) {
  try {
    const real = await fs.realpath(source);
    for (const uuid of await fs.readdir('/dev/disk/by-uuid')) {
      if ((await fs.realpath(join('/dev/disk/by-uuid', uuid)).catch(() => '')) === real) return uuid.slice(0, 64);
    }
  } catch { /* the system keeps no such names */ }
  return '';
}

const run = (program, args) => new Promise((ok, no) => execFile(program, args, { timeout: 10000, maxBuffer: 1 << 20, encoding: 'utf8' }, (err, out) => (err ? no(err) : ok(out))));

// The id in the folder of a disk, or null. Never through a link. Throws what the computer answers when it refuses.
export async function markOf(place, { fs = nodeFs } = {}) {
  try {
    if (!(await fs.lstat(place)).isDirectory()) return null;
    const st = await fs.lstat(join(place, MARK));
    if (!st.isFile() || st.size > MAX_MARK) return null;
    const v = JSON.parse(await fs.readFile(join(place, MARK), 'utf8'));
    return v?.app === 'ownbuddy' && DISK_ID.test(v.disk) ? v.disk : null;
  } catch (err) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') throw err;
    return null;
  }
}

const refusal = (err) => err?.code === 'EPERM' || err?.code === 'EACCES';

// Is the disk with this id still the one at `place` (<mount>/Ownbuddy Backups)? A folder left on the start disk where
// a disk used to be is the same disk as the folder above it, and is never taken for one.
// { ok: true, dev } | { ok: false, code: 'disk-away' | 'disk-refused' }
export async function lookAtDisk(place, id, { fs = nodeFs } = {}) {
  const no = (code) => ({ ok: false, code });
  try {
    const mount = dirname(place);
    const here = await fs.lstat(mount);
    if (!here.isDirectory() || here.dev === (await fs.lstat(dirname(mount))).dev) return no('disk-away');
    if ((await markOf(place, { fs })) !== id) return no('disk-away');
    return { ok: true, dev: (await fs.lstat(place)).dev };
  } catch (err) { return no(err?.code === 'EPERM' ? 'disk-refused' : 'disk-away'); }
}

// Every connected outside disk: [{ mount, name, label, fs, writable, size, free, refused, id }]. label is the name, with
// "(2)" and so on when two have one name. size and free are bytes; free is null when it cannot be asked.
// platform, fs, exec, volumes, user, mountinfo(), images: for tests and tries. A test never reads this computer.
export async function listDisks({ platform = process.platform, fs = nodeFs, exec, volumes, user, mountinfo, images = false } = {}) {
  if (process.env.NODE_TEST_CONTEXT && !(platform === 'darwin' ? exec && volumes : mountinfo)) return [];
  let found = [];
  try {
    if (platform === 'darwin') {
      const root = volumes ?? '/Volumes';
      const { dev } = await fs.lstat(root);
      for (const entry of await fs.readdir(root)) {
        const dir = join(root, entry);
        try {
          const st = await fs.lstat(dir);
          if (!st.isDirectory() || st.dev === dev) continue; // a link to the start disk, or a folder left behind
          const disk = macDisk(parsePlist(await (exec ?? run)('/usr/sbin/diskutil', ['info', '-plist', dir])), { images });
          if (disk && same(disk.mount, dir)) found.push({ ...disk, mount: dir }); // the path as it is listed
        } catch { /* a network folder or one that just went away: diskutil knows no disk there */ }
      }
    } else if (platform === 'linux') {
      const text = await (mountinfo ?? (() => fs.readFile('/proc/self/mountinfo', 'latin1')))();
      found = await Promise.all(linuxDisks(text, { user: user ?? userInfo().username, images })
        .map(async ({ source, ...d }) => ({ ...d, uuid: await linuxUuid(source, fs) })));
    }
  } catch { return []; }
  const disks = await Promise.all(found.map(async (d) => {
    let id = null;
    let refused = false;
    try { await fs.readdir(d.mount); id = await markOf(join(d.mount, PLACE_NAME), { fs }); } catch (err) { refused = refusal(err); }
    let size = d.size ?? 0;
    let free = null;
    try { const s = await fs.statfs(d.mount); size = s.blocks * s.bsize; free = s.bavail * s.bsize; } catch { /* not told */ }
    return { ...d, size, free, refused, id };
  }));
  disks.sort((a, b) => a.name.localeCompare(b.name) || (a.mount < b.mount ? -1 : 1));
  const seen = new Map();
  return disks.map((d) => {
    const n = (seen.get(d.name) ?? 0) + 1;
    seen.set(d.name, n);
    return { ...d, label: n === 1 ? d.name : `${d.name} (${n})` };
  });
}

// The chosen disk, want = { id, name, uuid }. The id is a file and can be copied to another disk; the uuid is the disk's
// own. A disk chosen when it had none is known by the id alone.
// { ok: true, disk, place } | { ok: false, code: 'disk-away' (not connected) | 'disk-other' (one of that name is, but it
// is not the chosen one) | 'disk-changed' (the id is on another disk than the chosen one) | 'disk-two' (two carry the
// id and nothing tells them apart) | 'disk-refused' }
export async function findDisk(want, opts = {}) {
  const all = await listDisks(opts);
  const marked = all.filter((d) => d.id === want.id);
  const mine = want.uuid ? marked.filter((d) => d.uuid === want.uuid) : marked;
  if (mine.length === 1) return { ok: true, disk: mine[0], place: join(mine[0].mount, PLACE_NAME) };
  const named = all.filter((d) => same(d.name, want.name));
  const code = mine.length ? 'disk-two' : marked.length ? 'disk-changed' : named.some((d) => d.refused) ? 'disk-refused' : named.length ? 'disk-other' : 'disk-away';
  return { ok: false, code };
}

// The person chose the disk at `mount`: its folder and its id are made when they are not there.
// { ok: true, place: { id, name } } (what settings.backup.place keeps; uuid when the disk has one) | { ok: false, code: 'disk-away' | 'disk-refused' |
// 'disk-readonly' | 'link' | 'file' | 'full' | 'write' }
export async function chooseDisk(mount, opts = {}) {
  const { fs = nodeFs } = opts;
  const no = (code) => ({ ok: false, code });
  const disk = (await listDisks(opts)).find((d) => d.mount === mount);
  if (!disk) return no('disk-away');
  if (disk.refused) return no('disk-refused');
  if (!disk.writable) return no('disk-readonly');
  const place = join(disk.mount, PLACE_NAME);
  try {
    await fs.mkdir(place, 0o700).catch((err) => { if (err?.code !== 'EEXIST') throw err; });
    const st = await fs.lstat(place);
    if (!st.isDirectory()) return no(st.isSymbolicLink() ? 'link' : 'file');
    let id = await markOf(place, { fs });
    if (!id) {
      id = randomBytes(8).toString('hex');
      await fs.rm(join(place, MARK), { force: true }); // a broken one; a link is removed, never written through
      await fs.writeFile(join(place, MARK), `${JSON.stringify({ app: 'ownbuddy', disk: id })}\n`, { flag: 'wx', mode: 0o600 });
    }
    return { ok: true, place: { id, name: disk.name, ...(disk.uuid && { uuid: disk.uuid }) } };
  } catch (err) {
    return no(err?.code === 'EPERM' ? 'disk-refused' : err?.code === 'EROFS' ? 'disk-readonly' : err?.code === 'ENOSPC' ? 'full' : err?.code === 'ENOENT' ? 'disk-away' : 'write');
  }
}
