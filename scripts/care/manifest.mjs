// The two files that describe a backup: the small summary (ownbuddy-backup.json) and the list (files.jsonl).
// A backup is a file from outside: everything read here is checked, and no link is followed.
import * as nodeFs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { kindOf, inBackup, runOf, liveMeta, needsHead, HEAD_BYTES } from './kinds.mjs';
import { READ, headOf } from './walk.mjs';
import { NOISE } from './journal.mjs';

export const APP = 'ownbuddy';
export const FORMAT = 1;
export const SUMMARY = 'ownbuddy-backup.json';
export const LIST = 'files.jsonl';
export const FILES = 'files';
export const KINDS = ['hand', 'weekly', 'safety'];
export const BACKUP_NAME = /^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( [1-9]\d{0,3})?$/;
export const LIMITS = { path: 1000, part: 255, line: 16 * 1024, lines: 1_000_000, list: 300 * 1024 * 1024, summary: 1024 * 1024, missing: 200 };

const sha = (data) => createHash('sha256').update(data).digest('hex');
const HEX = /^[0-9a-f]{64}$/;
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// A path a list may name: relative, no way up, no empty part, within the lengths every disk here can hold.
export function safePath(p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !p.isWellFormed() || Buffer.byteLength(p) > LIMITS.path) return false;
  return p.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && Buffer.byteLength(part) <= LIMITS.part);
}

// The summary as written to disk: `check` is the SHA-256 of everything else.
export function sealSummary(fields) {
  const { check, ...rest } = fields;
  return { ...rest, check: sha(JSON.stringify(rest)) };
}

const wellFormed = (s) => typeof s.id === 'string' && typeof s.copyId === 'string' && typeof s.version === 'string'
  && KINDS.includes(s.kind) && typeof s.made === 'string' && !Number.isNaN(Date.parse(s.made)) && typeof s.complete === 'boolean'
  && count(s.files) && count(s.bytes) && count(s.links) && count(s.missingCount) && HEX.test(s.listSha)
  && Array.isArray(s.missing) && s.missing.length <= LIMITS.missing && s.missing.every((m) => typeof m?.p === 'string' && typeof m?.why === 'string')
  && s.complete === (s.missingCount === 0)
  && (s.linked === undefined || (Array.isArray(s.linked) && s.linked.length <= LIMITS.missing && s.linked.every((p) => typeof p === 'string')));

const newerVersion = (a, b) => {
  const n = (v) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split('.').map(Number) : null);
  const [x, y] = [n(a), n(b)];
  if (!x || !y) return false;
  const i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] > y[i];
};

const isDir = async (path, fs) => { try { return (await fs.lstat(path)).isDirectory(); } catch { return false; } };

// Reads the summary of the backup folder `dir`. version: of this Ownbuddy. Returns { state, summary? }:
// 'ok', 'partial' (not complete), 'newer', 'damaged', 'unread', or 'none' (not an Ownbuddy backup).
export async function readSummary(dir, { fs = nodeFs, version = '' } = {}) {
  let text;
  try {
    const st = await fs.lstat(join(dir, SUMMARY));
    if (!st.isFile() || st.size > LIMITS.summary) return { state: 'damaged' };
    text = (await headOf(join(dir, SUMMARY), LIMITS.summary, fs)).toString('utf8');
  } catch (err) { return { state: err?.code === 'ENOENT' || err?.code === 'ENOTDIR' ? 'none' : systemError(err) ? 'unread' : 'damaged' }; }
  let s;
  try { s = JSON.parse(text); } catch { return { state: 'damaged' }; }
  if (s?.app !== APP) return { state: 'none' };
  if (Number.isInteger(s.format) && s.format > FORMAT) return { state: 'newer' };
  if (s.format !== FORMAT || !wellFormed(s) || s.check !== sealSummary(s).check) return { state: 'damaged' };
  if (newerVersion(s.version, version)) return { state: 'newer', summary: s };
  return { state: s.complete ? 'ok' : 'partial', summary: s };
}

// A backup folder is named by its local date and time: what is left to go by when the summary cannot be read.
export function timeOfName(name) {
  const [y, month, d, h, min, sec] = name.match(/\d+/g).map(Number);
  return new Date(y, month - 1, d, h, min, sec).getTime();
}

// Is `path` what `is` says: 'ok', 'damaged' (not there, or something else) or 'unread'.
const look = (path, fs, is) => fs.lstat(path).then((st) => (is(st) ? 'ok' : 'damaged'), (err) => (systemError(err) ? 'unread' : 'damaged'));
// A backup whose files were emptied or taken away cannot be used, whatever its summary says.
async function holdsFiles(dir, fs) {
  const folder = await look(dir, fs, (st) => st.isDirectory());
  if (folder !== 'ok') return folder;
  return fs.readdir(dir).then((names) => (names.some((n) => n !== '.DS_Store') ? 'ok' : 'damaged'), (err) => (systemError(err) ? 'unread' : 'damaged'));
}

