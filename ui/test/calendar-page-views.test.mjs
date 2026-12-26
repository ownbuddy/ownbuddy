// The check, saved and error pages of "Add to calendar", drawn from plain data. All data is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPage, savedPage, errorPage, isUpdate } from '../src/pages/calendar.mjs';
import { titleOf, descriptionOf } from '../src/data/ics.mjs';
import { layout } from '../src/shell.mjs';

const ZONE = 'Europe/Berlin';
const TODAY = '2026-12-26';
const NOW = Date.parse('2026-12-26T10:54:00Z'); // 11:54 in Berlin
const interview = { kind: 'interview', date: '2026-12-29', time: '14:00', minutes: 60, company: 'Example Co', role: 'Baker', round: 'Second round', place: 'https://meet.example.com/abc', zone: ZONE, now: NOW, private: false };
const checkin = { kind: 'checkin', date: '2026-12-29', time: '', company: 'Example Co', role: 'Baker', zone: ZONE, now: NOW, private: false };
const reminder = { kind: 'reminder', date: '2027-01-05', time: '', what: 'Renew the passport', zone: ZONE, now: NOW, private: false };

const data = (event, more = {}) => ({ event, csrf: 'tok', action: '/x/calendar?what=interview&on=ab', seen: 'seen1', from: 'job', backHref: '/career/applications/12#interview-date', addHref: '/career/applications/12#interview-date', today: TODAY, record: null, listState: 'ok', ...more });
const htmlOf = (page) => page.body.__html;
const textOf = (markup) => markup.replace(/<br>/g, '\n').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const check = (event, more) => htmlOf(checkPage(data(event, more)));
const has = (markup, ...words) => { for (const w of words) assert.ok(textOf(markup).includes(w), `missing: ${w}`); };
const lacks = (markup, ...words) => { for (const w of words) assert.ok(!textOf(markup).includes(w), `should not show: ${w}`); };
const saved = { uid: 'u', saved: { on: '2026-12-24', date: '2026-12-29', time: '14:00' } };

test('timed interview: every row, the choices, the buttons and the never list', () => {
  const page = checkPage(data(interview));
  const h = htmlOf(page);
  assert.equal(page.title, 'Add to calendar');
  has(h, 'Back to the job', 'Add to calendar', 'Check what goes in. Then save the file.', titleOf(interview), descriptionOf(interview),
    'Tuesday 29 December 2026, 14:00', 'Central European Standard Time (Europe/Berlin), the time on this Mac. Type the time as it is where you are, also when the interviewer is somewhere else.',
    'https://meet.example.com/abc', '1 day before and 1 hour before.', 'Some calendar apps use their own alert settings instead.',
    'How long', '30 minutes, until 14:30', '45 minutes, until 14:45', '1 hour, until 15:00', '1 and a half hours, until 15:30', '2 hours, until 16:00',
    'Privacy', 'Keep it private', 'For a calendar others can see. The title is only "Appointment". No company, role, link, place or text.',
    'Not in the file: salary, your notes, score, CV, contacts, or the address of Ownbuddy.', 'Private details are hidden on screen. The file still holds them.',
    'Save calendar file', 'Cancel');
  lacks(h, 'the next day', 'You saved a file', 'No time yet', 'Save the updated file');
  assert.match(h, /<form class="card confirm cal-check" method="post" action="\/x\/calendar\?what=interview&amp;on=ab">/);
  assert.match(h, /value="tok"/);
  assert.match(h, /name="seen" value="seen1"/);
  assert.match(h, /value="60" checked/);
  assert.doesNotMatch(h, /type="checkbox" name="private" checked/);
  assert.match(h, /<p class="confirm-sentence cal-open"><span class="private">Interview: Example Co/);
  assert.match(h, /<p class="confirm-sentence cal-private">Appointment<\/p>/);
  assert.match(h, /<dt class="cal-open">Where<\/dt><dd class="cal-open"><span class="private">/);
  assert.match(h, /<dt class="cal-open">Text inside<\/dt><dd class="cal-open"><span class="private">/);
  assert.match(h, /href="\/career\/applications\/12#interview-date">Cancel/);
});

test('choices are filled in again; a private saved choice still draws both previews', () => {
  const h = check({ ...interview, private: true, minutes: 90 });
  assert.match(h, /type="checkbox" name="private" checked/);
  assert.match(h, /value="90" checked/);
  has(h, titleOf(interview), 'Appointment');
});

