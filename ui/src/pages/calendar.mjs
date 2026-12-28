// "Add to calendar": the check page, the saved page and the error pages. Plain data in, { title, body } out; the
// addresses, guards and writing are not here. Titles and text come from ics.mjs, so the page shows what the file holds.
import { app, html, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { titleOf, descriptionOf } from '../data/ics.mjs';
import { momentOf, zoneName, machineZone, nineHasPassed } from '../data/calendar-time.mjs';
import { longDate, friendlyDate } from '../dates.mjs';
import { alertLabel, alertOptions } from '../data/say-values.mjs';

const TITLE = 'Add to calendar';
const BACK = { job: 'Back to the job', list: 'Back to Follow-ups', reminders: 'Back to Reminders' };
const LENGTHS = [[30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1 and a half hours'], [120, '2 hours']];
const EVERY = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };

const backWords = (from) => app(BACK[from] ?? 'Back');
const header = (title, from, backHref, sub) => pageHeader({ title, sub, back: [backHref, backWords(from)] });
const note = (text, kind = '', role = 'note') => html`<div class="notice${kind ? ` notice-${kind}` : ''}" role="${role}"><div>${text}</div></div>`;
const hidden = (text) => html`<span class="private">${text}</span>`;

// A saved date that has passed counts as never added.
export const isUpdate = (record, today) => !!record?.saved && record.saved.date >= today;

// The wall date and time of a moment in a zone.
function wallOf(ms, zone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function lengthChoice({ date, time, minutes }, zone) {
  const start = momentOf(date, time, zone).ms;
  const option = ([value, words]) => {
    const end = wallOf(start + value * 60000, zone);
    return html`<label><input type="radio" name="minutes" value="${value}"${value === (minutes || 60) ? html` checked` : ''}> ${words}, until ${end.time}${end.date === date ? '' : ' the next day'}</label>`;
  };
  return html`<fieldset class="cal-choice"><legend>How long</legend><div class="cal-options">${LENGTHS.map(option)}</div></fieldset>`;
}

// Shown only when an alert was chosen, so it can be changed back. alert null: the usual ones are picked.
function alertChoice(alert) {
  const option = (value, words) => html`<option value="${value}"${value === (alert ?? '') ? html` selected` : ''}>${words}</option>`;
  return html`<label>Remind me <select name="alert">${option('', 'The usual ones')}${alertOptions(alert).map((m) => option(m, alertLabel(m)))}</select></label>`;
}

function facts(event, zone, addHref) {
  const { date, time, kind, place, now } = event;
  const when = html`${longDate(date)} ${date.slice(0, 4)}, ${time || 'whole day'}${time ? html`<small>${zoneName(date, zone, time)} (${zone}), the time on this Mac. Type the time as it is where you are, also when the interviewer is somewhere else.</small>` : ''}`;
  const where = place ? hidden(place) : html`No meeting link or place. <a href="${addHref}">Add one first</a>, or save without it.`;
  const lines = descriptionOf({ ...event, private: false }).split('\n').filter(Boolean);
  const passed = !time && now !== undefined && nineHasPassed(date, zone, now);
  const usual = time ? '1 day before and 1 hour before.' : 'At 9:00 on the day.';
  const alert = passed ? 'No alert: 9:00 today has passed.'
    : html`${time && event.alert !== undefined ? alertChoice(event.alert) : usual}<small>Some calendar apps use their own alert settings instead.</small>`;
  const open = (label, value) => html`<dt class="cal-open">${label}</dt><dd class="cal-open">${value}</dd>`;
  return html`<dl class="cal-facts"><dt>When</dt><dd>${when}</dd>${kind === 'interview' ? open('Where', where) : ''}${lines.length ? open('Text inside', hidden(lines.map((l, i) => html`${i ? html`<br>` : ''}${l}`))) : ''}<dt>Reminds you</dt><dd>${alert}</dd></dl>`;
}

function notices({ event, record, listState, today, repeat, changed, addHref }, zone) {
  const { kind, date, time } = event;
  const moment = time ? momentOf(date, time, zone) : null;
  const old = isUpdate(record, today) ? record.saved : null;
  return [
    changed ? note('This date changed while you were looking. Check it again.', '', 'alert') : '',
    listState === 'broken' ? note('Ownbuddy cannot read its list of calendar files, so it cannot say which dates you added. You can still save a file.') : '',
    kind === 'interview' && !time ? note(html`No time yet. This will be a whole-day entry. <a href="${addHref}">Add the time first</a> if you know it.`) : '',
    old ? note(html`You saved a file on ${friendlyDate(old.on, today)} for ${hidden(`${friendlyDate(old.date, today)}${old.time ? `, ${old.time}` : ''}`)}. Open the new one the same way. If you see two, delete the old one.`, 'info') : '',
    EVERY[repeat] ? note(`This reminder repeats every ${EVERY[repeat]}. The file holds only the next date. Add the one after when you have marked this one done.`, 'info') : '',
    moment?.kind === 'skipped' ? note(`${time} does not exist on ${friendlyDate(date, today)}, because the clocks go forward. The file uses ${moment.time}.`) : '',
    moment?.kind === 'twice' ? note(`${time} happens twice on ${friendlyDate(date, today)}, because the clocks go back. The file uses the first one.`) : '',
  ];
}

// data: { event, record, listState, repeat (what calendarEvents gives), today, from: 'job' | 'list' | 'reminders',
//   backHref, addHref (the interview's row), action, csrf, seen, changed }
// event.minutes, event.private and event.alert are the choices shown as chosen.
export function checkPage(data) {
  const { event, from, backHref, action, csrf, seen, record, today } = data;
  const zone = event.zone ?? machineZone();
  const body = html`${header(TITLE, from, backHref, 'Check what goes in. Then save the file.')}${notices(data, zone)}<form class="card confirm cal-check" method="post" action="${action}">${csrfInput(csrf)}<input type="hidden" name="seen" value="${seen}">
<p class="cal-mask-note note safe">Private details are hidden on screen. The file still holds them.</p>
<p class="confirm-sentence cal-open">${hidden(titleOf({ ...event, private: false }))}</p><p class="confirm-sentence cal-private">${titleOf({ ...event, private: true })}</p>
${facts(event, zone, data.addHref)}${event.time ? lengthChoice(event, zone) : ''}<fieldset class="cal-choice"><legend>Privacy</legend><label><input type="checkbox" name="private"${event.private ? html` checked` : ''}> Keep it private</label><p class="note safe">For a calendar others can see. The title is only "Appointment". No company, role, link, place or text.</p></fieldset>
<p class="note safe">${event.kind === 'reminder' ? 'Not in the file: your note on this reminder, or the address of Ownbuddy.' : html`Not in the file: salary, your notes, score, CV, contacts, or the address of Ownbuddy.`}</p>
<div class="confirm-buttons"><button type="submit" class="btn btn-primary">${isUpdate(record, today) ? 'Save the updated file' : 'Save calendar file'}</button><a class="btn btn-quiet" href="${backHref}">Cancel</a></div></form>`;
  return { title: TITLE, body };
}

const HOW = [
  ['Apple Calendar on this Mac', 'Double-click the file. Pick a calendar, then press OK. If you use iCloud Calendar, it also shows on your iPhone.'],
  ['Google Calendar', 'Use a computer. Open Google Calendar, then Settings, then Import and export. Choose the file, pick a calendar and press Import. Your phone shows it after it syncs.'],
  ['Outlook', 'Double-click the file, then save the entry. In Outlook on the web: open the calendar, choose Add calendar, then Upload from file. The steps can differ between versions.'],
  ['Get it on your phone', 'Send the file to your phone yourself, for example with AirDrop or in an email to yourself. Then open it on the phone. If the phone cannot open it, use the computer steps above.'],
];

// On a paired phone the file is already on the phone: the iPhone's own steps come first.
const PHONE_HOW = [
  ['Calendar on this iPhone', 'In Safari, tap the file in your downloads, or press Open. Pick a calendar, then press Add.'],
  ['Google Calendar', 'Use your Mac, and save the calendar file there. Open Google Calendar, then Settings, then Import and export. Choose the file, pick a calendar and press Import. Your phone shows it after it syncs.'],
  ['Outlook', 'Use your Mac, and save the calendar file there. In Outlook on the web: open the calendar, choose Add calendar, then Upload from file. The steps can differ between versions.'],
];

// data: { name (file name), fileHref, from, backHref, updated, noted (false: the list could not be written), phone }
// refresh is the address the page frame loads by itself, so the download starts.
export function savedPage({ name, fileHref, from, backHref, updated = false, noted = true, inApp = false, phone = false }) {
  const title = 'Now open the file';
  const body = html`${header(title, from, backHref)}${note(html`Calendar file made: ${hidden(name)}. ${inApp ? 'It is saved in Downloads.' : 'Your browser saves it, usually in Downloads.'} It is not in your calendar until you open it.`, 'success', 'status')}${updated ? note('Many calendars replace the old entry. If you see two, delete the old one.', 'info') : ''}${noted ? '' : note('Ownbuddy could not note that you made this file, so it cannot tell you later if the date moves.')}
<p><a class="rf-link" href="${fileHref}">Nothing downloaded? Download the file</a></p>
${(phone ? PHONE_HOW : HOW).map(([summary, text], i) => html`<details class="fold"${i ? '' : html` open`}><summary>${summary}</summary><p>${text}</p></details>`)}
<div class="confirm-buttons"><a class="btn btn-primary" href="${backHref}">${backWords(from)}</a></div>`;
  return { title, body, refresh: fileHref };
}

// The answers of calendarEvents that are not 'ok', and the two failures of saving.
const ERRORS = {
  missing: () => note('This date is not there any more. Nothing was saved.', '', 'alert'),
  past: () => note('This date has passed, so there is nothing to add.', '', 'alert'),
  nodate: () => note('This has no date yet. Add a date first.'),
  unreadable: () => note('This date cannot be read. Edit it first.'),
  due: () => note('This check-in is due now, so there is nothing to add to a calendar.'),
  make: () => note('Could not make the calendar file. Nothing was saved. Try again.', 'danger', 'alert'),
  broken: (file) => note(html`Ownbuddy could not read ${hidden(file)}. Nothing was changed. Ask Claude to fix the file.`, 'danger', 'alert'),
  tooBig: (file) => tooBigNote(file),
};

// data: { from, backHref, file (the file name, for 'broken' and 'tooBig') }
export function errorPage(kind, { from, backHref, file }) {
  return { title: TITLE, body: html`${header(TITLE, from, backHref)}${ERRORS[kind](file)}` };
}
