// "Say it in one sentence", the one press: check the boxes and what was looked at, then save everything or say exactly
// what was not saved. An interview goes through the interview-date action (its own checks, script and change log), a
// reminder through the reminders book. Nothing typed goes into an address or a log.
import { HttpError, one } from '../http.mjs';
import { findDate } from '../dates.mjs';
import { padTime } from '../data/interviews.mjs';
import { readList, recordFor, changeList, keepTiming, dropLooseReminders, checkPlace } from '../data/calendar-list.mjs';
import { calendarEvents, onOf } from '../data/calendar-events.mjs';
import { bookedOf, noteOf, cleanRound } from '../data/interview-notes.mjs';
import { loadBook, change, addTo, REPEATS } from '../data/reminders-book.mjs';
import { cell } from '../data/notes-write.mjs';
import { parseAlert, atOf } from '../data/say-values.mjs';
import { sourceOf } from '../actions/interview.mjs';
import { checkPage, SAY_ERRORS } from '../pages/say-check.mjs';
import { offPage } from '../pages/module-off.mjs';
import { aiOfRun } from '../ai-words.mjs';
import { choicesOf } from './say.mjs';

const LENGTHS = [30, 45, 60, 90, 120];
const LIST_BROKEN = 'Ownbuddy could not read calendar.json. Nothing was changed. Ask Claude to fix the file.';
const BAD_TIME = 'The time must look like 14:30.';
const NOTHING = 'This task has nothing to add.';
const TOO_BIG = 'reminders.md is too big to change here (over 5 MB).';
const reminderIdent = (id) => ({ kind: 'reminder', num: null, company: null, key: id });

// The boxes as sent: { values, errors }. A value with an error stays as typed, so the page shows it again.
// now: { date, time } of the app's clock. A time of today that is here or gone is refused; a whole day is not.
function readTyped(fields, view, today, now) {
  const text = (name) => one(fields, name).trim();
  const errors = {};
  const values = { ...view.data.values, date: text('date'), time: padTime(text('time')) || text('time'), private: fields.has('private') };
  if (!findDate(values.date) || values.date.length !== 10) errors.date = SAY_ERRORS.noDate;
  else if (values.date < today) errors.date = SAY_ERRORS.passed(values.date);
  if (values.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(values.time)) errors.time = BAD_TIME;
  else if (values.time && !errors.date && values.date === now.date && values.time <= now.time) errors.time = SAY_ERRORS.timePassed(values.time);
  values.alert = /^\d{1,6}$/.test(text('alert')) ? parseAlert(Number(text('alert'))) : null;
  if (values.alert !== null && !values.time) errors.alert = SAY_ERRORS.needsTime(values.alert);
  const minutes = Number(text('minutes'));
  if (LENGTHS.includes(minutes)) values.minutes = minutes;
  if (view.kind === 'reminder') {
    values.what = text('what');
    values.repeat = REPEATS.includes(text('repeat')) ? text('repeat') : 'none';
    const whole = cell(values.what, 10000);
    if (!whole) errors.what = SAY_ERRORS.noWhat;
    else if (whole.length > 300) errors.what = SAY_ERRORS.longWhat;
  } else {
    values.round = cleanRound(text('round'));
    const place = checkPlace(one(fields, 'where'));
    values.where = place.ok ? place.place : text('where');
    if (!place.ok) errors.where = place.error;
  }
  return { values, errors };
}

