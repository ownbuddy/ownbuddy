// "Say it in one sentence", the reading half: from a draft run to the page it needs. Nothing here writes. The same view is
// built again for the press (say-save.mjs), from the run, the files and the choices, so both agree on what was shown.
import { createHash } from 'node:crypto';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { findDate, friendlyDate } from '../dates.mjs';
import { padTime } from '../data/interviews.mjs';
import { momentOf, machineZone, nowOf } from '../data/calendar-time.mjs';
import { readTracker } from '../data/tracker.mjs';
import { bookedOf, noteOf, cleanRound } from '../data/interview-notes.mjs';
import { readList, recordFor } from '../data/calendar-list.mjs';
import { onOf } from '../data/calendar-events.mjs';
import { atOf, resolveWhen, takeLinks, putLinks } from '../data/say-values.mjs';
import { matchJobs, pickInterview, sameCompany } from '../data/say-match.mjs';
import { quotedRest, saidInterview } from '../data/say-rules.mjs';
import { parseInterview } from '../run/run-kinds/interview-draft.mjs';
import { parseDraft } from '../run/run-kinds/reminder-draft.mjs';
import { isOn } from '../modules.mjs';
import { offPage } from '../pages/module-off.mjs';
import { askBack, parseAsk } from '../pages/ask-back.mjs';
import { checkPage, overPage, failPage, savedPage } from '../pages/say-check.mjs';
import { whichPage } from '../pages/say-which.mjs';
import { wordsOf } from '../data/asks.mjs';
import { aiOfRun } from '../ai-words.mjs';
import { RUN_ID_RE } from '../state.mjs';

// Statuses whose interviews are read, so adding one leaves them as they are (actions/interview.mjs).
const KEEPS_STATUS = new Set(['responded', 'assessment', 'interview', 'offer']);
// The pages a save leads to: Reminders, the job, and the saved page of a calendar file. Only they show the green line.
const SAID_ON = /^\/(?:reminders(?:\/[^/]+\/calendar\/saved)?|career\/applications\/\d+(?:\/calendar\/saved)?)$/;
const CHOICES = { job: /^(?:\d{1,6}|pick)$/, change: /^(?:[0-9a-f]{12}|new)$/, as: /^reminder$/, by: /^hand$/, day: /^\d{4}-\d{2}-\d{2}$/ };

// The choices in an address or a form. Anything that is not one of the known words, numbers or days is not a choice.
export function choicesOf(source) {
  const out = {};
  for (const [name, shape] of Object.entries(CHOICES)) {
    const v = String(source?.get?.(name) ?? '');
    if (shape.test(v) && (name !== 'day' || findDate(v))) out[name] = v;
  }
  return out;
}

