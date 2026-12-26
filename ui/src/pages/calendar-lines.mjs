// The "Add to calendar" controls on cards and rows, and the "delete it by hand" notices. Both looks use these, so both
// say the same. Nothing here writes. The words and states are shared by the interview card, check-in and reminder rows.
import { app, html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { friendlyDate, localToday } from '../dates.mjs';
import { calendarEvents, onOf } from '../data/calendar-events.mjs';
import { recordsFor, stateOf } from '../data/calendar-list.mjs';
import { bookedOf } from '../data/interview-notes.mjs';

const ENDED = new Set(['rejected', 'discarded', 'skip']);
const readers = new WeakMap();

// One calendarEvents per page: every control of a page shares it, so each file is read once.
export function calendarFor(ctx) {
  if (!readers.has(ctx)) {
    // Pages get no clock of their own. Without one, calendarEvents would take it to be 00:00 all day.
    const now = ctx.now ?? (ctx.today === localToday() ? Date.now : undefined);
    readers.set(ctx, calendarEvents({ dataDir: ctx.dataDir, today: ctx.today, now, zone: ctx.zone, scriptReads: ctx.scriptReads }));
  }
  return readers.get(ctx);
}

// { num, what: 'interview' | 'checkin', on } for a job, or { id } for a reminder. from: 'list' | 'reminders'.
export function calendarHref({ num, id, what, on, from }) {
  const base = id !== undefined ? `/reminders/${id}/calendar` : `/career/applications/${num}/calendar`;
  const query = new URLSearchParams({ ...(what ? { what } : {}), ...(on ? { on } : {}), ...(from ? { from } : {}) }).toString();
  return query ? `${base}?${query}` : base;
}

export const stateOfFound = (found, today) => stateOf(found.record, found.current, today);
const LINK_WORDS = { none: 'Add to calendar', added: 'Save it again', moved: 'Get the updated file', changed: 'Get the updated file' };
export const linkWords = (state) => LINK_WORDS[state];

// ending names the thing for a screen reader: "Example Co interview, 29 December".
export const calendarLink = ({ href, state, ending, cls = 'rf-link' }) => html`<a class="${cls}" href="${href}">${linkWords(state)}<span class="visually-hidden">: ${ending}</span></a>`;

// short: the reminder row.
export const addedNote = (record, today, { short = false } = {}) => (short
  ? html`<span class="note">Added ${friendlyDate(record.saved.on, today)}</span>`
  : html`<span class="note">Added to a calendar file on ${friendlyDate(record.saved.on, today)}.</span>`);
export const DETAILS_CHANGED = 'The details changed after you saved the file.';

// The status and link of a check-in or reminder row, to put in .cal-line or .cal-due. [] when nothing can be added.
export function rowControl(found, { href, ending, today, short = false }) {
  if (found.answer !== 'ok') return [];
  const state = stateOfFound(found, today);
  let status = '';
  if (state === 'added') status = addedNote(found.record, today, { short });
  if (state === 'changed') status = html`<span class="note">${DETAILS_CHANGED}</span>`;
  // Wrapped: in .cal-due every child is a block, and the tag must not stretch.
  if (state === 'moved') status = html`<span><span class="tag tag-warning">Calendar may have the old date</span></span>`;
  return [status, status ? ' ' : '', calendarLink({ href, state, ending })];
}

// A warning with its "I have deleted it" button. No action: the words alone (a job number used by two rows).
export function byHandNotice({ text, action, csrf, button = 'I have deleted it' }) {
  const form = action ? html`<form method="post" action="${action}" class="row-form">${csrfInput(csrf)}<button type="submit" class="btn btn-secondary btn-sm">${button}</button></form>` : '';
  return html`<div class="notice" role="note"><div>${text} ${form}</div></div>`;
}

const savedWhen = (s, today) => [friendlyDate(s.date, today), s.time].filter(Boolean).join(', ');
const isShared = (ctx, row, rows) => (rows ?? []).filter((r) => r.num === row.num).length > 1;

// The status and button of one interview date, on the card and in the "next days" list.
function interviewControl(found, company, today) {
  if (!found || (found.answer !== 'ok' && found.answer !== 'past')) return [];
  const state = stateOfFound(found, today);
  const moved = state === 'moved'
    ? html`<div class="notice" role="note"><div>Your calendar may still have the old time: <span class="private">${savedWhen(found.record.saved, today)}</span>.</div></div>` : '';
  if (found.answer === 'past') return [moved, html`<p class="note">This date has passed.</p>`];
  const { date, time } = found.current;
  const href = calendarHref({ num: found.ident.num, what: 'interview', on: found.on });
  const link = calendarLink({ href, state, ending: `${company} interview, ${friendlyDate(date, today)}`, cls: 'btn btn-secondary btn-sm' });
  const changed = state === 'changed' ? html`<div class="notice" role="note"><div>${DETAILS_CHANGED}</div></div>` : '';
  return [moved, changed, state === 'added' ? html`<p>${addedNote(found.record, today)}</p>` : '', link,
    state === 'none' && !time ? html`<p class="note">No time yet. Add it below first, or add a whole day.</p>` : ''];
}

// The first line of a date on the Interviews card. b is one of bookedOf(row.notes).
export function interviewLine(row, b, entries, today) {
  const found = entries.find((e) => e.ident.key === b.note);
  const when = [friendlyDate(b.date, today), b.time ? b.time.padStart(5, '0') : 'no time yet'].join(', ');
  return html`<div class="cal-line"><p class="cal-when"><span class="private">${when}${b.round ? ` · ${b.round}` : ''}</span></p>${interviewControl(found, row.company, today)}</div>`;
}

// Interviews a calendar file was made for that are not in this job's dates any more.
export function removedInterviews(row, { entries, oldRead }, ctx, rows) {
  if (ENDED.has(String(row.status).toLowerCase())) return []; // the closed notice says it
  const booked = bookedOf(row.notes);
  const present = new Set([...booked.map((b) => b.note), ...entries.map((e) => e.ident.key)]);
  const bookedDays = new Set(booked.map((b) => b.date));
  return recordsFor(calendarFor(ctx).list().events, row.num, row.company)
    .filter((r) => r.kind === 'interview' && !present.has(r.key) && stateOf(r, null, ctx.today) === 'gone')
    // An older note: not judged when the notes are not read, nor when that day is now typed in the form.
    .filter((r) => !r.key.startsWith('old ') || (oldRead && !bookedDays.has(r.saved.date)))
    .map((r) => byHandNotice({
      text: html`Your calendar may still have an interview you removed: <span class="private">${[savedWhen(r.saved, ctx.today), r.saved.round].filter(Boolean).join(', ')}</span>. Delete it there by hand.`,
      action: isShared(ctx, row, rows) ? '' : calendarHref({ num: row.num, what: 'interview', on: onOf(r.key) }).replace('?', '/gone?'),
      csrf: ctx.csrf,
    }));
}

// The button after an entry of "Interviews in the next N days" that is not on the card. [] when there is none.
export function upcomingControl(row, i, ctx) {
  const found = calendarFor(ctx).interviewsOf(row.num).entries.find((e) => e.old && e.current.date === i.date && e.current.time === i.time);
  return found ? interviewControl(found, row.company, ctx.today) : [];
}

// Under the route line of an ended job: what a calendar may still hold. '' when nothing.
export function closedNotice(row, ctx, rows) {
  if (!ENDED.has(String(row.status).toLowerCase())) return '';
  const ahead = recordsFor(calendarFor(ctx).list().events, row.num, row.company)
    .filter((r) => r.saved && r.saved.date >= ctx.today)
    .sort((a, b) => b.kind.localeCompare(a.kind) || a.saved.date.localeCompare(b.saved.date)); // interviews first
  if (!ahead.length) return '';
  const them = ahead.length === 1 ? 'it' : 'them';
  // Only the dates are private: the new look says "check-in" for "follow-up", but leaves private blocks alone.
  const list = ahead.map((r, i) => [i ? '; ' : '', app(r.kind === 'checkin' ? 'follow-up' : 'interview'), html`, <span class="private">${savedWhen(r.saved, ctx.today)}</span>`]);
  return byHandNotice({
    text: html`This job is closed. Your calendar may still have: ${list}. Delete ${them} there by hand.`,
    action: isShared(ctx, row, rows) ? '' : `${calendarHref({ num: row.num })}/gone`,
    csrf: ctx.csrf,
    button: `I have deleted ${them}`,
  });
}