test('lengths over midnight say the next day', () => {
  const h = check({ ...interview, time: '23:00' });
  has(h, '30 minutes, until 23:30', '45 minutes, until 23:45', '1 hour, until 00:00 the next day', '2 hours, until 01:00 the next day');
  lacks(h, '23:30 the next day', '23:45 the next day');
});

test('lengths are added to the moment across a clock change', () => {
  has(check({ ...interview, date: '2027-03-28', time: '01:30' }), '1 hour, until 03:30');
});

test('a skipped and a doubled time each get a notice', () => {
  has(check({ ...interview, date: '2027-03-28', time: '02:30' }), '02:30 does not exist on 28 March 2027, because the clocks go forward. The file uses 03:30.');
  has(check({ ...interview, date: '2027-10-31', time: '02:30' }), '02:30 happens twice on 31 October 2027, because the clocks go back. The file uses the first one.');
  lacks(check(interview), 'clocks');
});

test('no time: whole day, a notice with a link, no length choice', () => {
  const event = { ...interview, time: '', minutes: undefined };
  const h = check(event);
  has(h, 'No time yet. This will be a whole-day entry. Add the time first if you know it.', 'Tuesday 29 December 2026, whole day', titleOf(event), 'time to be confirmed', 'At 9:00 on the day.');
  lacks(h, 'How long', 'Europe/Berlin');
  assert.match(h, /<a href="\/career\/applications\/12#interview-date">Add the time first<\/a>/);
});

test('no place: Where stays, with a link to add one', () => {
  const h = check({ ...interview, place: '' });
  has(h, 'No meeting link or place. Add one first, or save without it.');
  assert.match(h, /<a href="\/career\/applications\/12#interview-date">Add one first<\/a>/);
});

test('check-in: its own title and text, no Where and no length', () => {
  const h = check(checkin, { from: 'list' });
  has(h, 'Back to Follow-ups', 'Check in with Example Co', descriptionOf(checkin), 'Tuesday 29 December 2026, whole day', 'At 9:00 on the day.', 'Not in the file: salary');
  lacks(h, 'Where', 'How long', 'No time yet');
});

test('reminder: its own words, no text row', () => {
  const h = check(reminder, { from: 'reminders' });
  has(h, 'Back to Reminders', 'Renew the passport', 'Tuesday 5 January 2027, whole day', 'Not in the file: your note on this reminder, or the address of Ownbuddy.');
  lacks(h, 'Where', 'Text inside', 'salary', 'repeats', 'No time yet');
});

test('today after 9:00 has no alert', () => {
  const h = check({ ...reminder, date: TODAY });
  has(h, 'No alert: 9:00 today has passed.');
  lacks(h, 'At 9:00 on the day.', 'alert settings');
});

test('repeating reminder', () => {
  for (const [repeat, word] of [['daily', 'day'], ['weekly', 'week'], ['monthly', 'month'], ['yearly', 'year']]) {
    has(check(reminder, { repeat }), `This reminder repeats every ${word}. The file holds only the next date. Add the one after when you have marked this one done.`);
  }
  lacks(check(reminder, { repeat: 'none' }), 'repeats');
});

test('updating: the notice and the button; a passed saved date counts as never added', () => {
  const h = check({ ...interview, date: '2026-12-30' }, { record: saved });
  has(h, 'You saved a file on 24 December for 29 December, 14:00. Open the new one the same way. If you see two, delete the old one.', 'Save the updated file');
  lacks(h, 'Save calendar file');
  has(check(checkin, { record: { saved: { on: '2026-12-24', date: '2026-12-29', time: '' } } }), 'for 29 December. Open');
  assert.equal(isUpdate(saved, TODAY), true);
  assert.equal(isUpdate(saved, '2026-12-30'), false);
  assert.equal(isUpdate({ saved: null }, TODAY), false);
  lacks(check(interview, { record: { saved: { on: '2026-12-01', date: '2026-12-02', time: '14:00' } } }), 'You saved a file', 'updated');
});

test('changed while looking, and a broken list', () => {
  const h = check(interview, { changed: true });
  assert.match(h, /role="alert"><div>This date changed while you were looking\. Check it again\./);
  has(check(interview, { listState: 'broken' }), 'Ownbuddy cannot read its list of calendar files, so it cannot say which dates you added. You can still save a file.');
  lacks(check(interview), 'changed while', 'list of calendar files');
});

