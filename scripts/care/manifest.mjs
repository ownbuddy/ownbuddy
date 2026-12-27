// The two files that describe a backup: the small summary (ownbuddy-backup.json) and the list (files.jsonl).
// A backup is a file from outside: everything read here is checked, and no link is followed.
import * as nodeFs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { kindOf, inBackup, runOf, liveMeta } from './kinds.mjs';
import { READ, headOf } from './walk.mjs';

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
// 'ok', 'partial' (not complete), 'newer', 'damaged', or 'none' (not an Ownbuddy backup).
export async function readSummary(dir, { fs = nodeFs, version = '' } = {}) {
  let text;
  try {
    const st = await fs.lstat(join(dir, SUMMARY));
    if (!st.isFile() || st.size > LIMITS.summary) return { state: 'damaged' };
    text = (await headOf(join(dir, SUMMARY), LIMITS.summary, fs)).toString('utf8');
  } catch (err) { return { state: err?.code === 'ENOENT' || err?.code === 'ENOTDIR' ? 'none' : 'damaged' }; }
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

const holdsFiles = async (dir, fs) => (await isDir(dir, fs)) && fs.readdir(dir).then((names) => names.some((n) => n !== '.DS_Store'), () => false);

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
    if ((state === 'ok' || state === 'partial') && !(await fs.lstat(join(place, name, LIST)).then((st) => st.isFile(), () => false))) state = 'damaged';
    // A backup whose files were emptied or taken away cannot be used, whatever its summary says.
    if ((state === 'ok' || state === 'partial') && r.summary.files > 0 && !(await holdsFiles(join(place, name, FILES), fs))) state = 'damaged';
    out.rows.push({ name, state, mine: !r.summary || r.summary.copyId === copyId, ...(r.summary ? { summary: r.summary } : {}) });
  }
  const made = (r) => (r.summary ? Date.parse(r.summary.made) : timeOfName(r.name));
  out.rows.sort((a, b) => made(b) - made(a) || (a.name < b.name ? 1 : -1));
  return out;
}

const bad = (code) => Object.assign(new Error(code), { code });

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
    const folder = await fs.lstat(at).catch(() => { throw bad('missing'); });
    if (!folder.isDirectory()) throw bad('link');
    seen.add(at);
  }
  const file = join(dir, FILES, p);
  const st = await fs.lstat(file).catch(() => { throw bad('missing'); });
  if (!st.isFile()) throw bad('link');
  const handle = await fs.open(file, READ);
  try { return { handle, size: (await handle.stat()).size }; } catch (err) { await handle.close(); throw err; }
}

// All checks of a backup's list before anything is restored. summary: from readSummary. Returns
// { ok: true, files: [{ p, s, m, h }], folders: [p], bytes } (bytes from the disk) or { ok: false, code }:
// 'list', 'path', 'kind', 'twice', 'link' or 'missing'. It cannot judge .pem and .key content: restore asks kindOf with the head.
export async function checkList(dir, summary, { fs = nodeFs } = {}) {
  const files = [];
  const folders = [];
  const fileSet = new Set();
  const folderSet = new Set();
  const parents = new Set();
  const seen = new Set();
  let bytes = 0;
  try {
    for await (const line of listLines(join(dir, LIST), summary.listSha, fs)) {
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
    return { ok: false, code: ['list', 'path', 'kind', 'twice', 'link', 'missing'].includes(err?.code) ? err.code : 'list' };
  }
  return { ok: true, files, folders, bytes };
}
