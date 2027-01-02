// The Reminders tab's write path and its detail pages. Plain forms, so everything works without JavaScript.
// POST /reminders/new adds one; POST /reminders/<done|snooze|undo|edit|delete>/<id> changes one.
// GET /reminders/<id> is the detail page and GET /reminders/<id>/delete asks before deleting.
// Same guards as the other write routes: origin check, double submit CSRF token, form body only.
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one } from './http.mjs';
import { addDays, findDate } from './dates.mjs';
import { ID, loadBook, change, addTo, markDone, snooze, undo, edit, remove } from './data/reminders-book.mjs';
import { renderDetail, renderDelete, calendarInReach, identOf, recordOf, BY_HAND, NEXT_BY_HAND } from './pages/reminders.mjs';
import { forgetReminders, readList, changeList, keepTiming } from './data/calendar-list.mjs';
import { logWords } from './phone/request.mjs';

export const REMINDER_POST = new RegExp(`^/reminders/(?:new|(done|snooze|undo|edit|delete)/(${ID}))$`);
const DETAIL = new RegExp(`^/reminders/(${ID})(/delete)?$`);
const MODULES = ['other', 'career', 'letters', 'people', 'expenses'];

const backOf = (fields, fallback) => {
  const b = one(fields, 'back') ?? '';
  return b === '/' || /^\/reminders(?:\/[a-z0-9][a-z0-9-]{0,70})?(?:\?[\w=&%.+-]*)?$/.test(b) ? b : fallback; // '/' is Home's Today card
};
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
const dueOf = (fields) => {
  const d = (one(fields, 'due') ?? '').trim();
  if (d && !findDate(d)) throw new HttpError(400, 'That date is not readable. Please pick one from the calendar.');
  return d;
};
// The Edit form's "Time (optional)": undefined when the form has no such field, '' to clear it.
const timeField = (fields) => {
  const t = fields.has('time') ? one(fields, 'time').trim() : undefined;
  if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new HttpError(400, 'That time is not readable. Please pick one, or leave it empty.');
  return t;
};

export function createRemindersWiring({ dataDir, today }) {
  const timingOf = (id) => recordOf(readList(dataDir).events, id);
  // The reminder is saved already: what could not be added to the list is said, not thrown.
  function keepNote(day, id, timing) {
    if (changeList(dataDir, day, (events) => keepTiming(events, identOf(id), timing)).ok) return '';
    return ` Its ${timing.time === undefined ? 'alert' : 'time'} could not be kept.`;
  }

  async function act(req, path, csrf) {
    checkOrigin(req);
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req, fields, csrf);
    const [, verb, id] = REMINDER_POST.exec(path);
    const day = today();
    const run = (fn) => {
      try { return change(dataDir, day, fn); } catch (err) {
        if (err instanceof HttpError) throw err;
        if (err.message === 'not found') throw new HttpError(404, 'This reminder is not there any more. Please reload the page.');
        if (err.message === 'too big') throw new HttpError(409, 'reminders.md is too big to change here (over 5 MB).');
        if (err.message === 'bad what') throw new HttpError(400, 'Please type what to be reminded about.');
        if (err.message === 'bad date') throw new HttpError(400, 'Please pick a date from today on.');
        throw err;
      }
    };
    const module = MODULES.includes(one(fields, 'module')) ? one(fields, 'module') : 'other';
    if (!verb) {
      const due = dueOf(fields);
      if (!due && ['daily', 'weekly', 'monthly', 'yearly'].includes(one(fields, 'repeat'))) throw new HttpError(400, 'A reminder that repeats needs a first date. Please pick one.');
      const same = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
      run((b) => {
        if (b.open.some((r) => same(r.what) === same(one(fields, 'what')) && String(r.due ?? '').trim() === due)) throw new HttpError(409, 'You already have this reminder for that day, so it was not added again.');
        return addTo(b, day, { what: one(fields, 'what'), due, repeat: one(fields, 'repeat'), module });
      });
      return said(backOf(fields, '/reminders'), due && findDate(due) < day ? 'Added. This date has passed, so it shows as overdue.' : 'Added.');
    }
    if (verb === 'done') {
      let bill = false;
      const saved = calendarInReach(dataDir, id, day);
      const timing = timingOf(id);
      let next; // the next one of a repeating reminder, which takes the time and alert over
      const done = run((b) => {
        bill = Boolean(b.open.find((r) => r.id === id)?.link?.startsWith('/expenses/bills'));
        const before = b.open.map((r) => r.id);
        const out = markDone(b, day, id);
        next = b.open.find((r) => !before.includes(r.id))?.id;
        return out;
      });
      let msg = saved ? done.replace('Done.', `Done. ${BY_HAND}`) : done;
      if (bill) msg = `${msg} When it is paid, press Mark paid under Expenses, Bills.`;
      if (next && (timing?.time || timing?.alert !== undefined)) msg += keepNote(day, next, { time: timing.time, alert: timing.alert });
      return said(backOf(fields, '/reminders'), msg);
    }
    if (verb === 'snooze') {
      const pick = (one(fields, 'date') ?? '').trim();
      const when = one(fields, 'when');
      const due = loadBook(dataDir).open.find((r) => r.id === id)?.date ?? '';
      const from = due > day ? due : day; // snooze only ever moves a reminder later
      const date = pick || (when === 'week' ? addDays(from, 7) : when === 'tomorrow' ? addDays(from, 1) : '');
      if (!date) throw new HttpError(400, 'Please pick a date to snooze to.');
      if (date < from) throw new HttpError(400, `Snooze only moves a reminder later, and this one is for ${from} or after. To bring it forward, use Edit.`);
      return said(backOf(fields, '/reminders'), run((b) => snooze(b, day, id, date)));
    }
    if (verb === 'undo') {
      let gone = []; // the next one of a repeating reminder, which Undo takes away again
      const msg = run((b) => {
        const before = b.open.map((r) => r.id);
        const out = undo(b, day, id);
        gone = before.filter((x) => !b.open.some((r) => r.id === x));
        return out;
      });
      return said(backOf(fields, '/reminders?show=done'), gone.some((x) => calendarInReach(dataDir, x, day)) ? `${msg} ${NEXT_BY_HAND}` : msg);
    }
    if (verb === 'edit') {
      const due = dueOf(fields);
      const posted = timeField(fields);
      const time = due ? posted : ''; // no day, so no time
      // A time that was never there is not dropped silently; one that was goes with its date.
      if (posted && !due && !timingOf(id)?.time) throw new HttpError(400, 'A time needs a date. Please pick one, or leave the time empty.');
      const msg = run((b) => edit(b, day, id, { what: one(fields, 'what'), due, repeat: one(fields, 'repeat'), module, note: one(fields, 'note') }));
      return said(`/reminders/${id}`, time === undefined ? msg : msg + keepNote(day, id, { time }));
    }
    if (fields.get('cancel')) return `/reminders/${id}`;
    const msg = run((b) => remove(b, day, id));
    forgetReminders(dataDir, day, [id]);
    return said('/reminders', msg);
  }

  async function post(req, res, path, { csrf, headers, send }) {
    try {
      return redirect303(res, await act(req, path, csrf), headers);
    } catch (err) {
      if (err instanceof HttpError) return send(err.status, err.message);
      console.error(`ownbuddy ui: reminders error: ${logWords(err)}`);
      return send(500, 'Server error');
    }
  }

  function route(path) {
    const m = DETAIL.exec(path);
    if (!m) return null;
    return { render: m[2] ? renderDelete : renderDetail, params: { id: m[1] } };
  }
  return { post, route };
}
