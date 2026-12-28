// The one safe writer of the Friends & family, Study notes and Expenses tabs: whole files only, inside {DATA}, through a
// temp file and a rename (a crash never leaves half a file), never through a link, readable by this account only.
// Callers give fixed folder and file names; nothing from a request becomes a path without a pattern check first.
import { mkdirSync, renameSync, rmSync, writeFileSync, existsSync, lstatSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { readData } from '../files.mjs';

export const MAX_FILE = 5 * 1024 * 1024;

const inside = (dataDir, path) => resolve(path).startsWith(resolve(dataDir) + sep);

// writeData(dataDir, ['people', 'people.md'], text)
export function writeData(dataDir, parts, text) {
  const path = join(dataDir, ...parts);
  if (!inside(dataDir, path)) throw new Error('table-write: outside the data folder');
  if (Buffer.byteLength(text) > MAX_FILE) throw new Error('too big');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error('table-write: a link is never written through');
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
}

// Moves (or copies) one file inside the data folder to another place in it, such as a _deleted folder. Nothing when it is not there.
export function keepAside(dataDir, from, to, { copy = false } = {}) {
  const text = readData(join(dataDir, ...from));
  if (text === null) return false;
  writeData(dataDir, to, text);
  if (!copy) removeData(dataDir, from);
  return true;
}

// removeData(dataDir, ['people', 'sam.md']): removes one file of the data folder, when it is there.
export function removeData(dataDir, parts) {
  const path = join(dataDir, ...parts);
  if (!inside(dataDir, path)) throw new Error('table-write: outside the data folder');
  rmSync(path, { force: true });
}

// A Markdown table cell: one line, no pipe, at most n characters.
export const cellText = (v, n = 200) => String(v ?? '').replace(/[\r\n\t|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// A CSV field: quoted when it holds a comma, a quote or a line break. A leading = + - @ is guarded against spreadsheet formulas.
export function csvField(v) {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[\s]*[=+\-@\t\r]/.test(s) && !/^-?\d+(?:[.,]\d+)?$/.test(s)) s = `'${s}`;
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
// The words of a field written by csvField, without its guard: what a person typed or a bank sent.
export const unguarded = (v) => String(v ?? '').replace(/^'(?=\s*[=+\-@])/, '');
