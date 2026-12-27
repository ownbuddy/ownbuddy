// For the tests in this folder: made-up data in a temp folder, and file calls that can be made to fail.
import * as fsp from 'node:fs/promises';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, lstatSync, readlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { backup } from './backup.mjs';

export const COPY = 'aaaaaaaaaaaaaaaa';
export const NOW = new Date(2026, 11, 26, 14, 5, 9); // local time, so the folder name is the same in every time zone

export function put(root, rel, text = `made up ${rel}`) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}
export function world(t, files = { 'notes/a.md': 'alpha', 'notes/deep/b.md': 'beta', 'reminders.md': 'gamma' }) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ob-care-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = join(base, 'data');
  const place = join(base, 'Ownbuddy Backups');
  mkdirSync(data);
  for (const [rel, text] of Object.entries(files)) put(data, rel, text);
  const run = (more = {}) => backup({ dataDir: data, place, copyId: COPY, version: '0.2.0', now: () => NOW, free: () => 1e12, stopped: () => false, ...more });
  return { base, data, place, run };
}

// The fs calls, with some replaced: fail({ open: (real, ...args) => ... }).
export const fakeFs = (over) => ({ ...fsp, ...Object.fromEntries(Object.entries(over).map(([k, f]) => [k, async (...a) => f(fsp[k], ...a)])) });
export const fault = (code) => Object.assign(new Error(`${code}: made up, /made/up/path`), { code });

// Everything in a folder, with content and times: to show that nothing changed.
export function tree(dir, rel = '') {
  const out = {};
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const p = rel ? `${rel}/${name}` : name;
    const st = lstatSync(join(dir, p));
    if (st.isDirectory()) Object.assign(out, { [`${p}/`]: st.mode }, tree(dir, p));
    else out[p] = st.isSymbolicLink() ? `-> ${readlinkSync(join(dir, p))}` : st.isFile() ? [st.mode, st.mtimeMs, readFileSync(join(dir, p), 'utf8')] : 'special';
  }
  return out;
}
export const listOf = (folder) => readFileSync(join(folder, 'files.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
