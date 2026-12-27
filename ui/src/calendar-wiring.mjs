// "Add to calendar": the addresses, the guards, the save step and the file answer. GET shows the check page, POST saves
// (303 to the saved page, which loads the file). The made file waits in memory only, under a random code.
// POST /career/applications/<n>/calendar/gone is the "I have deleted it" button: ?what=interview or checkin
// with on=<onOf(key)>, or neither for everything of a job that has ended.
// Titles, links and places are personal: none of them goes into an address (but a reminder's own id), a header (but the cleaned file name) or a log.
import { createHash, randomBytes } from 'node:crypto';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one } from './http.mjs';
import { app, html } from './html.mjs';
import { pageHeader } from './components.mjs';
import { attempt } from './files.mjs';
import { isOn } from './modules.mjs';
import { offPage } from './pages/module-off.mjs';
import { checkPage, savedPage, errorPage, isUpdate } from './pages/calendar.mjs';
import { calendarEvents, onOf } from './data/calendar-events.mjs';
import { saveEvent, changeList, recordsFor, deletedByHand } from './data/calendar-list.mjs';
import { makeIcs, icsName, titleOf } from './data/ics.mjs';
import { readTracker } from './data/tracker.mjs';
import { bookedOf } from './data/interview-notes.mjs';
import { ID } from './data/reminders-book.mjs';
import { parseAlert } from './data/say-values.mjs';
import { CAL_JOB, CAL_REMINDER } from './routes.mjs';

const LENGTHS = [30, 45, 60, 90, 120];
const FROM = ['job', 'list', 'reminders'];
const ENDED = new Set(['rejected', 'discarded', 'skip']);
const KEEP_MS = 3600000;
const KEEP_FILES = 20;
const SWEEP_MS = 60000;
const REMINDER_ID = new RegExp(`^${ID}$`);

// What the person looked at. A different value on the press means the date changed in between.
const seenOf = ({ date, time, round, place, alert }, event) => createHash('sha256')
  .update(JSON.stringify([date, time, round ?? '', place ?? '', titleOf({ ...event, private: false }), ...(alert === undefined ? [] : [alert])])).digest('hex');

// The "Remind me" field: empty is the usual ones, anything that is not an alert leaves it as it was.
const alertOf = (field, was) => (field === '' ? null : parseAlert(/^\d+$/.test(field) ? Number(field) : null) ?? was);

