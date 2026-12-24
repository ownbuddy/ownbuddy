// Finds the tracker row that already holds a posting, so the same posting never gets a second row.
// The tracker has no link column when ownbuddy made the row, so three places are looked at:
//   1. the row's own link cell (when there is one),
//   2. the "**URL:**" line at the top of each saved report (its number leads to the row),
//   3. earlier one click jobs (url, employerUrl, n).
// A row that is already Applied wins, so the caller can refuse it. Read only. Reads {DATA}/career only.
import { closeSync, lstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readTracker } from './tracker.mjs';
import { normalizeUrl } from './url-key.mjs';

const HEAD_BYTES = 4096; // the URL line is in the report header
const MAX_REPORTS = 3000;
const REPORT_FILE = /^(\d{1,6})-.+\.md$/;

const keyOf = (u) => { try { return typeof u === 'string' && u.trim() ? normalizeUrl(u.trim()) : ''; } catch { return ''; } };

function headOf(path) {
  let fd = null;
  try {
    if (!lstatSync(path).isFile()) return '';
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString('utf8', 0, readSync(fd, buf, 0, HEAD_BYTES, 0));
  } catch { return ''; } finally { if (fd !== null) closeSync(fd); }
}

// Numbers of the saved reports whose URL line is this posting.
function reportsFor(dataDir, key) {
  const dir = join(dataDir, 'career', 'reports');
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names.slice(0, MAX_REPORTS)) {
    const m = REPORT_FILE.exec(name);
    if (!m) continue;
    const line = /^\*{0,2}URL:?\*{0,2}:?\s*(.*)$/im.exec(headOf(join(dir, name)));
    const link = line ? /https?:\/\/[^\s)<>\]"']+/.exec(line[1]) : null;
    if (link && keyOf(link[0]) === key) out.push(Number(m[1]));
  }
  return out;
}

export function trackedRow(dataDir, url, { jobs = [] } = {}) {
  const key = keyOf(url);
  if (!key) return null;
  const rows = (readTracker(dataDir) || []).filter((r) => !r.dup);
  const hits = new Set();
  for (const r of rows) if (keyOf(r.url) === key) hits.add(r);
  for (const n of reportsFor(dataDir, key)) for (const r of rows) if (r.reportNum === n || (r.reportNum === null && r.num === n)) hits.add(r);
  for (const j of jobs) {
    if (!Number.isInteger(j?.n) || (keyOf(j.url) !== key && keyOf(j.employerUrl) !== key)) continue;
    for (const r of rows) if (r.num === j.n) hits.add(r);
  }
  const all = [...hits];
  return all.find((r) => r.status === 'Applied') ?? all[0] ?? null;
}
