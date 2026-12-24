// What Next up shows, worked out from data the page has already read. Pure: it reads and writes nothing.
import { addDays, localToday } from '../dates.mjs';
import { bookedOf } from './interview-notes.mjs';

export const LIST = 12; // one "line" of jobs
export const PRIORITY = 6; // places for offers, interviews, replies and filled forms

const lower = (s) => String(s ?? '').trim().toLowerCase();

// The numbers of jobs moved on with "Later", from ?skip=57,61. Anything that is not such a list means none.
export function parseSkip(text) {
  const t = String(text ?? '');
  return t.length <= 2000 && /^\d{1,6}(,\d{1,6})*$/.test(t) ? [...new Set(t.split(',').map(Number))] : [];
}

const COUNTED = new Set(['status', 'followup-log', 'followup-snooze']);

// Changes made from Next up today (the change log), less the ones undone.
export function doneToday(entries, today) {
  const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? '' : localToday(d); };
  const done = [];
  for (const e of [...(entries ?? [])].sort((a, b) => String(a.time).localeCompare(String(b.time)))) {
    if (!e?.ok || day(e.time) !== today) continue;
    if (e.action === 'status-undo') {
      const at = done.map((x) => x.action === 'status' && x.change?.num === e.undid?.num).lastIndexOf(true);
      if (at >= 0) done.splice(at, 1);
    } else if (e.back === '/career' && COUNTED.has(e.action)) done.push(e);
  }
  return done.length;
}

// The list, in order: offers, interviews today or tomorrow, replies with no booked interview, filled forms (together at
// most PRIORITY), then one overdue check-in and one decision in turn. Each job once, at most LIST.
// handled: how many cards were dealt with already (done today or moved on), so the turn carries on over page loads.
// rows: the tracker; interviews: upcoming, soonest first; overdue: check-in entries in their order; decisions: rows, best
// first; filled: one click jobs with status "filled"; skip: numbers moved on with Later.
export function focusList({ rows, interviews = [], overdue = [], decisions = [], filled = [], today, skip = [], handled = 0 }) {
  const byNum = new Map();
  for (const r of rows ?? []) if (r.num !== null && !r.dup) byNum.set(r.num, r);
  const used = new Set(skip);
  const take = (type, num, extra = {}) => {
    const row = byNum.get(num);
    if (!row || used.has(num)) return null;
    used.add(num);
    return { type, num, row, ...extra };
  };
  const newest = [...byNum.values()].sort((a, b) => b.num - a.num);
  const tomorrow = addDays(today, 1);
  const first = [];
  const put = (item) => { if (item && first.length < PRIORITY) first.push(item); };
  for (const r of newest) if (lower(r.status) === 'offer') put(take('offer', r.num));
  for (const i of interviews) {
    if (i.date !== today && i.date !== tomorrow) continue;
    const num = i.num ?? newest.find((r) => lower(r.company) === lower(i.company) && ['responded', 'assessment', 'interview', 'offer'].includes(lower(r.status)))?.num;
    put(take('interview', num, { interview: i }));
  }
  for (const r of newest) if (lower(r.status) === 'responded' && !bookedOf(r.notes).length) put(take('reply', r.num));
  for (const job of filled) {
    const num = Number(job.n);
    if (lower(byNum.get(num)?.status) === 'evaluated') put(take('filled', num, { job })); // any other status: it was sent or closed
  }
  const items = [...first];
  const queues = [overdue.map((e) => ['checkin', e.num, { entry: e }]), decisions.map((r) => ['decide', r.num, {}])];
  const at = [0, 0];
  for (let turn = handled % 2; items.length < LIST && (at[0] < queues[0].length || at[1] < queues[1].length); turn = 1 - turn) {
    const queue = queues[turn];
    let item = null;
    while (!item && at[turn] < queue.length) item = take(...queue[at[turn]++]);
    if (item) items.push(item);
  }
  return items.slice(0, LIST);
}