export function createCalendarWiring({ dataDir, today, now, modules, scriptReads }) {
  const made = new Map(); // code -> the file and what the saved page says about it
  const clock = () => (now ? Number(now()) : Date.now());
  let timer = null; // runs only while a file is kept

  function sweep() {
    for (const [key, file] of made) if (clock() - file.at >= KEEP_MS) made.delete(key);
    if (made.size || !timer) return;
    clearInterval(timer);
    timer = null;
  }

  function keep(file) {
    sweep();
    const code = randomBytes(16).toString('hex');
    made.set(code, { ...file, at: clock() });
    while (made.size > KEEP_FILES) made.delete(made.keys().next().value);
    if (!timer) { timer = setInterval(sweep, SWEEP_MS); timer.unref(); }
    return code;
  }
  function kept(code, base) {
    sweep();
    const file = made.get(code);
    return file?.base === base ? file : null;
  }

  // Notes the date in the list and keeps its file. event is found.event with the choices made. Gives the address of
  // the saved page under the date's check address, or null when the file cannot be made (nothing was written).
  function fileOf(at, { ident, current, record }, event) {
    const day = today();
    let saved;
    try {
      saved = saveEvent(dataDir, ident, {
        today: day, now: new Date(event.now), date: current.date, time: current.time, round: current.round ?? '', place: current.place ?? '',
        minutes: event.minutes ?? null, private: event.private, alert: event.alert, build: (version) => makeIcs({ ...event, ...version }),
      });
    } catch {
      console.error('ownbuddy ui: calendar file could not be made');
      return null;
    }
    const code = keep({ base: at.base, name: icsName(event), text: saved.text, updated: isUpdate(record, day), noted: saved.noted });
    return address(at, 'saved', { f: code });
  }

  // The same for a caller that is not the check page: checkAddress is "/reminders/<id>/calendar" or a job's
  // ".../calendar?what=interview&on=<onOf(key)>", found is what calendarEvents answered for it.
  function makeFile(checkAddress, found, event = found.event) {
    const [path, query] = checkAddress.split('?');
    const at = placeOf(path, new URLSearchParams(query));
    return at && found.answer === 'ok' ? fileOf(at, found, event) : null;
  }

  // The address as read. Only fixed words and checked values go back into an address.
  function placeOf(path, query) {
    const job = CAL_JOB.exec(path);
    const m = job ?? CAL_REMINDER.exec(path);
    if (!m) return null;
    const step = m[2] ?? '';
    const base = step ? path.slice(0, -step.length - 1) : path;
    if (!job) return { base, step, id: m[1], module: 'reminders', from: 'reminders', params: new URLSearchParams() };
    const what = ['interview', 'checkin'].includes(query.get('what')) ? query.get('what') : '';
    const on = /^[0-9a-f]{12}$/.test(query.get('on') ?? '') ? query.get('on') : '';
    const from = FROM.includes(query.get('from')) ? query.get('from') : 'job';
    // rem: the reminder an interview's page was opened from, so Back returns to its row.
    const rem = from === 'reminders' && REMINDER_ID.test(query.get('rem') ?? '') ? query.get('rem') : '';
    const params = new URLSearchParams({ ...(what ? { what } : {}), ...(on ? { on } : {}), ...(from === 'job' ? {} : { from }), ...(rem ? { rem } : {}) });
    return { base, step, num: Number(m[1]), module: 'career', what, on, from, rem, params };
  }

  const address = (at, step = '', more = {}) => {
    const q = new URLSearchParams([...at.params, ...Object.entries(more)]).toString();
    return `${at.base}${step ? `/${step}` : ''}${q ? `?${q}` : ''}`;
  };

  function backOf(at) {
    const reminder = at.id ?? at.rem;
    if (at.from === 'reminders') return `/reminders${reminder ? `#rem-${reminder}` : ''}`;
    if (at.from === 'list') return `/career/follow-ups${at.what === 'checkin' ? `#checkin-${at.num}` : ''}`;
    return `/career/applications/${at.num}${at.what === 'checkin' ? '#messages' : at.what === 'interview' ? '#interview-date' : ''}`;
  }

  async function find(at) {
    const events = calendarEvents({ dataDir, today: today(), now, scriptReads });
    if (at.id) return events.reminder(at.id);
    if (at.what === 'checkin') return events.checkIn(at.num);
    return at.what === 'interview' ? events.interview(at.num, at.on) : { answer: 'missing' };
  }

  // The page or redirect for a date that cannot be added, or null when it can.
  function refusal(at, found) {
    // A reminder made by a booked interview opens the interview's own check page.
    if (found.fromReminder && found.ident?.kind === 'interview') {
      return { to: `/career/applications/${found.ident.num}/calendar?${new URLSearchParams({ what: 'interview', on: found.on, from: 'reminders', rem: at.id })}` };
    }
    if (found.answer === 'ok') return null;
    const where = { from: at.from, backHref: backOf(at) };
    if (found.failed) {
      const body = html`${pageHeader({ title: 'Add to calendar', back: [where.backHref, app('Back')] })}<p class="empty">${app('Follow-up dates are not available right now.')}</p>`;
      return { status: 200, page: { title: 'Add to calendar', body } };
    }
    return { status: found.answer === 'missing' ? 404 : 200, page: errorPage(found.answer, { ...where, file: found.file }) };
  }
  const refuse = (res, life, no) => (no.to ? redirect303(res, no.to, life.headers) : life.page(no.status, no.page));

  function check(at, found, csrf, more = {}) {
    const { event, record, listState, repeat, current } = found;
    return checkPage({
      event, record, listState, repeat, today: today(), from: at.from, backHref: backOf(at),
      addHref: `/career/applications/${at.num}#interview-date`, action: address(at), csrf, seen: seenOf(current, event), ...more,
    });
  }

  async function show(res, at, query, life) {
    if (at.step) {
      const code = query.get('f') ?? '';
      const file = kept(code, at.base);
      if (!file) return redirect303(res, address(at), life.headers);
      if (at.step === 'file') {
        return life.send(200, 'text/calendar; charset=utf-8', Buffer.from(file.text, 'utf8'), { 'Content-Disposition': `attachment; filename="${file.name}"` });
      }
      return life.page(200, savedPage({ name: file.name, fileHref: address(at, 'file', { f: code }), from: at.from, backHref: backOf(at), updated: file.updated, noted: file.noted, inApp: life.inApp }));
    }
    const found = await find(at);
    const no = refusal(at, found);
    return no ? refuse(res, life, no) : life.page(200, check(at, found, life.csrf));
  }

  async function save(res, at, fields, life) {
    const found = await find(at);
    const no = refusal(at, found);
    if (no) return refuse(res, life, no);
    const { current, event } = found;
    const posted = Number(one(fields, 'minutes'));
    const chosen = { ...event, private: fields.has('private'), ...(event.time && LENGTHS.includes(posted) ? { minutes: posted } : {}) };
    // The list is on the page only when an alert was chosen.
    if (event.alert !== undefined && fields.has('alert')) chosen.alert = alertOf(one(fields, 'alert'), event.alert);
    if (one(fields, 'seen') !== seenOf(current, event)) {
      return life.page(409, check(at, { ...found, event: chosen }, life.csrf, { changed: true }));
    }
    const to = fileOf(at, found, chosen);
    if (!to) return life.page(500, errorPage('make', { from: at.from, backHref: backOf(at) }));
    return redirect303(res, to, life.headers);
  }

  // "I have deleted it": forget the saved file. A booked interview keeps its record, for the meeting place.
  function gone(res, at, life) {
    const read = attempt(() => readTracker(dataDir) ?? []);
    const backHref = backOf(at);
    if (read.error) return life.page(200, errorPage('tooBig', { from: at.from, backHref, file: read.error.file }));
    const written = changeList(dataDir, today(), (events) => {
      let next = events;
      for (const row of read.value.filter((r) => r.num === at.num)) {
        const ended = ENDED.has(String(row.status).toLowerCase());
        const booked = new Set(bookedOf(row.notes).map((b) => b.note));
        for (const r of recordsFor(events, at.num, row.company)) {
          if (r.saved && (at.what ? r.kind === at.what && onOf(r.key) === at.on : ended)) next = deletedByHand(next, r, { booked: booked.has(r.key) });
        }
      }
      return next;
    });
    if (written.ok) return redirect303(res, backHref, life.headers);
    if (written.reason === 'broken') return life.page(200, errorPage('broken', { from: at.from, backHref, file: 'calendar.json' }));
    return life.send(500, 'text/plain; charset=utf-8', 'Could not save that. Nothing was changed. Please try again.');
  }

  // Answers true when the address is one of the calendar's.
  async function handle(req, res, path, life) {
    const query = new URLSearchParams(String(req.url).split('#')[0].split('?').slice(1).join('?'));
    const at = placeOf(path, query);
    if (!at) return false;
    const reads = (req.method === 'GET' || req.method === 'HEAD') && at.step !== 'gone';
    const writes = req.method === 'POST' && (at.step === '' || at.step === 'gone');
    if (!reads && !writes) return false;
    if (!isOn(modules(), at.module)) { life.page(200, offPage(at.module)); return true; }
    try {
      if (reads) await show(res, at, query, life);
      else {
        checkOrigin(req.headers, req.socket.localPort);
        checkContentType(req.headers);
        const fields = await readForm(req);
        checkToken(req.headers, fields, life.csrf);
        if (at.step === 'gone') gone(res, at, life);
        else await save(res, at, fields, life);
      }
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      life.send(err.status, 'text/plain; charset=utf-8', err.message);
    }
    return true;
  }

  return { handle, makeFile, held: () => made.size }; // held: how many files are in memory, for the tests
}
