// Writes {DATA}/career/ for the Job hunt tab's Claude helpers, and only what the person chose to Save there.
// Interview prep: {DATA}/career/interview-prep/<company>-<role>.md (the name the interview prep mode uses). A new save is a
// dated "## Prep by Claude, <date>" section put before the file's first section, so older prep is never lost or overwritten.
// Every file is written whole through a temporary file (writeWhole), so a crash never leaves half a file.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { slugOf, writeWhole } from './notes-write.mjs';
import { readTracker } from './tracker.mjs';
import { findPdfs } from './pdfs.mjs';
import { dirOf, postingOf } from './sent-record.mjs';

const NAME = /^[a-z0-9][a-z0-9-]{0,120}\.md$/;
export const PREP_HEAD = /^## Prep by Claude, (\d{4}-\d{2}-\d{2})\s*$/m;
const prepDir = (dataDir) => join(dataDir, 'career', 'interview-prep');

// The prep file name of one tracker row: "<company>-<role>.md", or "application-<n>.md" when the names give no letters.
// When another tracker row (rows) has the same company and role, the application number is added, so two never share one file.
export function prepName(row, rows = []) {
  const key = (r) => [slugOf(r?.company, 50), slugOf(r?.role, 60)].filter(Boolean).join('-');
  const name = key(row);
  const shared = name && rows.some((r) => r && r.num !== row?.num && key(r) === name);
  const file = name ? `${name}${shared ? `-${Number(row?.num) || 0}` : ''}.md` : `application-${Number(row?.num) || 0}.md`;
  return NAME.test(file) ? file : `application-${Number(row?.num) || 0}.md`;
}

// { name, text, saved } of the row's prep file (saved: the date of the newest "Prep by Claude" section, or ''), or null.
// Throws FileTooBigError over 5 MB, like every data read.
export function readPrep(dataDir, row) {
  const name = prepName(row, readTracker(dataDir) ?? []);
  const text = readData(join(prepDir(dataDir), name));
  if (text === null) return null;
  return { name, text, saved: PREP_HEAD.exec(text)?.[1] ?? '' };
}

// Puts a dated section into the row's prep file: under its first "# " title, or as a new file with a title.
// section: Markdown made by the app (pages/career-prep.mjs prepMarkdown). Returns the file name.
export function savePrep(dataDir, row, date, section) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('career: bad date');
  const dir = prepDir(dataDir);
  const name = prepName(row, readTracker(dataDir) ?? []);
  const path = join(dir, name);
  const block = `## Prep by Claude, ${date}\n\n${String(section).trim()}\n`;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const old = readData(path);
  if (old === null || !old.trim()) {
    writeWhole(path, `# Interview prep: ${String(row.company ?? '').replace(/\s+/g, ' ').trim()}, ${String(row.role ?? '').replace(/\s+/g, ' ').trim()}\n\n${block}`);
    return name;
  }
  const lines = old.replace(/\r\n?/g, '\n').split('\n');
  // Newest first: right before the first "## " section, so the title block of the file (its URL and notes) stays on top.
  const first = lines.findIndex((l) => /^##\s/.test(l));
  const at = first < 0 ? lines.length : first;
  const before = lines.slice(0, at).join('\n').replace(/\n+$/, '');
  const after = lines.slice(at).join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
  writeWhole(path, `${before ? `${before}\n\n` : ''}${block}${after ? `\n${after}\n` : ''}`);
  return name;
}

// What you sent: when a job is marked Applied, copy its CV, cover letter and saved posting to career/sent/<n>/ (sent-record.mjs reads it).
// row: a tracker row { num, reportNum, company, role }. Returns 'saved', 'kept' (a record exists) or 'nothing'. Never throws.
export function recordSent(dataDir, row, today) {
  try {
    const dir = dirOf(dataDir, row?.num);
    if (!dir) return 'nothing';
    if (existsSync(join(dir, 'sent.json'))) return 'kept';
    const report = row.reportNum ?? row.num;
    const pdfs = findPdfs(dataDir, report);
    const posting = postingOf(dataDir, report);
    if (!pdfs.cv && !pdfs.cover && !posting) return 'nothing';
    mkdirSync(dir, { recursive: true });
    if (pdfs.cv) copyFileSync(pdfs.cv.path, join(dir, 'cv.pdf'));
    if (pdfs.cover) copyFileSync(pdfs.cover.path, join(dir, 'cover.pdf'));
    if (posting) copyFileSync(posting, join(dir, 'posting.md'));
    const info = { date: String(today ?? '').slice(0, 10), company: String(row.company ?? '').slice(0, 200), role: String(row.role ?? '').slice(0, 200),
      cv: pdfs.cv?.name ?? '', cover: pdfs.cover?.name ?? '', posting: Boolean(posting) };
    writeFileSync(join(dir, 'sent.json'), `${JSON.stringify(info, null, 2)}\n`);
    return 'saved';
  } catch { return 'nothing'; }
}

