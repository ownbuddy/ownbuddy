// The Reminders tab: tiles, quick add, tab chips, search, grouped open list with Done / Snooze / Open,
// the Done list with Undo (?show=done), one reminder's page and the delete question. All plain forms.
import { app, section, table, empty, html, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { pageNotice } from '../preview.mjs';
import { addDays, longDate, friendlyDate } from '../dates.mjs';
import { loadBook, groupBook, openRows, findRow, tabOfModule, tabLabel, TABS, REPEATS } from '../data/reminders-book.mjs';
import { askBox } from './ask-box.mjs';
import { readDue } from './career.mjs';
import { readTracker } from '../data/tracker.mjs';
import { aiOfTask } from '../ai-words.mjs';
import { readList, recordFor, stateOf } from '../data/calendar-list.mjs';
import { CAL_REMINDER } from '../routes.mjs';
import { calendarFor, calendarHref, calendarLink, rowControl, stateOfFound, addedNote, DETAILS_CHANGED } from './calendar-lines.mjs';

const MISSING = 'No reminders file yet. Reminders you add will appear here.';
const emptyWords = (ctx) => `No reminders yet. Nothing to remember. Add one above or tell ${aiOfTask(ctx, 'reminder-draft').name} 'remind me to...'`;
const SAID = /^(?:Added|Done|Saved|Deleted|Open again|Moved to \d{4}-\d{2}-\d{2})\.(?: Your calendar may still have (?:it|the next one)\. Delete it there by hand\.)?(?: The next one is on \d{4}-\d{2}-\d{2}\.| When it is paid, press Mark paid under Expenses, Bills\.| This date has passed, so it shows as overdue\.)?(?: Its (?:time|alert) could not be kept\.)?$/;
const MODULE_OPTIONS = [['other', 'Mine'], ['career', 'Job hunt'], ['letters', 'Documents'], ['people', 'Friends & family'], ['expenses', 'Expenses']];
const repeatWord = (r) => (r === 'none' ? 'Does not repeat' : `Every ${{ daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[r]}`);

const saidNote = (ctx) => { const s = ctx.query?.get('said') ?? ''; return SAID.test(s) ? notice(s, 'success') : ''; };
const options = (list, current) => list.map(([v, l]) => html`<option value="${v}"${v === current ? html` selected` : ''}>${l}</option>`);
const repeatOptions = (current) => options(REPEATS.map((r) => [r, r === 'none' ? 'No repeat' : r[0].toUpperCase() + r.slice(1)]), current);
const moduleValue = (m) => (tabOfModule(m) === 'mine' ? 'other' : tabOfModule(m));

function actions(r, ctx, back) {
  const c = csrfInput(ctx.csrf);
  const b = html`<input type="hidden" name="back" value="${back}">`;
  return html`<div class="rem-actions">
<form method="post" action="/reminders/done/${r.id}">${c}${b}<button type="submit" class="btn btn-sm btn-primary">Done</button></form>
<form method="post" action="/reminders/snooze/${r.id}" class="rem-snooze">${c}${b}<label class="visually-hidden" for="s-${r.id}">Snooze until</label><select id="s-${r.id}" name="when"><option value="tomorrow">Tomorrow</option><option value="week">Next week</option></select><input type="date" name="date" aria-label="Or pick a date" min="${r.date > ctx.today ? r.date : ctx.today}"><button type="submit" class="btn btn-sm btn-secondary">Snooze</button></form>
<a class="btn btn-sm btn-quiet" href="/reminders/${r.id}">Edit</a></div>`;
}
const dueCell = (r, time) => (r.badDate ? `${r.due} (date not readable)` : r.due ? `${r.due}${time ? `, ${time}` : ''}` : 'No date');

// A reminder's time and alert are kept in the calendar list, not in reminders.md.
export const identOf = (id) => ({ kind: 'reminder', num: null, company: null, key: id });
export const recordOf = (events, id) => recordFor(events, identOf(id));
const timeOf = (r, ctx) => (r.date ? recordOf(calendarFor(ctx).list().events, r.id)?.time : undefined);

export const BY_HAND = 'Your calendar may still have it. Delete it there by hand.';
export const NEXT_BY_HAND = 'Your calendar may still have the next one. Delete it there by hand.';
// A calendar file was made and its date is today or later. An interview's reminder has no record of its own.
export function calendarInReach(dataDir, id, today) {
  const record = recordOf(readList(dataDir).events, id);
  return stateOf(record, null, today) === 'gone';
}

// What a reminder's calendar link needs, or null when there is none. The id "done" or "new" is an address of its own.
function inCalendar(r, ctx) {
  const href = calendarHref({ id: r.id });
  if (!CAL_REMINDER.test(href)) return null;
  const found = calendarFor(ctx).reminder(r.id);
  if (found.answer !== 'ok') return null;
  return { found, href, ending: `${r.what}, ${friendlyDate(found.current.date, ctx.today)}`, today: ctx.today };
}
// The link sits under the date, not among the buttons. The id is where Back and Cancel return.
function dueWithLink(r, ctx) {
  const c = inCalendar(r, ctx);
  const words = dueCell(r, timeOf(r, ctx));
  return c ? html`<div class="cal-due" id="rem-${r.id}"><span>${words}</span>${rowControl(c.found, { ...c, short: true })}</div>` : words;
}
function calendarButton(r, ctx) {
  const c = inCalendar(r, ctx);
  if (!c) return '';
  const state = stateOfFound(c.found, c.today);
  const status = { added: () => addedNote(c.found.record, c.today), changed: () => html`<span class="note">${DETAILS_CHANGED}</span>`, moved: () => html`<span class="tag tag-warning">Calendar may have the old date</span>` }[state]?.();
  return html`<p class="cal-line">${status ? [status, ' '] : ''}${calendarLink({ ...c, state, cls: 'btn btn-secondary' })}</p>`;
}
const rowsOf = (list, ctx, back) => list.map((r) => [dueWithLink(r, ctx), r.what, tabLabel(r.module), r.repeat === 'none' ? '' : repeatWord(r.repeat), r.note, actions(r, ctx, back)]);
// Where a reminder came from: a link, a plain word or a sentence, never the path of a file.
function cameFrom(r) {
  if (/^\/letters\/[a-z0-9][a-z0-9-]{0,70}$/.test(r.link)) return html`<a href="${r.link}">Open the letter it came from</a>`;
  if (/^\/career\/applications\/\d{1,6}$/.test(r.link)) return html`<a href="${r.link}">Open the job</a>`;
  const from = r.link || r.source || 'Not known';
  if (/^https?:\/\//.test(from) || !/[/\\]|\.(md|pdf|txt|csv|docx?|png|jpe?g)$/i.test(from)) return from;
  return /(^|\/)letters\//.test(from) ? html`<a href="/letters">A letter in Documents</a>` : 'A file in your data folder';
}

const group = (title, list, ctx, back) => (list.length ? section(`${title} (${list.length})`, () => html`<div class="long-text">${table(['Due', 'What', 'Tab', 'Repeats', 'Note', ''], rowsOf(list, ctx, back))}</div>`) : '');

function quickAdd(ctx, back) {
  return html`<form method="post" action="/reminders/new" class="rem-add card" aria-label="Add a reminder">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${back}">
<label class="rem-what">What <input name="what" type="text" required maxlength="300" placeholder="Renew the passport"></label>
<label>Due <input name="due" type="date"></label>
<label>Repeat <select name="repeat">${repeatOptions('none')}</select></label>
<label>Tab <select name="module">${options(MODULE_OPTIONS, 'other')}</select></label>
<button type="submit" class="btn btn-primary">Add</button></form>`;
}

function hrefWith(ctx, changes) {
  const q = new URLSearchParams();
  for (const k of ['tab', 'q', 'show']) { const v = k in changes ? changes[k] : ctx.query?.get(k); if (v) q.set(k, v); }
  const s = q.toString();
  return `/reminders${s ? `?${s}` : ''}`;
}

// The follow-ups the Job hunt works out by itself. They are not rows of the reminders file: they are done on their own page.
async function jobFollowUps(ctx, tab, q) {
  if (!ctx.modules?.career || q || (tab && tab !== 'career')) return '';
  const all = (await readDue(ctx, readTracker(ctx.dataDir) ?? [])).all ?? [];
  const soon = all.filter((e) => e.urgency === 'overdue' || e.urgency === 'urgent' || (e.nextFollowupDate && e.nextFollowupDate <= addDays(ctx.today, 14))).slice(0, 10);
  if (!soon.length) return '';
  return section(app('Follow-ups from Job hunt'), () => html`${table(['Due', 'Company', 'Role'], soon.map((e) => [e.nextFollowupDate && e.nextFollowupDate > ctx.today ? e.nextFollowupDate : 'Now', e.company, e.role]))}<p class="note"><a href="/career/follow-ups">Write, log or move them in Job hunt</a></p>`);
}

export async function render(ctx) {
  const book = loadBook(ctx.dataDir);
  const today = ctx.today;
  const showDone = ctx.query?.get('show') === 'done';
  const tab = TABS.some(([k]) => k === ctx.query?.get('tab')) ? ctx.query.get('tab') : '';
  const q = (ctx.query?.get('q') ?? '').trim().slice(0, 100);
  const back = hrefWith(ctx, {});
  const match = (r) => (!tab || tabOfModule(r.module) === tab) && (!q || `${r.what} ${r.note}`.toLowerCase().includes(q.toLowerCase()));
  const open = openRows(book);
  const all = groupBook(open, today);
  const week = open.filter((r) => r.date && r.date >= today && r.date <= addDays(today, 7)).length;
  const tile = (label, n, cls = '') => html`<div class="stat${cls}"><span class="stat-label">${label}</span><span class="stat-value">${n}</span></div>`;
  const tiles = html`<div class="stat-grid rem-tiles">${tile('Overdue', all.overdue.length, all.overdue.length ? ' rem-hot' : '')}${tile('Today', all.today.length)}${tile('This week', week)}${tile('No date', all.undated.length)}</div>`;
  const chip = (k, label) => html`<a href="${hrefWith(ctx, { tab: k })}"${k === tab ? html` aria-current="page"` : ''}>${label} <span class="utab-count">${open.filter((r) => !k || tabOfModule(r.module) === k).length}</span></a>`;
  const filters = html`<div class="rem-filters"><nav class="utabs" aria-label="Filter by tab">${chip('', 'All')}${TABS.map(([k, l]) => chip(k, l))}</nav>
<form method="get" action="/reminders" class="search" role="search"><label for="q" class="visually-hidden">Search</label><input type="search" id="q" name="q" value="${q}" maxlength="100" placeholder="Search reminders">${tab ? html`<input type="hidden" name="tab" value="${tab}">` : ''}${showDone ? html`<input type="hidden" name="show" value="done">` : ''}</form></div>
<nav class="tabs" aria-label="Open or done"><a href="${hrefWith(ctx, { show: '' })}"${showDone ? '' : html` aria-current="page"`}>Open</a><a href="${hrefWith(ctx, { show: 'done' })}"${showDone ? html` aria-current="page"` : ''}>Done</a></nav>`;
  const head = html`${pageNotice(ctx.map, 'reminders')}<h1>Reminders</h1><p class="page-sub">See what is due, tick it off or push it, and add one in seconds.</p>${saidNote(ctx)}`;
  if (book.tooBig) return { title: 'Reminders', body: html`${head}${tooBigNote(book.tooBig)}` };
  if (showDone) return { title: 'Done reminders', body: html`${head}${filters}${doneList(book, ctx, match, back)}` };
  const shown = groupBook(open.filter(match), today);
  const any = Object.values(shown).some((l) => l.length);
  const list = !book.found ? empty(MISSING) : !open.length ? empty(emptyWords(ctx)) : !any ? empty('No reminders match.')
    : html`${group('Overdue', shown.overdue, ctx, back)}${group('Today', shown.today, ctx, back)}${group('Upcoming, next 14 days', shown.upcoming, ctx, back)}${group('Later', shown.later, ctx, back)}${group('No date', shown.undated, ctx, back)}`;
  const recent = [...book.done].sort(byDoneOn).slice(0, 5);
  const lately = recent.length ? section('Done lately', () => html`<div class="long-text">${table(['Due', 'What', 'Tab', 'Done on'], recent.map((r) => [dueCell(r, timeOf(r, ctx)), r.what, tabLabel(r.module), r.doneOn]))}</div><p class="note"><a href="/reminders?show=done">See all done reminders</a></p>`) : '';
  return {
    title: 'Reminders',
    body: html`${head}${tiles}${quickAdd(ctx, back)}${askBox('reminders', ctx)}${filters}${list}${await jobFollowUps(ctx, tab, q)}${lately}`,
  };
}

const byDoneOn = (a, b) => { const x = /^\d{4}-\d{2}-\d{2}/.exec(a.doneOn)?.[0], y = /^\d{4}-\d{2}-\d{2}/.exec(b.doneOn)?.[0]; return x && y ? y.localeCompare(x) : x ? -1 : y ? 1 : 0; };

function doneList(book, ctx, match, back) {
  const from = addDays(ctx.today, -90);
  const rows = book.done.filter((r) => match(r) && !(/^\d{4}-\d{2}-\d{2}/.test(r.doneOn) && r.doneOn.slice(0, 10) < from)).sort(byDoneOn);
  const undoBtn = (r) => html`<form method="post" action="/reminders/undo/${r.id}">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${back}"><button type="submit" class="btn btn-sm btn-secondary">Undo</button></form>`;
  return section('Done in the last 90 days', () => html`<div class="long-text">${table(['Due', 'What', 'Tab', 'Done on', 'Note', ''], rows.map((r) => [dueCell(r, timeOf(r, ctx)), r.what, tabLabel(r.module), r.doneOn, r.note, undoBtn(r)]), 'Nothing marked done in the last 90 days.')}</div>`);
}

// GET /reminders/<id>
export function renderDetail(ctx) {
  const book = loadBook(ctx.dataDir);
  const r = findRow(book, ctx.params.id);
  const back = ['/reminders', 'Reminders'];
  if (!r) return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Reminder not found', back })}<p class="empty">This reminder is not there any more.</p>` };
  const c = csrfInput(ctx.csrf);
  const isOpen = r.list === 'open';
  const time = timeOf(r, ctx);
  // Always there, so a cleared time can be set again. Not on an interview's line: the interview holds its time.
  const timeBox = !/^interview:\d/.test(r.source ?? '') && calendarFor(ctx).list().state === 'ok';
  const facts = html`<div class="long-text">${table(['What', 'Value'], [
    ['Due', r.date ? `${dueCell(r, time)} (${longDate(r.date)})` : dueCell(r)], ['Repeats', repeatWord(r.repeat)], ['Tab', tabLabel(r.module)],
    ['Status', isOpen ? 'Open' : `Done on ${r.doneOn || 'an unknown day'}`], ['Came from', cameFrom(r)], ['Note', r.note || '-'],
  ], '', { stack: false })}</div>`;
  const history = book.history.filter((h) => h.id === r.id);
  const buttons = isOpen
    ? actions(r, ctx, `/reminders/${r.id}`)
    : html`<form method="post" action="/reminders/undo/${r.id}">${c}<input type="hidden" name="back" value="/reminders"><button type="submit" class="btn btn-secondary">Undo, make it open again</button></form>`;
  return {
    title: 'Reminder',
    body: html`${pageHeader({ title: r.what, back })}${saidNote(ctx)}${buttons}${isOpen ? calendarButton(r, ctx) : ''}${facts}
${section('History', () => (history.length ? html`<ul class="timeline">${history.map((h) => html`<li><strong>${h.date}</strong> ${h.text}</li>`)}</ul>` : empty('Added before the app kept a history.')))}
${section('Edit', () => html`<form method="post" action="/reminders/edit/${r.id}" class="rem-edit card">${c}
<label>What <input name="what" type="text" required maxlength="300" value="${r.what}"></label>
<label>Due <input name="due" type="date" value="${r.date ?? ''}"></label>${timeBox ? html`
<label>Time (optional) <input name="time" type="time" value="${time ?? ''}"></label>` : ''}
<label>Repeat <select name="repeat">${repeatOptions(r.repeat)}</select></label>
<label>Tab <select name="module">${options(MODULE_OPTIONS, moduleValue(r.module))}</select></label>
<label>Note <input name="note" type="text" maxlength="500" value="${r.note}"></label>
<div class="confirm-buttons"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-danger" href="/reminders/${r.id}/delete">Delete</a></div></form>`)}`,
  };
}

// GET /reminders/<id>/delete
export function renderDelete(ctx) {
  const r = findRow(loadBook(ctx.dataDir), ctx.params.id);
  const back = [`/reminders/${ctx.params.id}`, 'Back'];
  if (!r) return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Reminder not found', back: ['/reminders', 'Reminders'] })}<p class="empty">This reminder is not there any more.</p>` };
  const c = csrfInput(ctx.csrf);
  return {
    title: 'Delete reminder?',
    body: html`${pageHeader({ title: 'Delete this reminder?', back })}<section class="confirm card">
<p class="confirm-sentence">${r.what}</p><p class="note">It is removed from your list for good. To keep it, mark it Done instead.</p>${calendarInReach(ctx.dataDir, r.id, ctx.today) ? html`<p class="note">${BY_HAND}</p>` : ''}
<div class="confirm-buttons"><form method="post" action="/reminders/delete/${r.id}">${c}<button type="submit" class="btn btn-danger">Yes, delete it</button></form>
<form method="post" action="/reminders/delete/${r.id}">${c}<button type="submit" name="cancel" value="1" class="btn btn-quiet">Keep it</button></form></div></section>`,
  };
}
