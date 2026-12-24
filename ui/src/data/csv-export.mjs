// The Pipeline query and the CSV text. Read only. One function (pipelineQuery) answers
// "which rows, in which order" for a query, so the CSV download matches the Pipeline list.
import { parseListQuery as parseList, matchesText, sortRows } from '../list.mjs';
import { parseListQuery as parseStatus } from './tracker.mjs';
import { pdfsForRow } from './pdfs.mjs';
import { postingUrl } from './posting-url.mjs';

export const PIPELINE_SORTS = ['num', 'date', 'company', 'role', 'score', 'status', 'pdf', 'report'];
export const MIN_SCORES = [3, 3.5, 4, 4.5];

// Reads q, status, min, sort, dir from the request. Unknown values fall back to the
// defaults (number, ascending, any status, any score) and add a note.
// Newest first (number descending) when no direction is chosen for the number column; other columns start ascending.
export const defaultDir = (sort) => (sort === 'num' ? 'desc' : 'asc');

export function readPipelineQuery(params, rows = []) {
  const p = params instanceof URLSearchParams ? params : new URLSearchParams(String(params ?? ''));
  const list = parseList(p, { sorts: PIPELINE_SORTS, defaultSort: 'num', defaultDir: 'asc' });
  if (!(p.get('dir') ?? '').trim()) list.dir = defaultDir(list.sort);
  const st = parseStatus(p, rows);
  const notes = [...list.notes, ...st.notes.filter((n) => n.startsWith('Unknown status'))];
  let min = null;
  const rawMin = (p.get('min') ?? '').trim();
  if (rawMin) {
    const n = Number(rawMin);
    if (MIN_SCORES.includes(n)) min = n;
    else notes.push('That minimum score is not known, so every score is shown.');
  }
  return { q: list.q, status: st.status, min, sort: list.sort, dir: list.dir, page: list.page, size: list.size, notes };
}

// Rows that match the query, sorted, all pages. pdf(row) tells if a row has a PDF
// (only used for the PDF sort).
export function pipelineRows(rows, query, { hasPdf = () => false } = {}) {
  const status = (query.status ?? '').toLowerCase();
  const kept = rows.filter((r) => (!status || r.status.toLowerCase() === status)
    && (query.min === null || query.min === undefined || (r.score !== null && r.score >= query.min))
    && matchesText(query.q ?? '', [r.company, r.role, r.via, r.notes]));
  const value = {
    num: (r) => r.num, date: (r) => r.date, company: (r) => r.company, role: (r) => r.role,
    score: (r) => r.score, status: (r) => r.status, pdf: (r) => (hasPdf(r) ? 1 : 0), report: (r) => r.reportNum,
  }[query.sort] ?? ((r) => r.num);
  return sortRows(kept, value, query.dir);
}

export const CSV_HEADERS = ['Number', 'Date', 'Company', 'Role', 'Posting link', 'Score', 'Status', 'PDF', 'Report'];

// One cell: a cell that starts with = + - @ tab or carriage return gets a leading
// apostrophe (spreadsheets would run it as a formula), then quotes are added when needed.
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function toCsv(headers, rows) {
  return [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function csvRows(dataDir, rows, allRows = null) {
  return rows.map((r) => {
    const pdf = pdfsForRow(dataDir, r, allRows);
    return [
      r.num ?? '', r.date, r.company, r.role, postingUrl(dataDir, r), r.scoreText, r.status,
      (pdf.cv || pdf.cover) ? 'yes' : 'no', r.reportNum ?? '',
    ];
  });
}
