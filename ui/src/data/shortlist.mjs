// The inbox shortlist: jobs the founder picked to score next. Stored in the UI state folder (shortlist.json),
// bookkeeping only. Also the pure helpers that decide what a shortlisted job shows (pending list, score target).
import { join } from 'node:path';
import { createState } from '../state.mjs';
import { normalizeUrl } from './url-key.mjs';

export const MAX_SHORTLIST = 200;
export const MAX_SCORE = 12;
const FILE = 'shortlist.json';
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const isUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };

export function readShortlist(state) {
  let text = null;
  try { text = state?.readText(FILE) ?? null; } catch { return []; }
  if (text === null) return [];
  try {
    const list = JSON.parse(text)?.items;
    return Array.isArray(list) ? list.filter((i) => i && typeof i.url === 'string' && isUrl(i.url)).map((i) => ({ url: i.url, company: clean(i.company, 100), role: clean(i.role, 150) })) : [];
  } catch { return []; }
}

export function writeShortlist(state, items) {
  state.writeAtomic(FILE, JSON.stringify({ version: 1, items: items.slice(0, MAX_SHORTLIST) }));
}

// Returns { ok: true, items } or { ok: false, error }.
export function addToShortlist(state, item) {
  if (!isUrl(item?.url) || item.url.length > 1000) return { ok: false, error: 'That job has no web address.' };
  const items = readShortlist(state);
  if (items.some((i) => i.url === item.url)) return { ok: true, items };
  if (items.length >= MAX_SHORTLIST) return { ok: false, error: 'The shortlist is full.' };
  items.push({ url: item.url, company: clean(item.company, 100), role: clean(item.role, 150) });
  writeShortlist(state, items);
  return { ok: true, items };
}

export function removeFromShortlist(state, url) {
  const items = readShortlist(state).filter((i) => i.url !== url);
  writeShortlist(state, items);
  return items;
}

// A saved evaluation takes its job off the shortlist. stdout is the JSON answer of save-evaluation. Never throws.
export function leaveShortlist(dataDir, stdout) {
  try {
    const url = JSON.parse(String(stdout).trim().split('\n').pop())?.url;
    if (!url) return;
    const state = createState(join(dataDir, 'ui-state'));
    const items = readShortlist(state);
    const left = items.filter((i) => normalizeUrl(i.url) !== normalizeUrl(url));
    if (left.length < items.length) writeShortlist(state, left);
  } catch { /* the evaluation is saved; a stale shortlist row only says "No longer waiting" */ }
}

export const clearShortlist = (state) => writeShortlist(state, []);

// Pending inbox postings, deduped by address, so the count and the list agree on one number.
export function pendingInbox(items) {
  const seen = new Set();
  const out = [];
  for (const j of items) {
    if (j.skipped || j.blocked || !j.url || seen.has(j.url)) continue;
    seen.add(j.url);
    out.push(j);
  }
  return out;
}

// Where a scored shortlist job opens. scored: { runId, running, score, reportN } or null.
export function scoreTarget(scored) {
  if (!scored) return { evaluated: false, href: null, showScore: false };
  const hasReport = Number.isInteger(scored.reportN);
  const evaluated = !!scored.running || scored.score != null || hasReport;
  if (!evaluated) return { evaluated: false, href: null, showScore: false };
  const showScore = !scored.running && scored.score != null;
  if (scored.running || !hasReport) return { evaluated: true, href: scored.runId ? `/career/runs/${scored.runId}` : null, showScore };
  return { evaluated: true, href: `/career/applications/${scored.reportN}`, showScore };
}

// Shortlist items still waiting in the inbox, at most MAX_SCORE.
export function scoreBatch(shortlist, inboxItems) {
  const waiting = new Set(pendingInbox(inboxItems).map((i) => i.url));
  return shortlist.filter((i) => waiting.has(i.url)).slice(0, MAX_SCORE);
}
