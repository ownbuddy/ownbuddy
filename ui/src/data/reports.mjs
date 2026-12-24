// Career report files. Read only. The request never names a file: a report is
// found from a number, among the names listed in {DATA}/career/reports.
import { join } from 'node:path';
import { readFile, listFiles } from '../files.mjs';
import { clean } from '../md.mjs';
import { findDate } from '../dates.mjs';

const NAME = /^(\d{1,6})-[^/\\]*\.md$/;
const DATE = /(\d{4}-\d{2}-\d{2})\.md$/;
const MAX_LATEST = 10;

const reportsDir = (dataDir) => join(dataDir, 'career', 'reports');
const newest = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || b.num - a.num || (a.name < b.name ? -1 : 1);

function entries(dataDir) {
  return listFiles(reportsDir(dataDir), '.md')
    .map((name) => {
      const m = NAME.exec(name);
      return m ? { name, num: Number(m[1]), date: findDate((DATE.exec(name) ?? [])[1]) ?? '' } : null;
    })
    .filter(Boolean)
    .sort(newest);
}

const SCORE_MARK = '**Score:**';
const H1 = /^#\s+(.+)$/;

// Title and score, line by line on trimmed text: simple anchored patterns, no \s* beside .+
// (that shape is slow on long runs of spaces).
function titleAndScore(text) {
  let title = '';
  let score = null;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!title) title = (H1.exec(t) ?? [])[1] ?? '';
    if (score === null) {
      const at = t.indexOf(SCORE_MARK);
      if (at >= 0) score = t.slice(at + SCORE_MARK.length).trim();
    }
    if (title && score !== null) break;
  }
  return { title: title.trim(), score: score ?? '' };
}

function describe(dataDir, e) {
  const r = readFile(join(reportsDir(dataDir), e.name));
  const text = r.state === 'ok' ? r.text : '';
  const found = titleAndScore(text);
  return { ...e, title: clean(found.title) || e.name, score: clean(found.score), state: r.state, text };
}

// The list shape: { name, num, date, title, score } (no text, no state).
function listItem(dataDir, e) {
  const { text, state, ...rest } = describe(dataDir, e);
  return rest;
}

// Newest 10 (or n). Only those files are opened.
export function latestReports(dataDir, n = MAX_LATEST) {
  return entries(dataDir).slice(0, n).map((e) => listItem(dataDir, e));
}

// Reports whose file name date is from `from` on (YYYY-MM-DD). The date in the name is
// checked first, so only those files are opened.
export function reportsSince(dataDir, from) {
  return entries(dataDir).filter((e) => e.date && e.date >= from).map((e) => listItem(dataDir, e));
}

// Report for a tracker row. Returns
//   { state: 'none' }                          no report linked
//   { state: 'missing' }                       linked, but no file with that number
//   { state: 'too-big', name }                 file over 5 MB
//   { state: 'ok', name, num, date, title, score, text }
// With several files of the same number the newest date in the name wins.
export function findReport(dataDir, row) {
  const num = row?.reportNum;
  if (!Number.isInteger(num)) return { state: 'none' };
  const hit = entries(dataDir).find((e) => e.num === num);
  if (!hit) return { state: 'missing' };
  const d = describe(dataDir, hit);
  if (d.state === 'too-big') return { state: 'too-big', name: hit.name };
  if (d.state !== 'ok') return { state: 'missing' };
  return d;
}
