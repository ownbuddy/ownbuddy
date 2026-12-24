// Was this job link scored already? Asked before every new paid scoring run.
import { trackedRow } from './tracked-row.mjs';

export function scoredRow(dataDir, url) {
  if (!url) return null;
  let row = null;
  try { row = trackedRow(dataDir, url); } catch { return null; }
  if (!row || row.num === null || (row.score === null && row.reportNum === null)) return null;
  return { num: row.num, company: row.company, role: row.role, score: row.scoreText, href: `/career/applications/${row.num}` };
}

export const scoredText = (s) => `You already scored this job: application ${s.num}, ${s.company}, ${s.role}${s.score ? `, ${s.score}` : ''}.`;
export const scoredLink = (s) => ({ href: s.href, label: `Open application ${s.num}, ${s.company}` });
