// Fresh matches: roles that earlier free scans found in the last few days and that are not evaluated yet. No scan runs here:
// it reads data/scan-history.tsv only, so it costs nothing. Export for the Today page.
// freshMatches(dataDir, { days = 7, limit = 24 }) -> { state: 'ok' | 'missing' | 'too-big', offers, count }
// offer: { url, company, title, location, postedAt, ats, source: 'whats-new' }
import { careerFile, attempt } from '../files.mjs';
import { readTracker } from './tracker.mjs';
import { collectWhatsNew, resolveOfferLimit } from './whats-new.mjs';
import { evaluatedKeys, isEvaluated } from './whats-new-suppression.mjs';

// Company and role key: lower case letters and digits of any alphabet, one space between words.
export function normalizeTextKey(value, sep = ' ') {
  return String(value ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, sep).trim();
}

export function freshMatches(dataDir, { days = 7, limit = 24, now = Date.now() } = {}) {
  const d = Math.min(30, Math.max(1, Number(days) || 7));
  const hist = attempt(() => careerFile(dataDir, 'scan-history.tsv'));
  if (hist.error) return { state: 'too-big', offers: [], count: 0 };
  if (hist.value === null) return { state: 'missing', offers: [], count: 0 };
  const tracker = attempt(() => readTracker(dataDir)).value ?? [];
  const evaluated = evaluatedKeys(tracker, normalizeTextKey);
  const toOffer = (c) => {
    const [url, firstSeen, portal, title, company, status, location] = c;
    if (!url || !/^https?:\/\//i.test(url)) return null;
    if (status && /skipped|expired/i.test(status)) return null;
    if (isEvaluated(evaluated, normalizeTextKey, company, title)) return null;
    return {
      url, company: (company || '').trim(), title: (title || '').trim(), location: (location || '').trim(),
      postedAt: /^\d{4}-\d{2}-\d{2}$/.test(firstSeen || '') ? firstSeen : '',
      ats: (portal || '').replace(/-full$/, '').trim() || 'other', source: 'whats-new',
    };
  };
  const { offers, count } = collectWhatsNew(hist.value.split('\n'), { cutoff: now - d * 86_400_000, toOffer, offerLimit: resolveOfferLimit(limit) });
  return { state: 'ok', offers, count };
}