export function createSayApply({ dataDir, today, now, decisions, getRuns, say, getStack, getCalendar, scriptReads }) {
  const running = new Map(); // run id -> the save in progress: presses for one draft share it and get the same answer

  // The existing action, both steps, inside this request. Returns '' or why nothing was saved.
  async function writeInterview(fields) {
    const stack = getStack?.();
    if (!stack) return 'This cannot be changed here. Nothing was saved.';
    const ctx = { dataDir, today: today(), fields, state: stack.state, runs: getRuns() };
    try {
      const made = await stack.actions['interview-date'](ctx);
      const planId = /^\/career\/confirm\/([^/?#]+)$/.exec(made.redirect)?.[1];
      if (!planId) return 'Nothing was saved. Please try again.';
      const done = await stack.confirmPlan({ ...ctx, fields: new URLSearchParams(), planId });
      const logId = /^\/career\/actions\/([^/?#]+)/.exec(done.redirect)?.[1];
      if (!logId) return ''; // only the meeting place changed
      const entry = stack.state.getLogEntry?.(logId) ?? stack.state.memoryEntry?.(logId);
      return entry?.ok ? '' : entry?.summary ?? 'It could not be told whether this was saved. Open the job and check.';
    } catch (err) {
      if (err instanceof HttpError) return err.message;
      throw err;
    }
  }

  async function saveInterview(view, values) {
    const added = `${view.run.id}:int`; // the interview this run adds, noted first, so a stopped press knows its own
    const { job } = view;
    const now2 = { date: values.date, time: values.time, round: values.round };
    const note = noteOf(now2);
    const identOf = (key) => ({ kind: 'interview', num: job.num, company: job.company, key });
    const there = bookedOf(job.notes).find((b) => noteOf(b) === note);
    // Moving one interview onto another would merge the two without saying so.
    if (there && view.target && there.note !== view.target.note) return { problem: SAY_ERRORS.clash };
    const already = !!there && decisions.all()[added] !== note;
    const old = there ?? view.target;
    const events = readList(dataDir).events;
    const before = old ? recordFor(events, identOf(old.note)) : null;
    // The box says nothing about a stored value it never showed: it was empty, or still held another interview's.
    const other = there && view.target && there.note !== view.target.note ? recordFor(events, identOf(view.target.note)) : null;
    const keeps = (name, empty) => {
      const stored = before?.[name] ?? empty;
      const shown = view.data.values[name === 'place' ? 'where' : name];
      const typed = values[name === 'place' ? 'where' : name];
      // "The usual ones" over a spoken alert is a choice; an empty alert says nothing only when the page showed it empty.
      const nothing = typed === empty && (name === 'place' || (shown ?? empty) === empty);
      return stored !== empty && shown !== stored && (nothing || (!!other && typed === shown));
    };
    const stored = before?.place ?? '';
    const keepPlace = keeps('place', '');
    // Nothing about the interview differs from what is stored (also: a press that was stopped half way): nothing to write.
    if (!there || (!keepPlace && values.where !== stored)) {
      if (!there) decisions.set(added, note);
      const problem = await writeInterview(new URLSearchParams({
        n: String(job.num), date: values.date, time: values.time, round: values.round, ...(keepPlace ? {} : { where: values.where }),
        back: `/career/applications/${job.num}`, ...(old ? { old: old.note } : {}),
      }));
      if (problem) {
        if (!there) decisions.set(added, '');
        return { problem };
      }
    }
    const reminder = loadBook(dataDir).open.some((r) => r.source === sourceOf(job.num, now2));
    const record = recordFor(readList(dataDir).events, identOf(note));
    let lost = false;
    const newAlert = !keeps('alert', null) && values.alert !== (record?.alert ?? null);
    if (!keeps('alert', null) && (values.alert !== null || record?.alert !== undefined)) {
      const kept = changeList(dataDir, today(), (events) => keepTiming(events, identOf(note), { alert: values.alert }));
      lost = !kept.ok && values.alert !== null;
    }
    const link = already && !keepPlace && values.where !== stored ? (values.where ? 'p' : 'q') : '';
    const alert = already && newAlert && !lost ? (values.alert !== null ? 'n' : 'm') : '';
    return {
      where: `job:${job.num}`, flags: `${reminder ? 'r' : ''}${lost ? 'a' : ''}${already ? 'x' : ''}${link}${alert}`,
      page: `/career/applications/${job.num}`, hash: '#interview-date',
      ident: identOf(note),
      find: (events) => events.interview(job.num, onOf(note)),
      address: `/career/applications/${job.num}/calendar?what=interview&on=${onOf(note)}`,
    };
  }

  // A reminder that is there already is used again only when nothing about it differs, or when this run added it and
  // was stopped before its time was written. Anything else becomes a reminder of its own.
  function twinOf(book, runId, what, values) {
    const same = (x) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
    const rows = book.open.filter((r) => same(r.what) === same(what) && String(r.due ?? '').trim() === values.date && (r.repeat || 'none') === values.repeat);
    const events = readList(dataDir).events;
    const unchanged = (r) => {
      const record = recordFor(events, reminderIdent(r.id));
      return (record?.time ?? '') === values.time && (record?.alert ?? null) === values.alert;
    };
    const own = decisions.all()[`${runId}:rem`]; // this run added it, and was stopped before its time was written
    return rows.find((r) => r.id === own) ?? rows.find(unchanged);
  }

  function saveReminder(view, values) {
    const what = cell(values.what, 300);
    const made = `${view.run.id}:rem`; // noted before the book is written, so a stopped press knows its own
    const book = loadBook(dataDir);
    if (book.tooBig) return { problem: TOO_BIG };
    let id = twinOf(book, view.run.id, what, values)?.id;
    if (!id) {
      const byHand = view.data.keep.by === 'hand';
      try {
        id = change(dataDir, today(), (b) => {
          const added = addTo(b, today(), {
            due: values.date, what, repeat: values.repeat, module: view.data.jobHunt ? 'career' : 'reminders',
            source: byHand ? 'manual' : `Asked ${aiOfRun(view.run).name}`,
          });
          decisions.set(made, added);
          return added;
        });
      } catch (err) {
        decisions.set(made, ''); // not written: the id is free for another reminder
        console.error(`ownbuddy ui: reminder could not be added: ${err?.name}`);
        return { problem: 'reminders.md could not be written. Nothing was saved.' };
      }
    }
    // After the reminder is added: adding one forgets what the list held for its id.
    const after = loadBook(dataDir);
    const ids = [...after.open, ...after.done].map((r) => r.id);
    let lost = '';
    const record = recordFor(readList(dataDir).events, reminderIdent(id));
    if (values.time || values.alert !== null || record) {
      const kept = changeList(dataDir, today(), (events) => keepTiming(dropLooseReminders(events, ids), reminderIdent(id), { time: values.time, alert: values.alert }));
      if (!kept.ok) lost = values.time ? 't' : values.alert !== null ? 'a' : '';
    }
    return {
      where: `rem:${id}`, flags: `r${lost}`, page: '/reminders', hash: '', ident: reminderIdent(id),
      find: (events) => events.reminder(id), address: `/reminders/${id}/calendar`,
    };
  }

  // The calendar file of what was just saved. Null when it cannot be made.
  function fileOf(kind, saved, values, shown) {
    try {
      const found = saved.find(calendarEvents({ dataDir, today: today(), now, scriptReads }));
      if (found.answer !== 'ok') return null;
      const usual = kind === 'reminder' ? 30 : 60;
      const last = recordFor(readList(dataDir).events, saved.ident)?.saved;
      // An earlier file of this date that was private or had another length stays so, unless the page showed that.
      const unseen = last?.minutes && shown.minutes !== last.minutes && (values.minutes ?? usual) === (shown.minutes ?? usual);
      const event = {
        ...found.event, private: values.private || (!!last?.private && !shown.private),
        alert: values.alert ?? found.event.alert ?? undefined,
        ...(found.event.time ? { minutes: unseen ? last.minutes : values.minutes ?? usual } : {}),
      };
      return getCalendar?.().makeFile(saved.address, found, event) ?? null;
    } catch (err) {
      console.error(`ownbuddy ui: calendar file after a save: ${err?.name}`);
      return null;
    }
  }

  async function press(ctx, run, fields) {
    const id = run.id;
    const interview = run.kind === 'interview-draft';
    if (interview && !say.careerOn()) return { status: 200, page: offPage('career') };
    if (interview && choicesOf(fields).as === 'reminder' && !say.remindersOn()) return { status: 200, page: offPage('reminders') };
    if (decisions.all()[id]) return { status: 200, page: say.render(ctx, run) }; // already saved, or not added
    const choices = choicesOf(fields);
    if (['queued', 'running'].includes(run.status) || (run.status !== 'done' && choices.by !== 'hand')) throw new HttpError(409, NOTHING);
    const view = say.view(run, choices);
    if (view.type === 'none') throw new HttpError(409, NOTHING);
    if (view.type !== 'check' || view.data.pick) return { status: 409, page: say.render({ ...ctx, query: fields }, run) };

    const { values, errors } = readTyped(fields, view, today(), atOf(say.clockNow(), say.zone));
    const filled = view.data.filled.filter((n) => values[n] === view.data.values[n]);
    const again = (status, more) => ({ status, page: checkPage({ ...view.data, values, filled, csrf: ctx.csrf, ...more }) });
    if (one(fields, 'seen') !== view.data.seen) return again(409, { problem: SAY_ERRORS.changed });
    if (Object.keys(errors).length) return again(400, { errors });
    if ((values.where || values.time || values.alert !== null) && readList(dataDir).state !== 'ok') return again(409, { problem: LIST_BROKEN });

    const saved = view.kind === 'interview' ? await saveInterview(view, values) : saveReminder(view, values);
    if (saved.problem) return again(409, { problem: saved.problem });
    decisions.set(id, 'applied');
    decisions.set(`${id}:at`, `${saved.where}:${values.date} ${values.time}`);
    const file = one(fields, 'go') === 'only' ? '' : fileOf(view.kind, saved, values, view.data.values);
    decisions.set(`${id}:said`, `${saved.flags}${file === null ? 'f' : ''}`);
    if (file) return { to: `${file}${file.includes('?') ? '&' : '?'}said=${id}` };
    return { to: `${saved.page}?said=${id}${saved.hash}` };
  }

  function apply(ctx, run, fields) {
    if (!running.has(run.id)) running.set(run.id, press(ctx, run, fields).finally(() => running.delete(run.id)));
    return running.get(run.id);
  }

  return { apply, busy: (id) => running.has(id) };
}