const nfc = (s) => s.normalize('NFC');
// Everything under files/ must be named by the list: '' when so, else 'extra' or 'link'.
export async function nothingMore(dir, list, { fs = nodeFs, alive = () => {} } = {}) {
  const files = new Set(list.files.map((f) => nfc(f.p)));
  const folders = new Set(list.folders.map(nfc));
  for (const p of [...files, ...folders]) for (let i = p.indexOf('/'); i > 0; i = p.indexOf('/', i + 1)) folders.add(p.slice(0, i));
  const look = async (rel) => {
    for (const name of await fs.readdir(join(dir, FILES, rel))) {
      alive();
      const child = rel ? `${rel}/${name}` : name;
      const st = await fs.lstat(join(dir, FILES, child)).catch((err) => { if (systemError(err)) throw err; return null; });
      if (st?.isDirectory()) {
        if (!folders.has(nfc(child))) return 'extra';
        const found = await look(child);
        if (found) return found;
      } else if (files.has(nfc(child))) continue;
      else if (st?.isSymbolicLink()) return 'link';
      else if (!NOISE.test(name)) return 'extra';
    }
    return '';
  };
  return look('');
}

// The whole of one backup, when the person asks to check it again, by the same rules as a restore: 'ok', 'damaged',
// 'newer' or 'unread'.
export async function verifyBackup(dir, { fs = nodeFs, version = '', alive = () => {} } = {}) {
  const { state, summary } = await readSummary(dir, { fs, version });
  if (state !== 'ok' && state !== 'partial') return state === 'none' ? 'damaged' : state;
  const list = await checkList(dir, summary, { fs, alive });
  if (!list.ok) return list.code === 'unread' ? 'unread' : 'damaged';
  if (list.files.length !== summary.files || list.bytes !== summary.bytes) return 'damaged';
  const buf = Buffer.alloc(64 * 1024);
  try {
    if (await nothingMore(dir, list, { fs, alive })) return 'damaged';
    for (const f of list.files) {
      alive();
      const { handle } = await openListed(dir, f.p, { fs });
      const hash = createHash('sha256');
      try {
        for (let got = 1; got;) { ({ bytesRead: got } = await handle.read(buf, 0, buf.length, null)); hash.update(buf.subarray(0, got)); alive(); }
      } finally { await handle.close(); }
      if (hash.digest('hex') !== f.h) return 'damaged';
      alive();
      if (needsHead(f.p) && !inBackup(kindOf(f.p, { head: await headOf(join(dir, FILES, f.p), HEAD_BYTES, fs) }))) return 'damaged';
    }
  } catch (err) { return systemError(err) ? 'unread' : 'damaged'; }
  return 'ok';
}

// The backups in `place`, newest first. Only the small summaries are read. copyId: of this copy. damaged: names found
// damaged earlier. Returns { rows: [{ name, state, mine, summary? }], other }; other counts folders that are not backups.
export async function listBackups(place, { fs = nodeFs, copyId = '', version = '', damaged = [] } = {}) {
  const out = { rows: [], other: 0 };
  if (!(await isDir(place, fs))) return out;
  let names;
  try { names = await fs.readdir(place); } catch { return out; }
  for (const name of names) {
    if (name.startsWith('.') || !(await isDir(join(place, name), fs))) continue; // unfinished and deleting start with a dot
    if (!BACKUP_NAME.test(name)) { out.other++; continue; }
    const r = await readSummary(join(place, name), { fs, version });
    if (r.state === 'none') { out.other++; continue; }
    let state = damaged.includes(name) ? 'damaged' : r.state;
    const usable = () => state === 'ok' || state === 'partial';
    const note = (found) => { if (found !== 'ok') state = found; };
    if (usable()) note(await look(join(place, name, LIST), fs, (st) => st.isFile()));
    if (usable() && r.summary.files > 0) note(await holdsFiles(join(place, name, FILES), fs));
    out.rows.push({ name, state, mine: !r.summary || r.summary.copyId === copyId, ...(r.summary ? { summary: r.summary } : {}) });
  }
  const made = (r) => (r.summary ? Date.parse(r.summary.made) : timeOfName(r.name));
  out.rows.sort((a, b) => made(b) - made(a) || (a.name < b.name ? 1 : -1));
  return out;
}