test('typed text is escaped', () => {
  const evil = '<img src=x onerror=1>"\'&';
  const h = check({ ...interview, company: evil, role: evil, round: evil, place: evil }, { seen: evil, addHref: evil, backHref: evil, action: evil });
  assert.doesNotMatch(h, /<img/);
  assert.doesNotMatch(check({ ...reminder, what: evil }), /<img/);
});

const savedData = { name: 'interview-example-co-2026-12-29.ics', fileHref: '/x/calendar/file?f=abc', from: 'job', backHref: '/career/applications/12#interview-date' };

test('saved page: notice, download link, folds, way back, refresh address', () => {
  const page = savedPage(savedData);
  const h = htmlOf(page);
  assert.equal(page.title, 'Now open the file');
  assert.equal(page.refresh, '/x/calendar/file?f=abc');
  has(h, 'Now open the file', 'Calendar file made: interview-example-co-2026-12-29.ics. Your browser saves it, usually in Downloads. It is not in your calendar until you open it.',
    'Nothing downloaded? Download the file', 'Apple Calendar on this Mac', 'Double-click the file. Pick a calendar, then press OK. If you use iCloud Calendar, it also shows on your iPhone.',
    'Google Calendar', 'Use a computer. Open Google Calendar, then Settings, then Import and export. Choose the file, pick a calendar and press Import. Your phone shows it after it syncs.',
    'Outlook', 'Double-click the file, then save the entry. In Outlook on the web: open the calendar, choose Add calendar, then Upload from file. The steps can differ between versions.',
    'Get it on your phone', 'Send the file to your phone yourself, for example with AirDrop or in an email to yourself. Then open it on the phone. If the phone cannot open it, use the computer steps above.');
  lacks(h, 'Many calendars replace', 'could not note');
  assert.match(h, /notice-success" role="status"><div>Calendar file made: <span class="private">/);
  assert.match(h, /<a class="rf-link" href="\/x\/calendar\/file\?f=abc">/);
  assert.match(h, /<a class="btn btn-primary" href="\/career\/applications\/12#interview-date">Back to the job<\/a>/);
  assert.equal(h.match(/<details class="fold" open>/g).length, 1);
  assert.equal(h.match(/<details class="fold"/g).length, 4);
});

test('saved page: updated, and not noted', () => {
  has(htmlOf(savedPage({ ...savedData, updated: true })), 'Many calendars replace the old entry. If you see two, delete the old one.');
  has(htmlOf(savedPage({ ...savedData, noted: false })), 'Ownbuddy could not note that you made this file, so it cannot tell you later if the date moves.');
});

test('each error page', () => {
  const words = {
    missing: 'This date is not there any more. Nothing was saved.',
    past: 'This date has passed, so there is nothing to add.',
    nodate: 'This has no date yet. Add a date first.',
    unreadable: 'This date cannot be read. Edit it first.',
    due: 'This check-in is due now, so there is nothing to add to a calendar.',
    make: 'Could not make the calendar file. Nothing was saved. Try again.',
    broken: 'Ownbuddy could not read reminders.md. Nothing was changed. Ask Claude to fix the file.',
    tooBig: 'This file is too big to show (over 5 MB), so it was skipped: reminders.md.',
  };
  for (const [kind, say] of Object.entries(words)) {
    const page = errorPage(kind, { from: 'reminders', backHref: '/reminders', file: 'reminders.md' });
    assert.equal(page.title, 'Add to calendar');
    has(htmlOf(page), 'Add to calendar', 'Back to Reminders', say);
  }
  assert.match(htmlOf(errorPage('broken', { from: 'job', backHref: '/', file: 'reminders.md' })), /<span class="private">reminders\.md<\/span>/);
});

test('in the page frame: a private page, never a detail page; classic and route names for the list', () => {
  const page = checkPage(data(checkin, { from: 'list' }));
  const draw = (look) => layout({ ...page, path: '/career/applications/12/calendar', today: TODAY, look }).__html;
  assert.match(draw('classic'), /class="page private-page"/);
  assert.doesNotMatch(draw('classic'), /detail-page/);
  assert.match(textOf(draw('classic')), /Back to Follow-ups/);
  assert.match(textOf(draw('route')), /Back to Check-ins/);
});