export function createSay({ dataDir, today, now, decisions, getRuns, modules, ready }) {
  const zone = machineZone();
  const careerOn = () => isOn(modules(), 'career');
  const remindersOn = () => isOn(modules(), 'reminders');
  const clockNow = () => nowOf({ now, today: today() }, zone);

  const readJson = (run, name) => { try { return JSON.parse(getRuns().readFile(run.id, name) || 'null'); } catch { return null; } };

  // { draft } from a finished run, { question } when the AI asked back, or {} when there is nothing.
  function draftOf(run) {
    if (run.status !== 'done') return {};
    const text = getRuns().readFile(run.id, 'draft.json');
    if (run.kind === 'interview-draft') {
      const d = text ? parseInterview(text) : null;
      return d && !d.error ? { draft: d } : {};
    }
    const d = text ? parseDraft(text) : null;
    if (d && !d.error && !d.ask) return { draft: d };
    const asked = readJson(run, 'ask.json');
    const question = parseAsk(asked);
    if (!question) return {};
    const known = asked.draft ? parseDraft(JSON.stringify(asked.draft)) : null;
    return known && !known.error && !known.ask ? { draft: known } : { question };
  }

  const sentence = (run) => String(run.params?.text ?? '').split('\n')[0];
  const linksOf = (run) => (Array.isArray(run.params?.links) ? run.params.links.filter((l) => typeof l === 'string') : []);
  const sentAt = (run) => (run.params?.at && findDate(String(run.params.at.date)) ? run.params.at : null);
  const jobPage = (n) => `/career/applications/${n}`;
  const backOf = (run, kind, job) => {
    if (kind === 'reminder' && run.kind === 'reminder-draft') return ['/reminders', 'Back to Reminders'];
    return job && run.params?.n === job.num ? [jobPage(job.num), 'Back to the job'] : ['/career', 'Back to Next up'];
  };

  // The day and time as heard, counted from when the sentence was sent. A day chosen afterwards wins.
  function when(run, draft, kind, day) {
    const at = sentAt(run) ?? { date: today(), time: '00:00' };
    // A draft from before has its date in "due", and no moment of sending to count from.
    const said = { ...draft, day: (sentAt(run) ? draft.day || draft.due : draft.due || draft.day) ?? '' };
    const found = resolveWhen(said, at, kind);
    return { ...found, dayWord: said.day, date: day ?? found.date, ask: day ? undefined : found.ask, midnight: day ? null : found.midnight };
  }

  function question(run, kind, q, choices, keep) {
    const asked = { ask: q.question ?? q.ask, choices: q.choices.map((c) => c.label ?? c) };
    return { type: 'question', kind, asked, dated: choices, keep, run };
  }

  // Which job: the page's own, the one chosen, or the one the company name points at.
  function jobFor(run, draft, keep, rows) {
    if (keep.job === 'pick') return { which: matchJobs(rows, {}) };
    const num = Number(keep.job ?? run.params?.n);
    if (num) {
      const same = rows.filter((r) => r.num === num);
      if (same.length === 1) return { job: same[0] };
    }
    const found = matchJobs(rows, { company: draft.company, role: draft.role });
    return found.state === 'one' ? { job: found.job } : { which: found };
  }

  function interviewView(run, draft, keep) {
    const rows = readTracker(dataDir) ?? [];
    const byHand = keep.by === 'hand';
    const { job, which } = jobFor(run, draft, keep, rows);
    if (which) return { type: 'which', data: { ...which, company: draft.company ?? '', keep }, run };
    const day = today();
    const said = byHand ? null : when(run, draft, 'interview', keep.day);
    const events = readList(dataDir).events;
    const found = pickInterview(job, { round: draft.round, moved: draft.moved }, day);
    const identOf = (note) => ({ kind: 'interview', num: job.num, company: job.company, key: note });
    let target = found.interview;
    let choose = found.mode === 'ask' ? found.choices : [];
    if (keep.change) {
      target = keep.change === 'new' ? null : bookedOf(job.notes).find((b) => onOf(b.note) === keep.change) ?? null;
      choose = [];
    }
    // The same date, time and round is there already (a press that was stopped half way): that one, never a second.
    if (said?.date && !keep.change) {
      const same = found.upcoming.find((b) => noteOf(b) === noteOf({ date: said.date, time: said.time, round: cleanRound(draft.round) }));
      if (same) { target = same; choose = []; }
    }
    // Moved without a new day keeps the day it has. A day that will not do is asked about whatever it changes.
    const dayKept = !!target && !said?.dayWord && !keep.day;
    if (said?.ask && !dayKept && !choose.length && (run.params?.asked ?? 0) < 3) return question(run, 'interview', said.ask, said.ask.choices, keep);
    const record = target ? recordFor(events, identOf(target.note)) : null;
    const links = linksOf(run);
    const date = said?.date || (byHand ? target?.date : dayKept ? target.date : '') || '';
    const values = {
      date, time: said?.time || padTime(target?.time) || '', round: cleanRound(draft.round) || target?.round || '',
      where: links[0] ?? draft.place ?? record?.place ?? '', alert: draft.alert ?? record?.alert ?? null,
      ...(record?.saved?.minutes ? { minutes: record.saved.minutes } : {}), private: record?.saved?.private ?? false,
    };
    const filled = byHand ? [] : [['date', said.date], ['time', said.time], ['round', draft.round], ['where', links[0] ?? draft.place]].filter(([, v]) => v).map(([n]) => n);
    const rest = draft.rest ? { words: quotedRest(draft.rest, sentence(run)) } : null;
    const data = {
      kind: 'interview', job, keep, values, filled,
      mode: target ? 'change' : undefined,
      understood: byHand || !date ? null : { date, time: values.time },
      before: target ? { date: target.date, time: target.time, round: target.round } : null,
      already: target || choose.length ? null : found.upcoming[0] ? { date: found.upcoming[0].date, on: onOf(found.upcoming[0].note) } : found.noted[0] ? { date: found.noted[0] } : null,
      pick: choose.length ? choose.map((b) => ({ on: onOf(b.note), date: b.date, time: b.time, round: b.round })) : undefined,
      hour: said?.taken, midnight: said?.midnight, second: rest,
      otherCompany: run.params?.n === job.num && draft.company && !sameCompany(draft.company, job.company) ? draft.company : '',
      statusFrom: KEEPS_STATUS.has(String(job.status).toLowerCase()) ? '' : job.status,
      reminderLine: target ? 'updates' : 'gets', calendarBefore: !!record?.saved,
    };
    const seen = [job.num, job.status, bookedOf(job.notes).map((b) => b.note), target?.note ?? '', keep];
    return { type: 'check', kind: 'interview', run, job, target, data, seen };
  }

  // "In two hours" means then, and the usual alerts (a day and an hour before) are over for anything less than an hour away.
  function ringsThen(run, draft, said) {
    const at = sentAt(run);
    if (!at || !said?.date || !said.time) return false;
    return /^\+\d+[hm]$/.test(draft.day ?? '') || Date.parse(`${said.date}T${said.time}Z`) - Date.parse(`${at.date}T${at.time}Z`) < 3600000;
  }

  function reminderView(run, draft, keep) {
    const byHand = keep.by === 'hand';
    const instead = run.kind === 'interview-draft';
    const said = byHand ? null : when(run, draft, 'reminder', keep.day);
    if (said?.ask && (run.params?.asked ?? 0) < 3) return question(run, 'reminder', said.ask, said.ask.choices, keep);
    const words = instead ? ['Interview', draft.company && `with ${draft.company}`].filter(Boolean).join(' ') : draft.what ?? '';
    const what = putLinks(byHand ? '' : words, linksOf(run), { append: true }); // by hand: the person's own links, so none is lost
    const values = { what, date: said?.date ?? '', time: said?.time ?? '', repeat: draft.repeat ?? 'none', alert: draft.alert ?? (ringsThen(run, draft, said) ? 0 : null) };
    const data = {
      kind: 'reminder', keep, values, filled: byHand ? [] : ['what', 'date', 'time', 'repeat'].filter((n) => values[n]),
      understood: byHand || !values.date ? null : { date: values.date, time: values.time },
      hour: said?.taken, midnight: said?.midnight, second: draft.rest ? { words: quotedRest(draft.rest, sentence(run)) } : null,
      jobHunt: instead, hint: !instead && careerOn() && saidInterview(sentence(run)), noJobs: !(readTracker(dataDir) ?? []).length,
    };
    return { type: 'check', kind: 'reminder', run, data, seen: [keep] };
  }

  // What the run needs now, for a set of choices. Also completes a check view with what every page of it shows.
  function view(run, choices) {
    const { draft, question: asked } = draftOf(run);
    const keep = { ...choices };
    const kind = run.kind === 'interview-draft' && keep.as !== 'reminder' ? 'interview' : 'reminder';
    if (keep.by !== 'hand' && !draft) {
      if (!asked) return { type: 'none', kind, run };
      if ((run.params?.asked ?? 0) < 3) return question(run, kind, asked, [], keep);
      keep.by = 'hand'; // asked three times: the person fills it in
    }
    const known = keep.by === 'hand' ? {} : draft;
    const v = kind === 'interview' ? interviewView(run, known, keep) : reminderView(run, known, keep);
    if (v.type !== 'check') return v;
    const zoned = v.data.values.date && v.data.values.time ? momentOf(v.data.values.date, v.data.values.time, zone) : null;
    Object.assign(v.data, {
      runId: run.id, today: today(), said: sentence(run), ai: aiOfRun(run), back: backOf(run, v.kind, v.job),
      seen: createHash('sha256').update(JSON.stringify(v.seen)).digest('hex'),
      clock: zoned && zoned.kind !== 'ok' ? { kind: zoned.kind, date: v.data.values.date, time: v.data.values.time, uses: zoned.time } : null,
    });
    return v;
  }

  function over(run, kind, decision) {
    const where = String(decisions.all()[`${run.id}:at`] ?? '');
    const openHref = where.startsWith('job:') ? jobPage(Number(where.split(':')[1])) : where ? '/reminders' : run.kind === 'reminder-draft' ? '/reminders' : '';
    return overPage({ kind, said: sentence(run), decision, openHref });
  }

  // The page of GET /tasks/confirm/<run id> for a draft run.
  function render(ctx, run) {
    const id = run.id;
    const ai = aiOfRun(run);
    const interview = run.kind === 'interview-draft';
    const kind = interview ? 'interview' : 'reminder';
    if (interview && !careerOn()) return offPage('career');
    const decision = decisions.all()[id];
    if (decision === 'answered' && run.status === 'done') {
      const q = parseAsk(readJson(run, 'ask.json'));
      return { title: 'Reminder question', body: html`${pageHeader({ title: 'Reminder question', back: ['/tasks', 'Tasks'] })}<section class="card"><p class="note">You said: <span class="private">“${wordsOf(run)}”</span></p>${q ? html`<p class="private">${ai.Name} asked: ${q.ask}</p>` : ''}<p>You answered ${ai.name}’s question.</p></section>` };
    }
    if (decision && decision !== 'answered') return over(run, kind, decision);
    if (run.status === 'queued' || run.status === 'running') {
      return { title: `${ai.Name} is working on it`, body: html`${raw('<meta http-equiv="refresh" content="2">')}${pageHeader({ title: `${ai.Name} is working on it`, back: ['/tasks', 'Tasks'] })}<section class="card" role="status"><p class="private">“${sentence(run)}”</p><p class="note">This page updates by itself. You can leave it: the result waits under Tasks.</p>
<form method="post" action="/tasks/cancel/${id}">${csrfInput(ctx.csrf)}<input type="hidden" name="stay" value="1"><button type="submit" class="btn btn-quiet">Stop</button></form></section>` };
    }
    const choices = choicesOf(ctx.query);
    if (interview && choices.as === 'reminder' && !remindersOn()) return offPage('reminders');
    const failed = run.status !== 'done';
    if (failed && choices.by !== 'hand') {
      const signedIn = ['codex', 'copilot', 'ollama'].includes(run.ai) || ready.quietly(run.kind, run.params);
      const back = interview && run.params?.n ? [jobPage(run.params.n), 'Back to the job'] : interview ? ['/career', 'Back to Next up'] : ['/reminders', 'Back to Reminders'];
      return failPage(ctx, { run, said: sentence(run), back, ready: signedIn });
    }
    const v = view(run, choices);
    if (v.type === 'none') return over(run, kind, '');
    if (v.type === 'which') return whichPage({ ...v.data, reminders: remindersOn(), said: sentence(run), runId: id, csrf: ctx.csrf, back: ['/career', 'Back to Next up'] });
    if (v.type === 'question') {
      const title = v.kind === 'interview' ? 'Add an interview' : 'Add a reminder';
      return { title: `${ai.Name} asks`, body: html`${pageHeader({ title, back: v.kind === 'interview' ? ['/career', 'Back to Next up'] : ['/tasks', 'Tasks'] })}${askBack(ctx, { ...v.asked, ai, timed: true, keep: v.keep, action: `/tasks/answer/${id}`, said: sentence(run), cancel: [`/tasks/skip/${id}`, 'Cancel'] })}` };
    }
    return checkPage({ ...v.data, csrf: ctx.csrf });
  }

  // The links are taken out before anything is started, so no link reaches the AI, the run's label or its log.
  function sent(params) {
    const { text, links } = takeLinks(params.text);
    return { ...params, text, links, at: atOf(clockNow(), zone) };
  }

  // The green line on the page a save leads to (?said=<run id>). The words are built here from the saved draft.
  function saidPage(url, page) {
    const [path, query] = String(url ?? '').split('?');
    const id = new URLSearchParams(query ?? '').get('said') ?? '';
    if (!RUN_ID_RE.test(id) || !SAID_ON.test(path)) return page;
    const all = decisions.all();
    const [type, num, ...stamp] = String(all[`${id}:at`] ?? '').split(':');
    const run = type ? getRuns().get(id) : null;
    if (!run) return page;
    const flags = String(all[`${id}:said`] ?? '');
    const { draft } = draftOf(run);
    const [date, time] = stamp.join(':').split(' ');
    const moment = date && time ? momentOf(date, time, zone) : null;
    return savedPage(page, {
      kind: type === 'job' ? 'interview' : 'reminder', reminder: flags.includes('r'), noFile: flags.includes('f'),
      already: flags.includes('x'), link: flags.includes('p') ? 'saved' : flags.includes('q') ? 'removed' : '', alert: flags.includes('n') ? 'saved' : flags.includes('m') ? 'usual' : '',
      lost: flags.includes('t') ? 'time' : flags.includes('a') ? 'alert' : '', still: draft?.rest ? quotedRest(draft.rest, sentence(run)) : '',
      clock: moment && moment.kind !== 'ok' ? { kind: moment.kind, date, time, uses: moment.time, today: today() } : null,
    });
  }

  return { view, render, sent, saidPage, careerOn, remindersOn, zone, clockNow, friendly: (date) => friendlyDate(date, today()) };
}
