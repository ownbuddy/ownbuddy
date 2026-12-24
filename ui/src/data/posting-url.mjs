// The one posting link rule: the tracker row's own link first, else the report's link.
// Only https links are returned; anything else gives ''.
import { attempt } from '../files.mjs';
import { findReport } from './reports.mjs';
import { parseReport } from './report-sections.mjs';

export const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(u) && u.length <= 2000 ? u : null);

export function postingUrl(dataDir, row) {
  const own = httpsOnly(row?.url);
  if (own) return own;
  const rep = attempt(() => findReport(dataDir, row));
  if (rep.error || rep.value?.state !== 'ok') return '';
  return httpsOnly(parseReport(rep.value.text).url) ?? '';
}
