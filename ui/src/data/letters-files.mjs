// The Documents tab's files: an uploaded letter waits in {DATA}/ui-state/letter-uploads/ until the founder saves
// Claude's result; then it moves to {DATA}/letters/originals/ and the explanation goes to {DATA}/letters/summaries/<id>.md.
// The web server never serves any of these files: pages show the original's name only.
// This is the only file of the Documents tab that writes (register.md, originals, summaries, uploads, the run copy).
import { copyFileSync, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { readFile } from '../files.mjs';
import { slugOf, writeWhole } from './notes-write.mjs';

export const UPLOAD_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.upload$/;
export const LETTER_EXT = Object.freeze(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'md']);
export const TEXT_EXT = Object.freeze(['txt', 'md']);
export const MAX_UPLOAD = 20 * 1024 * 1024; // 20 MB
export const MAX_SUMMARY = 200 * 1024; // the explanation shown on the letter page
const KEEP_UPLOAD_MS = 7 * 24 * 3600 * 1000; // a result may wait a few days for its Save
const RUN = /^\d{8}-\d{6}-[0-9a-f]{8}$/;

export const uploadsDir = (dataDir) => join(dataDir, 'ui-state', 'letter-uploads');
export const extOf = (filename) => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(filename ?? '')); const e = m ? m[1].toLowerCase() : ''; return LETTER_EXT.includes(e) ? e : ''; };
export const uploadPath = (dataDir, name) => (UPLOAD_NAME.test(String(name)) ? join(uploadsDir(dataDir), name) : null);

// A new file only, readable by the founder only. First removes uploads older than a week.
export function openLetterUpload(dataDir, name) {
  const dir = uploadsDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const old = (p) => { try { return Date.now() - statSync(p).mtimeMs > KEEP_UPLOAD_MS; } catch { return false; } };
  for (const n of readdirSync(dir)) if (old(join(dir, n))) rmSync(join(dir, n), { force: true });
  // Copies of letters in run folders whose result was never saved or cancelled.
  const runs = join(dataDir, 'ui-state', 'runs');
  let ids = [];
  try { ids = readdirSync(runs).filter((n) => RUN.test(n)); } catch { /* no runs yet */ }
  for (const id of ids) for (const e of LETTER_EXT) { const p = join(runs, id, `letter.${e}`); if (old(p)) rmSync(p, { force: true }); }
  return createWriteStream(join(dir, name), { flags: 'wx', mode: 0o600 });
}
export function dropLetterUpload(dataDir, pathOrName) {
  const p = String(pathOrName ?? '');
  const full = p.includes('/') ? p : uploadPath(dataDir, p);
  if (full && full.startsWith(`${uploadsDir(dataDir)}${sep}`) && !full.includes('..')) rmSync(full, { force: true });
}

// A free file name in letters/<folder>/: "<base>.<ext>", then "<base>-2.<ext>" ...
function freeName(dir, base, ext) {
  let name = `${base}.${ext}`;
  for (let n = 2; existsSync(join(dir, name)); n += 1) name = `${base}-${n}.${ext}`;
  return name;
}
const baseOf = (received, sender) => slugOf(`${received} ${sender}`, 60) || 'letter';

// Moves the upload into letters/originals. Returns the path relative to letters/, or '' when the upload is gone.
export function keepOriginal(dataDir, uploadName, ext, { received, sender }) {
  const src = uploadPath(dataDir, uploadName);
  if (!src || !LETTER_EXT.includes(ext)) return '';
  try { if (!lstatSync(src).isFile()) return ''; } catch { return ''; }
  const dir = join(dataDir, 'letters', 'originals');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = freeName(dir, baseOf(received, sender), ext);
  renameSync(src, join(dir, name));
  return `originals/${name}`;
}
// sameOriginal(dataDir, { upload, text }) -> (row) => true when the kept original of that letter has the same content.
export function sameOriginal(dataDir, { upload = '', text = '' } = {}) {
  let mine = null;
  try { mine = upload ? readFileSync(uploadPath(dataDir, upload)) : text ? Buffer.from(`${String(text).trim()}\n`) : null; } catch { /* the upload is gone */ }
  return (row) => {
    if (!mine || !/^originals\/[\w.-]+$/.test(String(row.file))) return false;
    const full = join(dataDir, 'letters', row.file);
    try { const st = lstatSync(full); return st.isFile() && st.size === mine.length && readFileSync(full).equals(mine); } catch { return false; }
  };
}
// Undoes keepOriginal / keepPastedOriginal when the register could not be written: the upload goes back, pasted text is removed.
export function undoOriginal(dataDir, rel, uploadName) {
  if (!/^originals\/[\w.-]+$/.test(String(rel))) return;
  const full = join(dataDir, 'letters', rel);
  const back = uploadName ? uploadPath(dataDir, uploadName) : null;
  try { if (back) renameSync(full, back); else rmSync(full, { force: true }); } catch { /* already gone */ }
}
// Pasted text is kept as the original, as a .md file.
export function keepPastedOriginal(dataDir, text, { received, sender }) {
  const dir = join(dataDir, 'letters', 'originals');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = freeName(dir, baseOf(received, sender), 'md');
  writeFileSync(join(dir, name), `${String(text).trim()}\n`, { flag: 'wx', mode: 0o600 });
  return `originals/${name}`;
}

export function writeSummary(dataDir, id, markdown) {
  const dir = join(dataDir, 'letters', 'summaries');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = freeName(dir, slugOf(id, 70) || 'letter', 'md');
  writeFileSync(join(dir, name), `${String(markdown).trim()}\n`, { flag: 'wx', mode: 0o600 });
  return `summaries/${name}`;
}

// The explanation of a letter, read from a path inside letters/ only, at most MAX_SUMMARY bytes. null when missing or unsafe.
export function readSummary(dataDir, rel) {
  const r = String(rel ?? '').trim();
  if (!/^[\w./-]{1,200}\.md$/.test(r) || r.split('/').includes('..') || r.startsWith('/')) return null;
  const base = resolve(dataDir, 'letters');
  const full = resolve(base, r);
  if (!full.startsWith(`${base}${sep}`)) return null;
  try {
    const st = lstatSync(full);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    if (st.size > MAX_SUMMARY) return { tooBig: true, text: '' };
  } catch { return null; }
  const f = readFile(full);
  return f.state === 'ok' ? { tooBig: false, text: f.text } : null;
}

export function writeRegister(dataDir, text) {
  mkdirSync(join(dataDir, 'letters'), { recursive: true });
  writeWhole(join(dataDir, 'letters', 'register.md'), text);
}

// A copy of an uploaded letter in the run's own folder (the one folder the letter-read run may read). Returns its path.
export function copyToRun(stateDir, runId, src, ext) {
  if (!RUN.test(String(runId)) || !LETTER_EXT.includes(ext)) throw new Error('bad run copy');
  const dir = join(stateDir, 'runs', runId);
  mkdirSync(dir, { recursive: true });
  const copy = join(dir, `letter.${ext}`);
  copyFileSync(src, copy);
  return copy;
}
export function dropRunCopy(dataDir, runId, ext) {
  if (RUN.test(String(runId)) && LETTER_EXT.includes(ext)) rmSync(join(dataDir, 'ui-state', 'runs', runId, `letter.${ext}`), { force: true });
}
