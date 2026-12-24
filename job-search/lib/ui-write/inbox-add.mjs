// Adapted from the job-search web dashboard.
// ui-write inbox-add [--in <json file>] [--dry-run]: adds found roles to the Pending list of data/pipeline.md.
// The JSON is { offers: [{ url, company, title, location?, note? }] }, from --in or stdin. An offer without a url gets a
// LinkedIn search link for its title and company (searchLinkOf). The write itself is
// appendToPipeline from scan.mjs (locked, skips what the pipeline or the scan history already holds).
// With "source": "scan-history" each offer must match a row of data/scan-history.tsv (same address, company and title,
// and not a skipped or expired row), so a caller can add a fresh match without having run the scan itself. Offers with no
// matching row are refused. Those rows are the scan's own record, so the history is not used to skip them.
import { readFileSync, existsSync } from 'node:fs';
import { parseScanHistoryLine } from '../scan-history-columns.mjs';

const MAX_OFFERS = 500;
const clip = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, n) : '');

function cleanOffer(o) {
  if (!o || typeof o !== 'object') return null;
  let url = '';
  try {
    const u = new URL(String(o.url));
    if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname) url = u.href;
  } catch { /* not a web address */ }
  // A job pasted without its link gets a LinkedIn search for its title and company, so the Inbox line still opens it.
  if (!url && !o.url && clip(o.company, 200) && clip(o.title, 300)) url = searchLinkOf(o);
  if (!url || url.length > 2000) return null;
  const offer = { url, company: clip(o.company, 200), title: clip(o.title, 300) };
  if (o.location) offer.location = clip(o.location, 200);
  if (o.note) offer.note = clip(o.note, 300);
  return offer.company && offer.title ? offer : null;
}

export function searchLinkOf(o) {
  const q = new URLSearchParams({ keywords: `${clip(o.title, 300)} ${clip(o.company, 200)}`.trim() });
  if (clip(o.location, 100)) q.set('location', clip(o.location, 100));
  return `https://www.linkedin.com/jobs/search/?${q}`;
}

const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

async function matchHistory(offers) {
  const { SCAN_HISTORY_PATH } = await import('../../scan.mjs');
  if (!existsSync(SCAN_HISTORY_PATH)) return [];
  const rows = readFileSync(SCAN_HISTORY_PATH, 'utf8').split('\n').filter(Boolean).map((l) => parseScanHistoryLine(l));
  return offers.filter((o) => rows.some((r) => r.url === o.url && sameText(r.company, o.company) && sameText(r.title, o.title) && !/skipped|expired/i.test(r.status ?? '')));
}

export async function run(ctx) {
  let body;
  try { body = JSON.parse(ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8')); } catch { return { ok: false, error: 'The list of roles could not be read' }; }
  if (!body || !Array.isArray(body.offers)) return { ok: false, error: 'The file must hold { "offers": [...] }' };
  if (body.offers.length > MAX_OFFERS) return { ok: false, error: `At most ${MAX_OFFERS} roles at once` };
  let offers = body.offers.map(cleanOffer).filter(Boolean);
  if (offers.length === 0) return { ok: false, error: 'No role with a web address, a company and a title' };
  const fromHistory = body.source === 'scan-history';
  if (fromHistory) {
    offers = await matchHistory(offers);
    if (offers.length === 0) return { ok: false, error: 'None of these roles is in the scan history' };
  }
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: false, count: offers.length };
  const { appendToPipeline, SCAN_HISTORY_PATH } = await import('../../scan.mjs');
  // A matched history row is the scan's own record of this offer, so it must not make the pipeline skip it: look at a history file that is not there.
  const added = await appendToPipeline(offers, { backup: true, ...(fromHistory ? { scanHistoryPath: `${SCAN_HISTORY_PATH}.none` } : {}) }); // the .bak copy is made inside the pipeline lock
  return { ok: true, changed: added > 0, added, skipped: offers.length - added };
}
