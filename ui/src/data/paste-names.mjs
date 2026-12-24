// What a pasted job is called on the pages. A link pasted alone has no company or title: they come from the finished
// evaluation, and until then from the site name of the link. Never an empty place.
import { parseReportMeta } from '../run/envelopes.mjs';

export function siteOf(url) {
  try { return new URL(url).hostname.replace(/^(?:www|jobs|job-boards|boards|careers)\./, ''); } catch { return 'the job site'; }
}

export function namesOf(report) {
  const m = parseReportMeta(report);
  return m.ok ? { company: m.company, title: m.role } : {};
}

export function named(it, runs) {
  if (it.company && it.title) return it;
  let known = {};
  if (it.scoreRun) { try { known = namesOf(runs?.readFile(it.scoreRun, 'report.md') ?? ''); } catch { /* not there any more */ } }
  return { ...it, company: it.company || known.company || siteOf(it.employerUrl || it.url), title: it.title || known.title || 'Job from a link' };
}