const bad = (code) => Object.assign(new Error(code), { code });
// An error of the system while reading (EIO, EACCES, EMFILE, ...), as against something our own checks found: a file
// that is not there, or is another kind of thing.
export const systemError = (err) => /^E[A-Z0-9]+$/.test(err?.code ?? '') && !['ENOENT', 'ENOTDIR', 'ENOTFILE', 'ELOOP', 'EISDIR'].includes(err.code);
const gone = (err) => { throw systemError(err) ? err : bad('missing'); };

// The lines of the list, checked for size, one object each. Ends by comparing the SHA-256 with `listSha`.
async function* listLines(file, listSha, fs) {
  const st = await fs.lstat(file);
  if (!st.isFile() || st.size > LIMITS.list) throw bad('list');
  const h = await fs.open(file, READ);
  try {
    const hash = createHash('sha256');
    const buf = Buffer.alloc(64 * 1024);
    let rest = Buffer.alloc(0);
    let lines = 0;
    let total = 0;
    for (;;) {
      const { bytesRead } = await h.read(buf, 0, buf.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > LIMITS.list) throw bad('list');
      hash.update(buf.subarray(0, bytesRead));
      rest = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
      for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
        if (end > LIMITS.line || ++lines > LIMITS.lines) throw bad('list');
        let line;
        try { line = JSON.parse(rest.toString('utf8', 0, end)); } catch { throw bad('list'); }
        yield line;
        rest = rest.subarray(end + 1);
      }
      if (rest.length > LIMITS.line) throw bad('list');
    }
    if (rest.length || hash.digest('hex') !== listSha) throw bad('list');
  } finally { await h.close(); }
}

// Opens a listed file of the backup folder `dir` for reading: every folder on the way must be a real folder and the
// file a normal file, never a link. `seen` remembers folders already looked at. The caller closes the handle.
export async function openListed(dir, p, { fs = nodeFs, seen = new Set() } = {}) {
  if (!safePath(p)) throw bad('path');
  let at = dir;
  for (const part of [FILES, ...p.split('/').slice(0, -1)]) {
    at = join(at, part);
    if (seen.has(at)) continue;
    const folder = await fs.lstat(at).catch(gone);
    if (!folder.isDirectory()) throw bad('link');
    seen.add(at);
  }
  const file = join(dir, FILES, p);
  const st = await fs.lstat(file).catch(gone);
  if (!st.isFile()) throw bad('link');
  const handle = await fs.open(file, READ);
  try { return { handle, size: (await handle.stat()).size }; } catch (err) { await handle.close(); throw err; }
}

// All checks of a backup's list before anything is restored. summary: from readSummary. Returns
// { ok: true, files: [{ p, s, m, h }], folders: [p], bytes } (bytes from the disk) or { ok: false, code }:
// 'list', 'path', 'kind', 'twice', 'link', 'missing', or 'unread' (the disk could not be read). It cannot judge .pem and .key content: restore asks kindOf with the head.
export async function checkList(dir, summary, { fs = nodeFs, alive = () => {} } = {}) {
  const files = [];
  const folders = [];
  const fileSet = new Set();
  const folderSet = new Set();
  const parents = new Set();
  const seen = new Set();
  let bytes = 0;
  try {
    for await (const line of listLines(join(dir, LIST), summary.listSha, fs)) {
      alive(); // one file or folder further (care-recheck.mjs gives up on a disk that stops)
      const isFolder = typeof line?.d === 'string';
      const p = isFolder ? line.d : line?.p;
      if (!isFolder && !(count(line?.s) && Number.isFinite(line?.m) && HEX.test(line?.h))) throw bad('list');
      if (!safePath(p)) throw bad('path');
      if (!inBackup(kindOf(p))) throw bad('kind');
      if (fileSet.has(p) || folderSet.has(p)) throw bad('twice');
      (isFolder ? folderSet : fileSet).add(p);
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) parents.add(parts.slice(0, i).join('/'));
      if (isFolder) { folders.push(p); continue; }
      const { handle, size } = await openListed(dir, p, { fs, seen });
      await handle.close();
      bytes += size;
      // A run marked queued or running is never part of a backup.
      const run = runOf(p);
      if (run && parts.length === 4 && parts[3] === 'meta.json' && liveMeta((await headOf(join(dir, FILES, p), LIMITS.summary, fs)).toString('utf8'))) throw bad('kind');
      files.push({ p, s: line.s, m: line.m, h: line.h, ...(line.x === true && { x: true }) });
    }
    for (const p of fileSet) if (parents.has(p)) throw bad('twice'); // a file and a folder at once
  } catch (err) {
    if (systemError(err)) return { ok: false, code: 'unread' };
    return { ok: false, code: ['list', 'path', 'kind', 'twice', 'link', 'missing'].includes(err?.code) ? err.code : 'list' };
  }
  return { ok: true, files, folders, bytes };
}
