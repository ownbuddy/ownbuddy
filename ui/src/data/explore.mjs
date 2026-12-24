// Finding jobs: the filter shape, the patch parser, the scanner flags, the scan result reader and the AI offer reader.
// Copies of explore.ts, scan-args.mjs, scan-json.mjs and explore-ai.ts (no types, no streaming).
import { cleanChips } from './clean-chips.mjs';
import { normalizeUrl } from './url-key.mjs';
import { extractJsonObject } from '../run/envelopes.mjs';

export const ATS_SOURCES = Object.freeze(['greenhouse', 'lever', 'ashby', 'workday']);
export const ATS_LABEL = Object.freeze({ greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday' });
export const DEFAULT_FILTERS = Object.freeze({
  positive: [], negative: [], allow: [], block: [], blockHard: [], alwaysAllow: [],
  sinceDays: 7, ats: [...ATS_SOURCES], limitPerAts: 150,
});

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

function cleanAts(v) {
  const list = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((a) => String(a).trim().toLowerCase()).filter((a) => ATS_SOURCES.includes(a));
  return list.length ? Array.from(new Set(list)) : [...ATS_SOURCES];
}

// Words typed in a box: one per line or separated by commas.
export function splitWords(v) {
  if (Array.isArray(v)) return cleanChips(v.flatMap((x) => String(x).split(/[\n,]/)));
  return cleanChips(String(v ?? '').split(/[\n,]/));
}

// Same rules as the old parseExplorePatch: a missing field keeps the base, a given one replaces it.
export function parseExplorePatch(raw, base = DEFAULT_FILTERS) {
  const next = { ...base, ats: [...base.ats] };
  for (const key of ['positive', 'negative', 'allow', 'block', 'blockHard', 'alwaysAllow']) {
    if (raw[key] !== undefined) next[key] = splitWords(raw[key]);
  }
  if (raw.since !== undefined) next.sinceDays = clampNum(raw.since, 1, 60, base.sinceDays);
  if (raw.sinceDays !== undefined) next.sinceDays = clampNum(raw.sinceDays, 1, 60, base.sinceDays);
  if (raw.limit !== undefined) next.limitPerAts = clampNum(raw.limit, 50, 500, base.limitPerAts);
  if (raw.limitPerAts !== undefined) next.limitPerAts = clampNum(raw.limitPerAts, 50, 500, base.limitPerAts);
  if (raw.ats !== undefined) next.ats = cleanAts(raw.ats);
  return next;
}

// Flags for one scan-ats-full run. Always a dry run: the scanner writes nothing, the founder adds roles by hand.
export function scannerArgs({ ats, sinceDays, limitPerAts }) {
  return ['--dry-run', '--since', String(Math.max(1, sinceDays || 7)), '--ats', ats.join(','), '--limit', String(Math.max(1, limitPerAts || 150)), '--shuffle', '--json'];
}

// scan-ats-full --json stdout: one object, maybe with a banner before it.
export function parseScanJsonStdout(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch { /* prefixed or cut: salvage below */ }
  return extractJsonObject(text).obj;
}

const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, n) : '');
const webUrl = (v) => {
  try { const u = new URL(String(v)); return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? u.href : ''; } catch { return ''; }
};

// Does a role pass the words the founder typed? Title words: at least one positive, none negative. Place words: not blocked,
// and allowed when an allow list exists. A role with no place passes. always-allow words (for example "remote") beat the place lists.
export function offerPasses(offer, f) {
  const title = offer.title.toLowerCase();
  const place = (offer.location || '').toLowerCase();
  const has = (list, text) => list.some((w) => text.includes(w.toLowerCase()));
  if (f.positive?.length && !has(f.positive, title)) return false;
  if (f.negative?.length && has(f.negative, title)) return false;
  if (f.blockHard?.length && has(f.blockHard, `${title} ${place}`)) return false;
  if (place) {
    if (f.alwaysAllow?.length && has(f.alwaysAllow, place)) return true;
    if (f.block?.length && has(f.block, place)) return false;
    if (f.allow?.length && !has(f.allow, place)) return false;
  }
  return true;
}

// The result of a free scan: { offers, summary } or null when the scanner printed nothing readable.
export function readScanOutput(stdout, filters = DEFAULT_FILTERS) {
  const j = parseScanJsonStdout(stdout);
  if (!j || !Array.isArray(j.offers)) return null;
  const seen = new Set();
  const all = [];
  for (const o of j.offers) {
    const url = webUrl(o?.url);
    const key = url ? normalizeUrl(url) || url : '';
    if (!url || seen.has(key)) continue;
    seen.add(key);
    const offer = {
      url, company: str(o.company, 200), title: str(o.title, 300), location: str(o.location, 200),
      postedAt: /^\d{4}-\d{2}-\d{2}$/.test(o.postedAt || '') ? o.postedAt : '', ats: str(o.source, 40) || 'other', source: 'scan',
    };
    if (offer.company && offer.title) all.push(offer);
  }
  const offers = all.filter((o) => offerPasses(o, filters));
  const n = (k) => (typeof j[k] === 'number' ? j[k] : null);
  return {
    offers,
    summary: {
      companiesScanned: n('companiesScanned'), unreachable: n('unreachableBoards'), found: all.length, shown: offers.length,
      capHit: j.capHit === true, stopped: j.stoppedByOutage === true, datasetStatus: j.datasetStatus && typeof j.datasetStatus === 'object' ? j.datasetStatus : {},
    },
  };
}

// AI search answer: <<offer:{...}>> lines. Every offer is marked unverified: Claude cannot confirm that a posting is still open.
export function readAiOffers(text) {
  const out = [];
  const seen = new Set();
  const re = /<<offer:(\{[^\n]*?\})>>/g;
  let m;
  while ((m = re.exec(String(text ?? ''))) !== null && out.length < 100) {
    let o;
    try { o = JSON.parse(m[1]); } catch { continue; }
    const url = webUrl(o?.url);
    if (!url) continue;
    const key = normalizeUrl(url) || url;
    if (seen.has(key)) continue;
    seen.add(key);
    const conf = o.confidence;
    const offer = {
      url, company: str(o.company, 200), title: str(o.title, 300), location: str(o.location, 200), postedAt: '',
      ats: str(o.ats, 40) || 'other', source: 'ai-search', verification: 'unconfirmed',
      why: str(o.why, 400), postedHint: str(o.postedHint, 60),
      ...(conf === 'low' || conf === 'medium' || conf === 'high' ? { confidence: conf } : {}),
    };
    if (offer.company && offer.title) out.push(offer);
  }
  return out;
}

export const offerKey = (url) => normalizeUrl(url) || url;
