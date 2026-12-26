// The morning Today card: built only from local files (reminders, interviews, follow-ups, Claude tasks that
// need you), saved as {DATA}/today/YYYY-MM-DD.json and read back for Home. No network, no Claude, so it is free.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { briefing } from '../briefing.mjs';
import { daysBetween, longDate } from '../dates.mjs';
import { plural } from '../text.mjs';
import { isOn, tabShown } from '../modules.mjs';
import { tabOf } from '../tasks/tasks.mjs';
import { loadBook, openRows, groupBook } from '../data/reminders-book.mjs';
import { readTracker } from '../data/tracker.mjs';
import { upcomingInterviews } from '../data/interviews.mjs';
import { readSettings, writeSettings } from '../run/claude.mjs';
import { createState } from '../state.mjs';

export const KIND = 'morning-brief';
export const HOURS = Object.freeze([6, 7, 8, 9]);
const KEEP_ROWS = 20; // rows saved per group; Home shows 3 and "and N more"
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FILE = /^\d{4}-\d{2}-\d{2}\.json$/;
const dirOf = (dataDir) => join(dataDir, 'today');
const ago = (n) => (n === 1 ? '1 day ago' : `${n} days ago`);
export const hhmm = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// gather(dataDir, today, modules, needs) -> the plain input of buildCard. Throws, in plain words, when a file cannot be read.
// needs: [{ label, at }] Claude tasks that wait for a yes (read by the caller from the runs folder).
// due: the check-ins to make now (dueForCard in data/cadence.mjs, read by the caller), or null when not known.
export function gather(dataDir, today, modules, needs = [], due = null) {
  const x = { today, overdue: [], dueToday: [], upcoming: [], interviews: [], followUps: isOn(modules, 'career') ? null : [], needs: needs.filter((n) => tabShown(modules, n.tab)), reminders: isOn(modules, 'reminders'), career: isOn(modules, 'career') };
  if (x.reminders) {
    const book = loadBook(dataDir);
    if (book.tooBig) throw new Error('reminders.md is larger than 5 MB, so the card was not written. Open Reminders to tidy it.');
    const g = groupBook(openRows(book).filter((r) => tabShown(modules, r.module)), today);
    x.overdue = g.overdue;
    x.dueToday = g.today;
    x.upcoming = g.upcoming;
  }
  if (x.career) {
    const rows = readTracker(dataDir) ?? [];
    x.interviews = upcomingInterviews(dataDir, rows, today);
    x.followUps = due && due.map((e) => ({ company: e.company, next: e.nextFollowupDate ?? '' })).sort((a, b) => a.next.localeCompare(b.next));
  }
  return x;
}

