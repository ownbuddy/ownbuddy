// Follow-up cadence: checks and shapes the JSON the follow-up cadence script prints. Pure, no file reads.
import { matchesText, sortRows } from '../list.mjs';
import { findDate } from '../dates.mjs';
import { isActiveStatus } from './follow-ups.mjs';

export const TABS = ['all', 'overdue', 'urgent', 'waiting', 'cold'];
export const SORT_KEYS = ['next', 'company', 'role', 'score', 'status', 'urgency', 'days', 'count', 'last'];
const URGENCY_RANK = { urgent: 0, overdue: 1, waiting: 2, cold: 3 };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nullableNum = (v) => (v === undefined || v === null ? null : isNum(v) ? v : undefined);
const nullableText = (v) => (v === undefined || v === null || v === '' ? null : typeof v === 'string' ? v : undefined);

// The script prints the score as the tracker text ("4.6/5", "4.6", "N/A", "") or null. Text that is not a number means no score.
function readScore(v) {
  if (v === undefined || v === null) return null;
  if (isNum(v)) return v;
  if (typeof v !== 'string') return undefined;
  const m = v.trim().match(/^(\d+(?:[.,]\d+)?)(?:\s*\/\s*\d+(?:[.,]\d+)?)?$/);
  return m ? Number(m[1].replace(',', '.')) : null;
}

// One entry, or null when a field is missing or the wrong type. Never throws.
function readEntry(e, statusByNum) {
  if (!e || typeof e !== 'object') return null;
  if (!Number.isInteger(e.num) || e.num < 0 || typeof e.company !== 'string' || e.company === '' || typeof e.role !== 'string') return null;
  if (!(e.urgency in URGENCY_RANK) || !isNum(e.daysSinceApplication) || !isNum(e.followupCount)) return null;
  const score = readScore(e.score);
  const daysUntilNext = nullableNum(e.daysUntilNext);
  const daysSinceLastFollowup = nullableNum(e.daysSinceLastFollowup);
  const nextFollowupDate = nullableText(e.nextFollowupDate);
  const nextOverride = nullableText(e.nextOverride);
  const via = nullableText(e.via);
  if ([score, daysUntilNext, daysSinceLastFollowup, nextFollowupDate, nextOverride, via].includes(undefined)) return null;
  const own = statusByNum.get(e.num);
  return {
    num: e.num, company: e.company, role: e.role, status: own ?? (typeof e.status === 'string' ? e.status : ''),
    score, urgency: e.urgency, nextFollowupDate, daysUntilNext, daysSinceApplication: e.daysSinceApplication,
    daysSinceLastFollowup, followupCount: e.followupCount, nextOverride, via,
    appliedDate: findDate(e.appliedDate) || null,
    // The script lists check-ins newest first, bullet lines in follow-ups.md included.
    lastDate: (Array.isArray(e.followups) && findDate(e.followups[0]?.date)) || null,
  };
}

// parseCadence(json, trackerRows): returns { enabled, error, noData, entries, skipped, counts, retired }.
// - enabled is false when the profile turned follow-ups off (no table to show).
// - error is a plain sentence when the script said so or the shape is wrong; noData is true for an empty tracker.
// - entries keep the script's order (pressure). Each carries the tracker row's own status, joined by number.
// - skipped counts entries left out because a field was missing or of the wrong type.
// - counts: { all, overdue, urgent, waiting, cold } worked out from the kept entries, so tabs match the list.
export function parseCadence(json, trackerRows = []) {
  const base = { enabled: true, error: null, noData: false, entries: [], skipped: 0, counts: { all: 0, overdue: 0, urgent: 0, waiting: 0, cold: 0 }, retired: 0 };
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ...base, error: 'The follow-up data could not be read.' };
  if (json.followupsEnabled === false) return { ...base, enabled: false };
  const retired = isNum(json.metadata?.retired) ? json.metadata.retired : 0;
  if (typeof json.error === 'string' && json.error !== '') return { ...base, error: json.error, noData: json.noData === true, retired };
  if (!Array.isArray(json.entries)) return { ...base, error: 'The follow-up data could not be read.' };
  const statusByNum = new Map();
  for (const r of trackerRows ?? []) if (!statusByNum.has(r.num) && r.status) statusByNum.set(r.num, r.status);
  const entries = [];
  let skipped = 0;
  for (const e of json.entries) {
    const ok = readEntry(e, statusByNum);
    if (ok) entries.push(ok); else skipped++;
  }
  const counts = { all: entries.length, overdue: 0, urgent: 0, waiting: 0, cold: 0 };
  for (const e of entries) counts[e.urgency]++;
  return { ...base, entries, skipped, counts, retired };
}

const SORT_VALUE = {
  company: (e) => e.company, role: (e) => e.role, score: (e) => e.score, status: (e) => e.status,
  urgency: (e) => URGENCY_RANK[e.urgency], days: (e) => e.daysUntilNext, count: (e) => e.followupCount,
  last: (e) => e.daysSinceLastFollowup,
};

