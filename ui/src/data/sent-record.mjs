// What you sent (reading side; recordSent in career-write.mjs writes it): when a job is marked Applied in the app, a copy of the CV PDF, the cover letter PDF and the saved
// posting is kept in {DATA}/career/sent/<tracker number>/, with sent.json saying when. The first record stays: a later
// Applied again does not overwrite what was really sent. Local files only; nothing leaves the computer.
import { join, sep } from 'node:path';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';

const MAX_POSTING = 200 * 1024;
const NUM = /^\d{1,6}$/;
const sentRoot = (dataDir) => join(dataDir, 'career', 'sent');
export const dirOf = (dataDir, num) => (NUM.test(String(num)) ? join(sentRoot(dataDir), String(Number(num))) : null);

// The saved posting of a report: career/jds/<NNN>-*.md (the report number with at least three digits).
export function postingOf(dataDir, reportNum) {
  if (!NUM.test(String(reportNum))) return null;
  const jds = join(dataDir, 'career', 'jds');
  const prefix = `${String(Number(reportNum)).padStart(3, '0')}-`;
  try {
    const name = readdirSync(jds).filter((n) => n.startsWith(prefix) && n.endsWith('.md')).sort()[0];
    if (!name) return null;
    const path = join(jds, name);
    return statSync(path).isFile() && statSync(path).size <= MAX_POSTING ? path : null;
  } catch { return null; }
}

// A file inside the sent folder of one row, only when its real path stays inside career/sent. kind: cv | cover | posting.
export function sentFile(dataDir, num, kind) {
  const dir = dirOf(dataDir, num);
  const file = { cv: 'cv.pdf', cover: 'cover.pdf', posting: 'posting.md' }[kind];
  if (!dir || !file) return null;
  try {
    const root = realpathSync(sentRoot(dataDir));
    const real = realpathSync(join(dir, file));
    return real.startsWith(root + sep) && statSync(real).isFile() ? real : null;
  } catch { return null; }
}

// { date, cv, cover, cvName, coverName, posting (text or '') } or null when nothing was recorded for this row.
export function readSent(dataDir, num) {
  const dir = dirOf(dataDir, num);
  if (!dir) return null;
  let info;
  try { info = JSON.parse(readFileSync(join(dir, 'sent.json'), 'utf8')); } catch { return null; }
  const posting = sentFile(dataDir, num, 'posting');
  let text = '';
  try { text = posting && statSync(posting).size <= MAX_POSTING ? readFileSync(posting, 'utf8') : ''; } catch { text = ''; }
  return {
    date: /^\d{4}-\d{2}-\d{2}$/.test(info?.date ?? '') ? info.date : '',
    cv: Boolean(sentFile(dataDir, num, 'cv')), cover: Boolean(sentFile(dataDir, num, 'cover')),
    cvName: String(info?.cv ?? ''), coverName: String(info?.cover ?? ''), posting: text,
  };
}
