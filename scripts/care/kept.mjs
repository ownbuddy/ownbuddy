// The folders in {DATA}/.restore-kept: the person's files from before each restore. Listed for the Backups page, and
// removed only when the person asks, one exact name from the list. A link is never followed.
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { KEPT, there, removeTree } from './journal.mjs';

export const KEPT_NAME = /^(?:(\d{4})-(\d{2})-(\d{2}) (\d{2})\.(\d{2})\.(\d{2}) [0-9a-f]{6}|set aside)(?: \d{1,4})?$/;

const folder = (fs, dataDir) => {
  const dir = join(dataDir, KEPT);
  return there(fs, dir)?.isDirectory() ? dir : null;
};

// Size and count of everything in `dir`; `mounted` when another disk sits somewhere inside, `unread` when a part could
// not be looked into.
function measure(fs, dir, dev) {
  const sum = { files: 0, bytes: 0, mounted: false, unread: false };
  const walk = (at) => {
    let names;
    try { names = fs.readdirSync(at); } catch { sum.unread = true; return; }
    for (const name of names) {
      let st;
      try { st = fs.lstatSync(join(at, name), { bigint: true }); } catch { sum.unread = true; continue; }
      if (st.isDirectory()) {
        if (st.dev !== dev) sum.mounted = true;
        else walk(join(at, name));
      } else { sum.files++; if (st.isFile()) sum.bytes += Number(st.size); }
    }
  };
  walk(dir);
  return sum;
}

// What the folders hold, counted once: they can hold thousands of files and nothing adds to them.
const SIZES = '.sizes.json';
const stampOf = (st) => `${st.dev}:${st.ino}:${st.mtimeMs}`;
function sizesOf(fs, dir) {
  try {
    const file = join(dir, SIZES);
    if (!there(fs, file)?.isFile()) return {};
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}
function saveSizes(fs, dir, value) {
  const tmp = join(dir, `${SIZES}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, join(dir, SIZES)); // over a link, never through it
  } catch { try { fs.unlinkSync(tmp); } catch { /* counted again next time */ } }
}

const whole = (n) => Number.isSafeInteger(n) && n >= 0;

// One folder counted now, for the question before a removal: the list's saved size can be old. null when it cannot be.
export function countKept(dataDir, name, { fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    const st = dir && typeof name === 'string' && KEPT_NAME.test(name) ? there(fs, join(dir, name)) : null;
    if (!st?.isDirectory()) return null;
    const { files, bytes, mounted, unread } = measure(fs, join(dir, name), st.dev);
    return mounted || unread ? null : { files, bytes };
  } catch { return null; }
}

// Which folder a name stands for now: kept with a confirm page (see removeKept). '' when there is none.
export function keptIdentity(dataDir, name, { fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    const st = dir && typeof name === 'string' && KEPT_NAME.test(name) ? there(fs, join(dir, name)) : null;
    return st?.isDirectory() ? stampOf(st) : '';
  } catch { return ''; }
}

// Newest first: [{ name, at (ISO), files, bytes }]. Never throws.
export function listKept(dataDir, { fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    if (!dir) return [];
    const rows = [];
    const saved = sizesOf(fs, dir);
    const sizes = {};
    let counted = false;
    for (const name of fs.readdirSync(dir)) {
      const m = KEPT_NAME.exec(name);
      const st = m && there(fs, join(dir, name));
      if (!st?.isDirectory()) continue;
      const at = m[1] ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : new Date(Number(st.mtimeMs));
      let size = Object.hasOwn(saved, name) ? saved[name] : null;
      if (size?.of !== stampOf(st) || !whole(size.files) || !whole(size.bytes)) {
        const { files, bytes } = measure(fs, join(dir, name), st.dev);
        size = { of: stampOf(st), files, bytes };
        counted = true;
      }
      sizes[name] = size;
      rows.push({ name, at: at.toISOString(), files: size.files, bytes: size.bytes });
    }
    if (counted) saveSizes(fs, dir, sizes);
    return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
  } catch { return []; }
}

// expect: of keptIdentity(), when the person was asked.
// { ok: true } | { ok: false, code: 'gone' (not a name of the list), 'moved' (another folder now), 'mounted' or 'failed' }
export function removeKept(dataDir, name, { expect, fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    if (!dir || typeof name !== 'string' || !KEPT_NAME.test(name) || !fs.readdirSync(dir).includes(name)) return { ok: false, code: 'gone' };
    const path = join(dir, name);
    const st = there(fs, path);
    if (!st?.isDirectory()) return { ok: false, code: 'gone' };
    const inside = st.dev === there(fs, dir).dev ? measure(fs, path, st.dev) : { mounted: true };
    if (inside.mounted) return { ok: false, code: 'mounted' };
    if (inside.unread) return { ok: false, code: 'failed' }; // it cannot be told what a removal would reach
    if (expect !== undefined && (!expect || keptIdentity(dataDir, name, { fs }) !== expect)) return { ok: false, code: 'moved' };
    removeTree(fs, path);
    return { ok: true };
  } catch { return { ok: false, code: 'failed' }; }
}
