// Adapted from the job-search web dashboard.
// The filter shape of a scan and the patch parser (copy of explore.ts without types).
import { cleanChips } from './clean-chips.mjs';

export const ATS_SOURCES = ['greenhouse', 'lever', 'ashby', 'workday'];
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
  if (!Array.isArray(v)) return [...ATS_SOURCES];
  const out = v.map((a) => String(a).toLowerCase()).filter((a) => ATS_SOURCES.includes(a));
  return out.length ? Array.from(new Set(out)) : [...ATS_SOURCES];
}

export function parseExplorePatch(raw, base = DEFAULT_FILTERS, merge = false) {
  const next = { ...base, ats: [...base.ats] };
  for (const key of ['positive', 'negative', 'allow', 'block', 'blockHard', 'alwaysAllow']) {
    if (raw[key] === undefined) continue;
    const incoming = cleanChips(raw[key]);
    next[key] = merge ? cleanChips([...(base[key] || []), ...incoming]) : incoming;
  }
  if (raw.since !== undefined) next.sinceDays = clampNum(raw.since, 1, 60, base.sinceDays);
  if (raw.sinceDays !== undefined) next.sinceDays = clampNum(raw.sinceDays, 1, 60, base.sinceDays);
  if (raw.limit !== undefined) next.limitPerAts = clampNum(raw.limit, 50, 500, base.limitPerAts);
  if (raw.limitPerAts !== undefined) next.limitPerAts = clampNum(raw.limitPerAts, 50, 500, base.limitPerAts);
  if (raw.ats !== undefined) next.ats = cleanAts(raw.ats);
  return next;
}