// buildCard(input, writtenAt) -> the card. Pure. The first step follows a fixed rule and is never invented:
// the oldest overdue reminder, else an interview today, else the first item due today, else a Claude task that needs you.
export function buildCard(x, writtenAt = new Date()) {
  const t = x.today;
  const ivToday = x.interviews.filter((i) => i.date === t);
  const rem = (r, when) => ({ what: r.what, when, module: 'reminders', id: r.id, tab: String(r.module ?? '').toLowerCase() });
  const groups = [];
  const add = (key, rows) => { if (rows.length) groups.push({ key, count: rows.length, rows: rows.slice(0, KEEP_ROWS) }); };
  add('overdue', x.overdue.map((r) => rem(r, ago(daysBetween(r.date, t)))));
  add('today', [...ivToday.map((i) => ({ what: `Interview, ${i.company}`, when: i.time || 'today', module: 'career' })), ...x.dueToday.map((r) => rem(r, 'no time'))]);
  const late = (f) => (!f.next || f.next > t ? 'due now' : f.next === t ? 'due today' : `due ${ago(daysBetween(f.next, t))}`);
  add('followups', (x.followUps ?? []).map((f) => ({ what: `Follow up, ${f.company}`, when: late(f), module: 'career' })));
  add('needs', x.needs.map((n) => ({ what: n.label, when: n.at ? `waiting since ${hhmm(n.at)}` : 'waiting', module: 'tasks', tab: n.tab })));

  let first = null;
  if (x.overdue.length) first = { what: x.overdue[0].what, detail: `${plural(daysBetween(x.overdue[0].date, t), 'day')} overdue` };
  else if (ivToday.length) first = { what: `Interview, ${ivToday[0].company}`, detail: ivToday[0].time ? `today at ${ivToday[0].time}` : 'today' };
  else if (x.dueToday.length) first = { what: x.dueToday[0].what, detail: 'due today' };
  else if (x.needs.length) first = { what: x.needs[0].label, detail: 'waiting for your yes' };

  let summary = briefing({ today: t, overdue: x.reminders ? x.overdue.length : null, dueToday: x.dueToday.length, followUps: x.followUps?.length ?? null, interviews: x.interviews });
  if (x.needs.length) summary = `${summary === 'Nothing needs you today.' ? '' : `${summary} `}${plural(x.needs.length, x.needs.every((n) => (n.ai ?? 'claude') === 'claude') ? 'Claude task' : 'task')} ${x.needs.length === 1 ? 'needs' : 'need'} you.`;
  if (!groups.length) summary = 'Nothing needs you today.';
  if (x.career && x.followUps === null) summary = `${summary === 'Nothing needs you today.' ? '' : `${summary} `}The check-in dates could not be read.`;
  const ahead = [...x.upcoming.map((r) => ({ what: r.what, date: r.date })), ...x.interviews.filter((i) => i.date > t).map((i) => ({ what: `Interview, ${i.company}`, date: i.date }))]
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  const next = !groups.length && ahead ? `${ahead.what} on ${longDate(ahead.date)}` : null;
  return { v: 1, date: t, writtenAt: writtenAt.toISOString(), summary, first, next, groups, off: { reminders: !x.reminders, career: !x.career } };
}

// saveCard(dataDir, card): writes today/<date>.json whole through state.mjs (a temp file first). Returns the path.
export function saveCard(dataDir, card) {
  if (!DAY.test(card?.date ?? '')) throw new Error('The card has no valid date.');
  createState(dirOf(dataDir)).writeAtomic(`${card.date}.json`, `${JSON.stringify(card, null, 2)}\n`);
  return join(dirOf(dataDir), `${card.date}.json`);
}

const validCard = (c) => !!c && c.v === 1 && DAY.test(c.date) && typeof c.summary === 'string' && Array.isArray(c.groups)
  && c.groups.every((g) => g && typeof g.key === 'string' && Array.isArray(g.rows));

// readCard(dataDir, today) -> { card, fresh } for today's card, else the newest earlier one, else null. Never throws.
export function readCard(dataDir, today) {
  let names;
  try { names = readdirSync(dirOf(dataDir)).filter((n) => FILE.test(n) && n.slice(0, 10) <= today).sort().reverse(); } catch { return null; }
  for (const n of names.slice(0, 5)) {
    try {
      const card = JSON.parse(readFileSync(join(dirOf(dataDir), n), 'utf8'));
      if (validCard(card) && `${card.date}.json` === n) return { card, fresh: card.date === today };
    } catch { /* a damaged card is skipped */ }
  }
  return null;
}
export const hasCard = (dataDir, day) => existsSync(join(dirOf(dataDir), `${day}.json`));

// The Settings choice: { on, hour }. On at 7:00 unless changed. Stored in ui-state/settings.json as "morning".
export function readMorning(dataDir) {
  const m = readSettings(join(dataDir, 'ui-state')).morning;
  return { on: m?.on !== false, hour: HOURS.includes(m?.hour) ? m.hour : 7 };
}
export function setMorning(dataDir, { on, hour }) {
  writeSettings(join(dataDir, 'ui-state'), { morning: { on: on === true, hour: HOURS.includes(hour) ? hour : 7 } });
}
