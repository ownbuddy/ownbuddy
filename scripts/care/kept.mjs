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

// Size and count of everything in `dir`; `mounted` when another disk sits somewhere inside.
function measure(fs, dir, dev) {
  const sum = { files: 0, bytes: 0, mounted: false };
  const walk = (at) => {
    let names;
    try { names = fs.readdirSync(at); } catch { return; }
    for (const name of names) {
      let st;
      try { st = fs.lstatSync(join(at, name), { bigint: true }); } catch { continue; }
      if (st.isDirectory()) {
        if (st.dev !== dev) sum.mounted = true;
        else walk(join(at, name));
      } else { sum.files++; if (st.isFile()) sum.bytes += Number(st.size); }
    }
  };
  walk(dir);
  return sum;
}

// Newest first: [{ name, at (ISO), files, bytes }]. Never throws.
export function listKept(dataDir, { fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    if (!dir) return [];
    const rows = [];
    for (const name of fs.readdirSync(dir)) {
      const m = KEPT_NAME.exec(name);
      const st = m && there(fs, join(dir, name));
      if (!st?.isDirectory()) continue;
      const at = m[1] ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : new Date(Number(st.mtimeMs));
      const { files, bytes } = measure(fs, join(dir, name), st.dev);
      rows.push({ name, at: at.toISOString(), files, bytes });
    }
    return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
  } catch { return []; }
}

// { ok: true } | { ok: false, code: 'gone' (not a name of the list), 'mounted' or 'failed' }
export function removeKept(dataDir, name, { fs = nodeFs } = {}) {
  try {
    const dir = folder(fs, dataDir);
    if (!dir || typeof name !== 'string' || !KEPT_NAME.test(name) || !fs.readdirSync(dir).includes(name)) return { ok: false, code: 'gone' };
    const path = join(dir, name);
    const st = there(fs, path);
    if (!st?.isDirectory()) return { ok: false, code: 'gone' };
    if (st.dev !== there(fs, dir).dev || measure(fs, path, st.dev).mounted) return { ok: false, code: 'mounted' };
    removeTree(fs, path);
    return { ok: true };
  } catch { return { ok: false, code: 'failed' }; }
}
