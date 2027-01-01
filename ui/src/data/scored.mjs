// Was this job link scored already? Asked before every new paid scoring run.
import { trackedRow } from './tracked-row.mjs';
import { readTracker } from './tracker.mjs';

export function scoredRow(dataDir, url) {
  if (!url) return null;
  let row = null;
  try { row = trackedRow(dataDir, url); } catch { return null; }
  if (!row || row.num === null || (row.score === null && row.reportNum === null)) return null;
  return { num: row.num, company: row.company, role: row.role, score: row.scoreText, href: `/career/applications/${row.num}` };
}

// The first saved job with the same company and the same role, in any case and spacing, or null. Asked before a score is saved.
export function sameJob(dataDir, company, role) {
  const key = (v) => String(v ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!key(company) || key(company) === '?' || !key(role)) return null;
  let rows;
  try { rows = readTracker(dataDir) ?? []; } catch { return null; }
  return rows.find((r) => r.num !== null && !r.dup && key(r.company) === key(company) && key(r.role) === key(role)) ?? null;
}
export const sameJobText = (r) => `You already have a job with this company and this role, number ${r.num}. Look at it first. Saving gives that job the new score and date, or adds a second one.`;

export const scoredText = (s) => `You already scored this job: application ${s.num}, ${s.company}, ${s.role}${s.score ? `, ${s.score}` : ''}.`;
export const scoredLink = (s) => ({ href: s.href ?? `/career/applications/${s.num}`, label: `Open application ${s.num}, ${s.company}` });
