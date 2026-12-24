// History: the status log joined to the tracker, plus the changes made in this app. Read only.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { localToday } from '../dates.mjs';
import { readStatusLog } from './status-log.mjs';
import { readTracker } from './tracker.mjs';

const SOURCES = {
  'set-status': 'Claude Code chat',
  web: 'Web dashboard',
  'reply-watch': 'Reply watch',
  'close-stale': 'Stale clean-up',
  'dedup-tracker': 'Duplicate clean-up',
  correction: 'Date correction',
  backfill: 'Backfill',
  manual: 'By hand',
};
export const THIS_APP = 'This app';

// Plain words for a source. An unknown source is shown as written.
export const sourceLabel = (source) => SOURCES[source] ?? source;

const localDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : localToday(d);
};

// The (number, new status) pairs a finished UI status change made. Bulk changes list every row.
function statusPairs(e) {
  if (e.action !== 'status' || e.ok !== true) return [];
  if (e.change && Number.isInteger(e.change.num)) return [{ num: e.change.num, to: e.change.to }];
  const rows = Array.isArray(e.args?.rows) ? e.args.rows : [];
  return rows.filter((r) => Number.isInteger(r?.num)).map((r) => ({ num: r.num, to: e.args.status }));
}

// Merges status-log entries (file order), tracker rows and UI log entries (oldest first, as stored).
// Returns rows, newest first: { kind: 'status' | 'other', date, num, company, role, from, to, source,
// sourceText, undone, resultId, text, ok }. A status-log line made by the web app that matches a UI
// entry (same number, same new status, same local date, newest unmatched first) gets resultId and the
// source "This app", and that UI entry is not listed again. Other web lines say "Web dashboard".
export function mergeHistory(statusEntries, trackerRows, uiEntries = []) {
  const byNum = new Map();
  for (const r of trackerRows ?? []) if (!byNum.has(r.num)) byNum.set(r.num, r);
  const ui = (uiEntries ?? []).map((e, order) => ({ e, order, date: localDate(e.time), pairs: statusPairs(e), matched: 0 }));
  const status = statusEntries.map((s, order) => ({ s, order, hit: null }));
  // newest status line first, so the newest line takes the newest matching entry
  for (const x of [...status].reverse()) {
    if (x.s.source !== 'web') continue;
    const hit = ui
      .filter((u) => u.date === x.s.date && !u.used?.has(x.s.num) && u.pairs.some((p) => p.num === x.s.num && p.to === x.s.to))
      .sort((a, b) => b.order - a.order)[0];
    if (!hit) continue;
    (hit.used ??= new Set()).add(x.s.num);
    hit.matched++;
    x.hit = hit;
  }
  const rows = [];
  for (const { s, order, hit } of status) {
    const t = byNum.get(s.num);
    rows.push({
      kind: 'status', date: s.date, num: s.num, company: t?.company ?? '', role: t?.role ?? '', from: s.from, to: s.to,
      source: s.source, sourceText: hit ? THIS_APP : sourceLabel(s.source), undone: s.undone, resultId: hit?.e.id ?? null,
      text: '', ok: true, sort: hit ? [s.date, 1, String(hit.e.time ?? ''), hit.order] : [s.date, 0, order], timed: Boolean(hit),
    });
  }
  for (const u of ui) {
    if (u.pairs.length > 0 && u.matched === u.pairs.length) continue;
    const e = u.e;
    rows.push({
      kind: 'other', date: u.date || String(e.time ?? '').slice(0, 10), num: null, company: '', role: '', from: null, to: '',
      source: 'ui', sourceText: THIS_APP, undone: false, resultId: e.id ?? null,
      text: String(e.sentence ?? e.summary ?? e.action ?? ''), ok: e.ok === true, action: String(e.action ?? ''), args: e.args,
      sort: [u.date, 1, String(e.time ?? ''), u.order],
    });
  }
  // newest date first; on one date everything done in this app (newest time first) comes before the other status lines
  rows.sort((a, b) => {
    if (a.sort[0] !== b.sort[0]) return a.sort[0] < b.sort[0] ? 1 : -1;
    if (a.sort[1] !== b.sort[1]) return b.sort[1] - a.sort[1];
    if (a.timed || a.kind === 'other') return a.sort[2] < b.sort[2] ? 1 : a.sort[2] > b.sort[2] ? -1 : b.sort[3] - a.sort[3];
    return b.sort[2] - a.sort[2];
  });
  return rows.map(({ sort, timed, ...r }) => r);
}

// Reads everything: { rows, unreadable }. UI entries only when the state folder already exists, so
// looking never creates it. Throws FileTooBigError (code OWNBUDDY_TOO_BIG): call it through attempt().
export function readHistory(dataDir, state = null, tracker = null) {
  const log = readStatusLog(dataDir);
  const rows = tracker ?? readTracker(dataDir) ?? [];
  const uiEntries = state && existsSync(join(dataDir, 'ui-state')) ? state.allEntries() : [];
  return { rows: mergeHistory(log.entries, rows, uiEntries), unreadable: log.unreadable };
}
