// "Already have": a pasted job that the tracker or the Inbox already holds, by link or by company and title.
// Read only. knownJobs(dataDir, today) -> index; alreadyHave(job, index) -> { where, status, num, date } or null.
import { readTracker } from './tracker.mjs';
import { readInbox } from './inbox.mjs';
import { normalizeUrl } from './url-key.mjs';

const LEGAL = /\b(?:gmbh|ag|se|kg|ug|inc|ltd|llc|plc|co|corp|corporation|company|bv|sa|sas|srl|oy|ab|as)\b\.?/g;
const GENDER = /\(\s*[mwfdx]\s*\/\s*[mwfdx](?:\s*\/\s*[mwfdx])?\s*\)|\b[mwfdx]\/[mwfdx](?:\/[mwfdx])?\b/gi;

export const companyKey = (s) => String(s ?? '').toLowerCase().replace(LEGAL, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
export const titleKey = (s) => String(s ?? '').toLowerCase().replace(GENDER, ' ').replace(/\bsr\.?(?=\s)/g, 'senior').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const urlKey = (u) => { try { return u ? normalizeUrl(String(u).trim()) : ''; } catch { return ''; } };
const pairKey = (company, title) => `${companyKey(company)}|${titleKey(title)}`;

export function knownJobs(dataDir, today = null) {
  const index = new Map();
  const put = (k, v) => { if (k && !k.startsWith('|') && !k.endsWith('|') && !index.has(k)) index.set(k, v); };
  for (const r of readTracker(dataDir) ?? []) {
    if (r.dup) continue;
    const v = { where: 'tracker', status: r.status || 'In your tracker', num: r.num, date: r.date };
    put(pairKey(r.company, r.role), v);
    put(urlKey(r.url), v);
  }
  let inbox = { items: [] };
  try { inbox = readInbox(dataDir, today); } catch { /* no Inbox is no match */ }
  for (const i of inbox.items ?? []) {
    if (i.skipped) continue;
    const v = { where: 'inbox', status: 'In Inbox', num: null, date: i.firstSeen ?? '' };
    put(pairKey(i.company, i.role), v);
    put(urlKey(i.url), v);
  }
  return index;
}

export function alreadyHave(job, index) {
  return index.get(urlKey(job.url)) ?? index.get(urlKey(job.employerUrl)) ?? index.get(pairKey(job.company, job.title)) ?? null;
}
