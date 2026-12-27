// Makes one backup: a new dated folder of normal files. It writes only in the backup place, and there only in its own
// unfinished folder until the final rename. Source files are only read. No result holds a file name or a path.
import * as nodeFs from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walk, headOf, READ } from './walk.mjs';
import { APP, FORMAT, SUMMARY, LIST, FILES, KINDS, LIMITS, safePath, sealSummary } from './manifest.mjs';
import { checkPlace, guardPlace } from './place.mjs';
import { lookAtDisk } from './disks.mjs';
import { NOISE, plainName, stop, unmoved } from './journal.mjs';

const AT_ONCE = 4;
const TRIES = 3;
const CHUNK = 1024 * 1024;
const MARGIN = 50 * 1024 * 1024;
export const OWNER = 'owner.json';
const LEFTOVER = /^\.ownbuddy-(unfinished|deleting)-[0-9a-f]{16}$/;

export const defaultRoot = () => resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Ends the whole backup with a fixed code.
class Stop extends Error { constructor(code, from) { super(code); this.stop = code; this.from = from; } } // from: the system's code
// Leaves one file out: the backup is not complete.
class Miss extends Error { constructor(why) { super(why); this.why = why; } }

const full = (err) => err?.code === 'ENOSPC' || err?.code === 'EDQUOT';
// A failure while writing the copy.
function written(err) {
  if (err instanceof Stop || err instanceof Miss) return err;
  if (full(err)) return new Stop('full');
  if (err?.code === 'EEXIST') return new Miss('clash'); // two names this disk sees as one
  if (err?.code === 'ENAMETOOLONG' || err?.code === 'EILSEQ' || err?.code === 'EINVAL') return new Miss('name');
  if (err?.code === 'EFBIG') return new Miss('big');
  return new Stop('write', err?.code);
}
// A failure while reading a source file.
const read = (err) => (err instanceof Stop || err instanceof Miss ? err
  : new Miss(err?.code === 'ENOENT' ? 'gone' : err?.code === 'ELOOP' ? 'changed' : 'unreadable'));
const to = (map) => (err) => { throw map(err); };

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

// The entries of a folder that is still the one looked at.
async function inside(path, fs, st, want) {
  const names = await fs.readdir(path);
  if (!unmoved(st, await fs.lstat(path), await fs.realpath(path), want)) throw stop('changed');
  return names;
}

// Whether another disk is mounted on a folder somewhere in here.
export async function hasMount(dir, dev, fs) {
  for (const name of await fs.readdir(dir)) {
    const st = await fs.lstat(join(dir, name));
    if (st.isDirectory() && (st.dev !== dev || (await hasMount(join(dir, name), dev, fs)))) return true;
  }
  return false;
}

// One entry and what is in it, all on the disk `dev`. A link is removed, never followed. See journal.mjs (plainName)
// for the second try.
async function drop(path, fs, dev, want) {
  let st;
  try { st = await fs.lstat(path); } catch (err) { if (err?.code === 'ENOENT') return; throw err; } // ._ files go with theirs
  if (st.dev !== dev) throw stop('mounted');
  if (st.isDirectory()) for (const name of await inside(path, fs, st, want)) await drop(join(path, name), fs, dev, join(want, name));
  const take = (p) => (st.isDirectory() ? fs.rmdir(p) : fs.unlink(p));
  try { await take(path); } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    if (!(await fs.lstat(path).catch(() => null))) return;
    const plain = join(dirname(path), plainName());
    await fs.rename(path, plain);
    await take(plain);
  }
}