// The one meaning of "a check-in is due", and the one place that counts them: Next up, Check-ins, My jobs, Insights,
// the classic Today page and the morning card all use it, so they always say the same number.
export const isDue = (e) => e.urgency === 'overdue' || e.urgency === 'urgent';

// read: the follow-up dates script (scriptReads.followupCadence). Never throws. failed is null when the script answered,
// else its message ('' when there is none); due holds the entries to check in now.
export async function readCheckIns(read, rows) {
  let r = null;
  if (typeof read === 'function') { try { r = await read(); } catch { r = null; } }
  if (!r?.ok) return { failed: r?.message ?? '', due: [] };
  const c = parseCadence(r.data, rows ?? []);
  return { failed: null, ...c, due: c.entries.filter(isDue) };
}

// The list for the morning card: null when it is not known (never "none").
export const dueForCard = (c) => (c.failed !== null || (c.error && !c.noData) ? null : c.due);

// The app's own statuses that never have a check-in. Any other one (another spelling, a trailing date) is the script's to judge.
const NO_CHECK_INS = new Set(['evaluated', 'speculative', 'offer', 'hired', 'rejected', 'discarded', 'skip']);
export const mayHaveCheckIns = (status) => !NO_CHECK_INS.has(String(status ?? '').toLowerCase());

// The job page's check-in: the script's answer for one tracker row, so it says what the Check-ins page says.
// It is not asked when no check-in can be planned, or when follow-ups.md is too big to show.
export const asksCheckIns = (row, tooBig) => !tooBig && mayHaveCheckIns(row.status);

// read: readCheckIns' answer, or null when it was not asked. fu: readFollowUps' answer, null without a file.
// Returns { state, date, picked, due, last, count, active }. Only state 'date' has a date; no state guesses one.
// active: the app or the script counts this status as one that is in progress.
export function jobPlan(read, row, fu, { shared = false, tooBig = false } = {}) {
  const own = isActiveStatus(row.status);
  const plan = (state, more = {}) => ({ state, date: '', picked: false, due: false, last: '', count: 0, active: own, ...more });
  if (!mayHaveCheckIns(row.status)) return plan('none');
  if (tooBig || !read || read.failed !== null || read.error) return plan('unknown');
  if (!read.enabled) return plan('off');
  if (!own && !read.entries.some((e) => e.num === row.num)) return plan(read.skipped > 0 ? 'unknown' : 'none');
  // A number used twice: only the one entry with the same company and role is this job's.
  const same = read.entries.filter((e) => e.num === row.num && (!shared || (e.company === row.company && e.role === row.role)));
  if (shared && same.length !== 1) return plan('shared');
  const entry = same[0];
  const logged = (fu?.log ?? []).filter((l) => l.appNum === row.num).map((l) => l.date).sort();
  if (entry?.nextFollowupDate) {
    return plan('date', { date: entry.nextFollowupDate, picked: entry.nextOverride !== null, due: isDue(entry), last: entry.lastDate ?? logged.at(-1) ?? entry.appliedDate ?? '', count: entry.followupCount, active: true });
  }
  if (entry) return entry.urgency === 'cold' ? plan('quiet', { count: entry.followupCount, active: true }) : plan('none', { active: true });
  const cleared = (fu?.cleared ?? []).filter((c) => c.appNum === row.num).map((c) => c.date).sort().at(-1);
  if (cleared && !logged.some((d) => d > cleared)) return plan('cleared');
  if (read.skipped > 0) return plan('unknown');
  return plan(findDate(row.date) ? 'none' : 'nodate');
}

// Picks the tab, filters by plain text (company, role), then sorts. An unknown tab means all; an unknown
// sort key means `next`, the script's own order (desc reverses it).
export function viewCadence(entries, { tab = 'all', q = '', sort = 'next', dir = 'asc' } = {}) {
  let out = TABS.includes(tab) && tab !== 'all' ? entries.filter((e) => e.urgency === tab) : entries;
  out = out.filter((e) => matchesText(q, [e.company, e.role]));
  if (!(sort in SORT_VALUE)) return dir === 'desc' ? [...out].reverse() : [...out];
  return sortRows(out, SORT_VALUE[sort], dir);
}

// "Most pressing today": counts of overdue and urgent, then the first three company names.
export function pressingSentence(entries) {
  const hot = entries.filter((e) => e.urgency === 'overdue' || e.urgency === 'urgent');
  if (hot.length === 0) return 'Nothing needs a follow-up today.';
  const overdue = hot.filter((e) => e.urgency === 'overdue').length;
  const urgent = hot.length - overdue;
  const parts = [];
  if (overdue) parts.push(`${overdue} overdue`);
  if (urgent) parts.push(`${urgent} urgent`);
  const names = [...new Set(hot.map((e) => e.company))].slice(0, 3);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `Most pressing today: ${parts.join(' and ')}. Start with ${list}.`;
}