// Removes an unfinished or deleting folder, or throws. owner.json goes last and only when nothing else is left, so what
// could not be removed is taken up again. Links are removed, never followed.
export async function removeFolder(dir, fs) {
  const top = await fs.lstat(dir);
  if (!top.isDirectory()) return;
  const real = await fs.realpath(dirname(dir));
  const [dev, want] = [(await fs.lstat(real)).dev, join(real, basename(dir))];
  if (top.dev !== dev) throw stop('mounted');
  const rest = async () => (await inside(dir, fs, top, want)).filter((name) => name !== OWNER);
  const gone = (name) => drop(join(dir, name), fs, dev, join(want, name));
  for (const name of await rest()) await gone(name);
  if ((await rest()).some((name) => !NOISE.test(name))) throw Object.assign(new Error('not empty'), { code: 'ENOTEMPTY' });
  const owner = await fs.readFile(join(dir, OWNER), 'utf8').catch(() => null);
  await gone(OWNER);
  try {
    for (const name of await rest()) await gone(name); // a ._ file that came after
    await fs.rmdir(dir);
  } catch (err) {
    if (owner !== null) await fs.writeFile(join(dir, OWNER), owner, { flag: 'wx', mode: 0o600 }).catch(() => {});
    throw err;
  }
}

// Removes what an earlier run of this copy left in `place`: only our two exact names, only real folders, only when
// owner.json names our copy id, this computer (two can hold one copy id) and a process that is gone. What a delete left is
// ours by the copy id alone (the computer may have a new name), and `anytime` lets it go while the asking program runs.
// A folder with another disk mounted somewhere in it is left whole. Returns how many. Never throws.
export async function cleanPlace(place, { copyId, fs = nodeFs, isAlive = pidAlive, host = hostname() } = {}) {
  let removed = 0;
  try {
    guardPlace(place);
    if (!copyId || !(await fs.lstat(resolve(place))).isDirectory()) return 0;
    for (const name of await fs.readdir(place)) {
      if (!LEFTOVER.test(name)) continue;
      try {
        const dir = join(place, name);
        const top = await fs.lstat(dir);
        if (!top.isDirectory() || top.dev !== (await fs.lstat(resolve(place))).dev) continue;
        const owner = JSON.parse((await headOf(join(dir, OWNER), 4096, fs)).toString('utf8'));
        const deleting = name.startsWith('.ownbuddy-deleting-');
        if (owner.copyId !== copyId || (!deleting && owner.host !== host) || !Number.isInteger(owner.pid) || owner.pid <= 0) continue;
        if (!(deleting && owner.anytime === true) && isAlive(owner.pid)) continue;
        if (await hasMount(dir, top.dev, fs)) continue;
        await removeFolder(dir, fs);
        removed++;
      } catch { /* left alone */ }
    }
  } catch { /* no place, nothing to clean */ }
  return removed;
}

// Asks the disk to keep a folder's entries. Some disks cannot, which is not a fault.
async function syncFolder(dir, fs) {
  const h = await fs.open(dir, 'r');
  try { await h.sync(); } catch (err) { if (!['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(err?.code)) throw err; } finally { await h.close(); }
}

async function writeNew(file, text, fs) {
  const h = await fs.open(file, 'wx', 0o600);
  try { await h.writeFile(text); await h.sync(); } finally { await h.close(); }
}

const same = (a, b) => a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

async function hashOf(file, buf, job) {
  const h = await job.fs.open(file, READ);
  try {
    const hash = createHash('sha256');
    let size = 0;
    for (;;) {
      job.alive();
      const { bytesRead } = await h.read(buf, 0, buf.length, null);
      if (!bytesRead) return { h: hash.digest('hex'), size };
      size += bytesRead;
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally { await h.close(); }
}

// One try: true copy of src into the new file dst, or null when src changed meanwhile (dst is removed again).
async function copyTry(job, rel, dst, buf) {
  const { fs, data } = job;
  const src = join(data, rel);
  // A folder on the way that became a link would lead outside the data folder.
  const stillInside = async () => { if (await fs.realpath(dirname(src)).catch(to(read)) !== dirname(src)) throw new Miss('changed'); };
  await stillInside();
  const before = await fs.lstat(src, { bigint: true }).catch(to(read));
  if (!before.isFile()) throw new Miss('changed');
  const input = await fs.open(src, READ).catch(to(read));
  let made = false;
  try {
    if (!same(await input.stat({ bigint: true }).catch(to(read)), before)) return null;
    const size = Number(before.size);
    const output = await fs.open(dst, 'wx', 0o600).catch(to(written));
    made = true;
    let got = 0;
    try {
      while (got <= size) { // one byte more than expected means it grew; a growing log never holds us here
        job.alive();
        const { bytesRead } = await input.read(buf, 0, Math.min(buf.length, size - got + 1), got).catch(to(read));
        if (!bytesRead) break;
        for (let at = 0; at < bytesRead;) at += (await output.write(buf, at, bytesRead - at, got + at).catch(to(written))).bytesWritten;
        got += bytesRead;
      }
      await output.chmod(0o600).catch(() => {}); // some disks keep no rights
    } finally { await output.close().catch(to(written)); }
    await stillInside();
    const after = await fs.lstat(src, { bigint: true }).catch(to(read));
    if (got !== size || !same(before, after)) return null;
    const m = Number(before.mtimeNs / 1000000n);
    await fs.utimes(dst, new Date(m), new Date(m)).catch(() => {});
    if (job.durable) {
      const h = await fs.open(dst, 'r+').catch(to(written));
      try { await h.sync().catch(to(written)); } finally { await h.close(); }
    }
    const copy = await hashOf(dst, buf, job).catch(to(written)); // the copy, not the source
    if (copy.size !== size) throw new Stop('write');
    made = false;
    return { p: rel, s: size, m, h: copy.h, ...((Number(before.mode) & 0o111) && { x: true }) };
  } finally {
    await input.close();
    if (made) await fs.unlink(dst).catch(to(written));
  }
}

// The folder for `rel` under files/, one level at a time: a disk that went away is never made again elsewhere.
async function folderFor(job, parts) {
  let at = job.files;
  for (const part of parts) {
    at = join(at, part);
    if (job.folders.has(at)) continue;
    try { await job.fs.mkdir(at, 0o700); } catch (err) {
      if (err?.code !== 'EEXIST') throw written(err);
      if (!(await job.fs.lstat(at)).isDirectory()) throw new Miss('clash');
    }
    job.folders.add(at);
  }
  return at;
}

async function one(job, item, buf) {
  const { rel } = item;
  if (!safePath(rel)) throw new Miss('name'); // a restore could not take it back
  if (item.type === 'folder') { await folderFor(job, rel.split('/')); return { d: rel }; }
  const parts = rel.split('/');
  await folderFor(job, parts.slice(0, -1));
  for (let i = 0; i < TRIES; i++) {
    const line = await copyTry(job, rel, join(job.files, rel), buf);
    if (line) return line;
  }
  throw new Miss('changed');
}

const stamp = (d) => {
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
};

// Renames the finished folder to its date; " 2" and so on when the name is taken. Never onto anything that exists.
async function finalName(job, place, made) {
  const base = stamp(made);
  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    try { await job.fs.lstat(join(place, name)); continue; } catch (err) { if (err?.code !== 'ENOENT') throw written(err); }
    try { await job.fs.rename(job.tmp, join(place, name)); return name; } catch (err) {
      if (err?.code !== 'ENOTEMPTY' && err?.code !== 'EEXIST') throw new Stop(full(err) ? 'full' : 'write');
    }
  }
  throw new Stop('write');
}

const freeBytes = async (dir, fs) => {
  try { const s = await fs.statfs(dir); return s.bavail * s.bsize; } catch { return Infinity; } // unknown: a full disk still stops the copy
};

// Options:
//   dataDir, place     the data folder and the backup place (see placeOf)
//   copyId             this copy's id (copyIdOf)
//   kind               'hand', 'weekly' or 'safety'
//   version            of this Ownbuddy (version.txt)
//   durable            ask the disk to keep every file before going on (the safety copy)
//   mustExist          a missing place is a failure instead of being made (weekly, when backups were there before)
//   progress           called with { files, totalFiles, bytes, totalBytes }, at most once a second
//   disk               { id } when `place` is on an outside disk: it must be there before and after, and is never made
//   rootDir, fs, now, free(dir), pid, isAlive(pid), stopped()   for tests; a true stopped() ends it, like a gone parent
// Never throws. Returns
//   { ok: true, name, id, complete, files, bytes, missingCount, links, git }
//   { ok: false, code }  'empty', 'space' (with need and free), 'full', 'gone', 'stopped', 'write', 'data', 'many',
//                        'failed', 'no-place' (mustExist), or a code of checkPlace; on a disk also 'disk-away' (not there at
//                        the start), 'disk-gone' (taken out on the way), 'disk-refused' and 'disk-readonly'
export async function backup({ dataDir, place, copyId, kind = 'hand', version = '', durable = false, mustExist = false, progress = () => {},
  disk = null, rootDir = defaultRoot(), fs = nodeFs, now = () => new Date(), free, pid = process.pid, isAlive = pidAlive, host = hostname(), stopped } = {}) {
  const parent = process.ppid;
  const gone = () => process.ppid !== parent || Boolean(stopped?.());
  const job = { fs, durable, folders: new Set(), alive: () => { if (gone()) throw new Stop('stopped'); } };
  let tmp = '';
  try {
    if (!KINDS.includes(kind) || !copyId) return { ok: false, code: 'failed' };
    guardPlace(place);
    guardPlace(dataDir);
    let dev; // of the chosen disk, to know it again after the copy
    if (disk) {
      const seen = await lookAtDisk(place, disk.id, { fs });
      if (!seen.ok) return seen;
      dev = seen.dev;
      try { await fs.access(place, nodeFs.constants.W_OK); } catch (err) {
        return { ok: false, code: err?.code === 'EROFS' ? 'disk-readonly' : err?.code === 'EPERM' ? 'disk-refused' : 'write' };
      }
    }
    const where = await checkPlace({ place, dataDir, rootDir, fs });
    if (!where.ok) return where;
    if (mustExist && !where.exists) return { ok: false, code: 'no-place' };
    place = resolve(place);
    job.data = await fs.realpath(dataDir).catch(() => { throw new Stop('data'); });

    // First pass: how much there is.
    let totalFiles = 0;
    let totalBytes = 0;
    let own = 0;
    for await (const item of walk(job.data, { fs })) {
      job.alive();
      if (item.type === 'file') { totalFiles++; totalBytes += item.size; }
      if ((item.type === 'file' || item.type === 'problem') && !/^ui-state(\/|$)/i.test(item.rel)) own++; // as somethingToCopy
    }
    if (!own) return { ok: false, code: 'empty' };
    if (totalFiles > LIMITS.lines) return { ok: false, code: 'many' };

    if (!where.exists && !disk) await fs.mkdir(place, 0o700).catch((err) => { if (err?.code !== 'EEXIST') throw new Stop(full(err) ? 'full' : 'write'); });
    await cleanPlace(place, { copyId, fs, isAlive, host });
    const need = Math.ceil(totalBytes * 1.05) + MARGIN;
    const room = await (free ? free(place) : freeBytes(place, fs));
    if (room < need) return { ok: false, code: 'space', need, free: room };

    const id = randomBytes(8).toString('hex');
    const made = now();
    const dir = join(place, `.ownbuddy-unfinished-${id}`);
    await fs.mkdir(dir, 0o700).catch(to(written));
    tmp = job.tmp = dir;
    await writeNew(join(tmp, OWNER), JSON.stringify({ pid, copyId, host }), fs).catch(to(written));
    job.files = join(tmp, FILES);
    await fs.mkdir(job.files, 0o700).catch(to(written));

    const list = await fs.open(join(tmp, LIST), 'wx', 0o600).catch(to(written));
    const listHash = createHash('sha256');
    const count = { files: 0, bytes: 0, missingCount: 0, missingFolders: 0, links: 0, git: 0, lines: 0, listBytes: 0 };
    const missing = [];
    const linked = []; // shortcuts: named, so the person knows whose files are not in the backup
    const miss = (rel, why, dir) => {
      count.missingCount++;
      if (dir) count.missingFolders++;
      if (missing.length < LIMITS.missing) missing.push({ p: rel.slice(0, 300), why, ...(dir && { d: true }) });
    };
    let writing = Promise.resolve();
    const add = (line) => { // one writer at a time
      writing = writing.then(async () => {
        const text = `${JSON.stringify(line)}\n`;
        count.lines++;
        count.listBytes += Buffer.byteLength(text);
        if (count.lines > LIMITS.lines || count.listBytes > LIMITS.list) throw new Stop('many');
        listHash.update(text);
        await list.writeFile(text).catch(to(written));
      });
      return writing;
    };
    let told = -Infinity;
    const tell = (last) => {
      const at = now().getTime();
      if (!last && at - told < 1000) return;
      told = at;
      progress({ files: count.files, totalFiles, bytes: count.bytes, totalBytes });
    };

    const items = walk(job.data, { fs });
    let failure = null;
    const work = async () => {
      const buf = Buffer.alloc(CHUNK);
      try {
        while (!failure) {
          job.alive();
          const { value: item, done } = await items.next();
          if (done || failure) return;
          if (item.type === 'link') { count.links++; if (linked.length < LIMITS.missing) linked.push(item.rel.slice(0, 300)); }
          else if (item.type === 'git') count.git++;
          else if (item.type === 'problem') miss(item.rel, item.why, item.dir);
          else {
            try {
              const line = await one(job, item, buf);
              await add(line);
              if (item.type === 'file') { count.files++; count.bytes += line.s; }
            } catch (err) {
              if (!(err instanceof Miss)) throw err;
              miss(item.rel, err.why);
            }
            tell(false);
          }
        }
      } catch (err) { failure ??= err; }
    };
    try {
      tell(false);
      await Promise.all(Array.from({ length: AT_ONCE }, work)); // every worker has stopped before anything is removed
      if (failure) throw failure;
      await list.sync().catch(to(written));
    } finally { await list.close(); }

    const summary = sealSummary({
      app: APP, format: FORMAT, id, made: made.toISOString(), kind, version, copyId, complete: count.missingCount === 0,
      files: count.files, bytes: count.bytes, missing, missingCount: count.missingCount, links: count.links, linked, git: count.git, listSha: listHash.digest('hex'),
    });
    job.alive();
    await writeNew(join(tmp, SUMMARY), `${JSON.stringify(summary)}\n`, fs).catch(to(written));
    if (durable) for (const folder of job.folders) await syncFolder(folder, fs).catch(to(written));
    await syncFolder(job.files, fs).catch(to(written));
    await syncFolder(tmp, fs).catch(to(written));
    if (disk) {
      const seen = await lookAtDisk(place, disk.id, { fs });
      if (!seen.ok || seen.dev !== dev) throw new Stop('disk-gone');
    }
    const name = await finalName(job, place, made); // the rename is what makes it a backup
    tmp = '';
    await fs.rm(join(place, name, OWNER), { force: true }).catch(() => {});
    await syncFolder(place, fs).catch(() => {});
    tell(true);
    const { complete, files, bytes, missingCount, links, git } = summary;
    return { ok: true, name, id, complete, files, bytes, missingCount, links, git, ...(count.missingFolders && { missingFolders: count.missingFolders }) };
  } catch (err) {
    let code = err?.stop ?? (err?.code === 'data' ? 'data' : full(err) ? 'full' : 'failed');
    if (disk && code !== 'stopped') { // what failed on a disk that is not there any more failed for that reason
      const seen = await lookAtDisk(place, disk.id, { fs });
      const from = err?.from ?? err?.code;
      if (!seen.ok) code = seen.code === 'disk-refused' ? 'disk-refused' : 'disk-gone';
      else if (from === 'EPERM') code = 'disk-refused';
      else if (from === 'EROFS') code = 'disk-readonly';
    }
    return { ok: false, code };
  } finally {
    if (tmp) await removeFolder(tmp, fs).catch(() => {}); // what cannot be removed now is cleaned at the next start
  }
}
