// "Say it in one sentence": the Check and save page, the failure pages and the line after saving. Plain data in,
// { title, body } out. Nothing is read or written here. Everything said, typed or answered by an AI is private and escaped.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { longDate, friendlyDate } from '../dates.mjs';
import { titleOf } from '../data/ics.mjs';
import { alertLabel, alertOptions } from '../data/say-values.mjs';
import { aiWords, aiOfRun } from '../ai-words.mjs';
import { retryParts } from './named-ai.mjs';
import { failedBox } from './codex-failed.mjs';
import { writtenBy } from '../ai-words.mjs';
import { underHeader } from './you-asked.mjs';
import { mapHtml } from '../html.mjs';

const TASKS = ['/tasks', 'Tasks'];
const LENGTHS = [[30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1 and a half hours'], [120, '2 hours']];
const REPEATS = [['none', 'No repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']];

export const SAY_ERRORS = Object.freeze({
  passed: (date) => `${friendlyDate(date, '')} has passed. Pick a day from today on.`,
  noDate: 'Choose a date.',
  needsTime: (alert) => `“${alertLabel(alert)}” needs a time. Add a time, or choose “The usual ones”.`,
  noWhat: 'Say what to remind you about.',
  longWhat: 'That is too long. Use 300 characters or fewer.',
  timePassed: (time) => `${time} today has passed. Pick a later time, or a later day.`,
  clash: 'You already have an interview for this job on that day and time. Nothing was changed.',
  changed: 'This changed while you were looking. Check it again.',
});

// The address of the check page with its choices. Only numbers, hashes and fixed words go in it.
export const confirmHref = (runId, params = {}) => {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null)).toString();
  return `/tasks/confirm/${runId}${query ? `?${query}` : ''}`;
};
export const youSaid = (said) => (said ? html`<p class="note">You said: <span class="private">“${said}”</span></p>` : '');
const hidden = (text) => html`<span class="private">${text}</span>`;
// An hour the clocks skip or repeat: the words of the calendar page.
const clockWords = ({ kind, date, time, uses }, today) => (kind === 'skipped'
  ? `${time} does not exist on ${friendlyDate(date, today)}, because the clocks go forward. The file uses ${uses}.`
  : `${time} happens twice on ${friendlyDate(date, today)}, because the clocks go back. The file uses the first one.`);
const note = (text, kind = '', role = 'note') => html`<div class="notice${kind ? ` notice-${kind}` : ''}" role="${role}"><div>${text}</div></div>`;
const shortWhen = ({ date, time, round }, today) => html`${friendlyDate(date, today)}${time ? `, ${time}` : ''}${round ? html`, ${hidden(round)}` : ''}`;

// One labelled box. A message sits under it and is tied to it.
function field(data, name, label, control) {
  const error = data.errors?.[name];
  const filled = data.filled?.includes(name);
  const attrs = html` name="${name}"${error ? html` aria-invalid="true" aria-describedby="say-err-${name}"` : ''}`;
  return html`<div><label><span>${label}${filled ? html` <span class="fill-mark">Filled by ${(data.ai ?? aiWords('claude')).name}</span>` : ''}</span> ${control(attrs, filled ? 'is-filled' : '')}</label>${error ? html`<p class="field-error" id="say-err-${name}">${error}</p>` : ''}</div>`;
}
const input = (data, name, label, type, extra = '', max = 0) => field(data, name, label, (attrs, mark) => html`<input type="${type}"${attrs} value="${data.values[name] ?? ''}" class="${[extra, mark].filter(Boolean).join(' ')}"${max ? html` maxlength="${max}"` : ''}>`);
const select = (data, name, label, options, chosen) => field(data, name, label, (attrs, mark) => html`<select${attrs} class="${mark}">${options.map(([v, words]) => html`<option value="${v}"${v === chosen ? html` selected` : ''}>${words}</option>`)}</select>`);

const boxes = (data) => (data.kind === 'reminder'
  ? html`${input(data, 'what', 'What', 'text', 'private', 300)}${input(data, 'date', 'Date', 'date')}${input(data, 'time', 'Time (optional)', 'time')}${select(data, 'repeat', 'Repeat', REPEATS, data.values.repeat ?? 'none')}`
  : html`${input(data, 'date', 'Date', 'date')}${input(data, 'time', 'Time (optional)', 'time')}${input(data, 'round', 'Round (optional)', 'text', 'private')}${input(data, 'where', 'Meeting link or place (optional)', 'text', 'private')}`);

function notices(data) {
  const { kind, understood, job, today, before, already, second, midnight, otherCompany, hour, keep = {}, runId } = data;
  const wrong = Object.keys(data.errors ?? {}).length > 0;
  const to = (params) => confirmHref(runId, { ...keep, ...params });
  return [
    data.problem ? note(data.problem, 'danger', 'alert') : '',
    wrong ? note('Nothing was saved. Check the marked boxes.', 'danger', 'alert') : '',
    hour?.part === 'afternoon' ? note(`You said “at ${hour.said}”. Taken as ${understood?.time ?? data.values.time}, in the afternoon. Change the time if you meant ${hour.other}.`) : '',
    understood && !understood.time && !wrong ? note('No time yet. Add it here, or save a whole-day entry.') : '',
    data.clock ? note(clockWords(data.clock, today)) : '',
    midnight ? note(`It is just after midnight. “${midnight.word}” was taken as ${longDate(midnight.date)} ${midnight.date.slice(0, 4)}, counted from ${friendlyDate(midnight.from, midnight.from)}.`) : '',
    before ? note(html`Before: ${shortWhen(before, today)}. What you did not say stays as it was. <a href="${to({ change: 'new' })}">Add it as a second interview instead</a>`, 'info') : '',
    already ? note(html`This job already has an interview on ${friendlyDate(already.date, today)}.${already.on ? html` <a href="${to({ change: already.on })}">Change that one instead</a>` : ''}`, 'info') : '',
    second ? note(second.words ? html`I took the first thing only. Say this one on its own: ${hidden(`“${second.words}”`)}` : 'I took the first thing only. Say the other one on its own.', 'info') : '',
    kind === 'interview' && otherCompany ? note(html`You said ${hidden(`“${otherCompany}”`)}, but you are on the ${hidden(job.company)} job. It will be saved here. <a href="${to({ job: 'pick' })}">Choose another job</a>`) : '',
  ];
}

// What else the press changes. Only the sentences that are true.
function alsoLine({ kind, statusFrom, reminderLine, calendarBefore, jobHunt }) {
  if (kind === 'reminder') return jobHunt ? html`<p class="note">It goes to Reminders under Job hunt. No job is changed.</p>` : '';
  const lines = [
    statusFrom ? `Also: the job’s status changes from ${statusFrom} to Interview.` : '',
    reminderLine ? `Reminders ${reminderLine === 'updates' ? 'updates its line' : 'gets one line'}${reminderLine === 'updates' ? '.' : ' for it.'}` : '',
    calendarBefore ? 'If you added it to your calendar before, the new file updates that entry. If you see two, delete the old one.' : '',
  ].filter(Boolean);
  return lines.length ? html`<p class="note">${lines.join(' ').replace('gets one line for it.', 'gets one line.')}</p>` : '';
}

function calendar(data) {
  const { kind, values, job, understood } = data;
  // Filled in by hand, the time is still open, so the title does not say it is missing.
  const event = kind === 'reminder' ? { kind, what: values.what } : { kind, company: job.company, role: job.role, round: values.round, time: values.time || !understood };
  const minutes = values.minutes ?? (kind === 'reminder' ? 30 : 60);
  const alerts = [['', 'The usual ones'], ...alertOptions(values.alert).map((m) => [m, alertLabel(m)])];
  return html`<h2>In your calendar</h2><p class="cal-open">${hidden(titleOf(event))}</p><p class="cal-private">${titleOf({ private: true })}</p>
<div class="say-fields">${select(data, 'alert', 'Remind me', alerts, values.alert ?? '')}</div>
<p class="note">The usual ones: 1 day and 1 hour before. With no time: 9:00 on the day. Some calendar apps use their own alert settings instead.</p>
${values.time ? html`<fieldset class="cal-choice"><legend>How long</legend><div class="cal-options">${LENGTHS.map(([v, words]) => html`<label><input type="radio" name="minutes" value="${v}"${v === minutes ? html` checked` : ''}> ${words}</label>`)}</div></fieldset>` : ''}
<fieldset class="cal-choice"><legend>Privacy</legend><label><input type="checkbox" name="private"${values.private ? html` checked` : ''}> Keep it private</label><p class="note safe">For a calendar others can see. The title is only "Appointment". No company, role, link, place or text.</p></fieldset>`;
}

const understoodLine = ({ date, time }) => html`<p><strong>Understood: ${longDate(date)} ${date.slice(0, 4)}, ${time || 'no time yet'}</strong></p>`;

// Which interview is meant is not clear: a link each, and nothing to save until one is picked.
const pickList = ({ pick, today, runId, keep = {} }) => html`<ul class="list-card">${pick.map((i) => html`<li class="list-row"><div class="row-main"><a href="${confirmHref(runId, { ...keep, change: i.on })}">Change this one: ${shortWhen(i, today)}</a></div></li>`)}</ul>
<p><a class="btn btn-secondary" href="${confirmHref(runId, { ...keep, change: 'new' })}">Add it as a new interview</a></p>`;

// data: { kind: 'interview'|'reminder', mode: 'change'?, runId, csrf, seen, today, back: [href, words], said, keep (choices
//   made so far, sent on with the press), job: { num, company, role }, understood: { date, time } or null (by hand),
//   values: { date, time, round, where, what, repeat, alert, minutes, private }, filled: [box names], ai,
//   errors: { box: words }, problem, hour (resolveTime's taken), midnight, before, already: { date, on? }, second: { words },
//   clock: { kind: 'skipped'|'twice', date, time, uses }, otherCompany, pick: [{ on, date, time, round }], statusFrom, reminderLine: 'gets'|'updates', calendarBefore,
//   jobHunt (a reminder instead of an interview), hint (an interview said in the Reminders box) }
export function checkPage(data) {
  const { kind, runId, csrf, seen, job, keep = {}, pick } = data;
  const skip = `/tasks/skip/${runId}`;
  const question = kind === 'reminder' ? 'Add this reminder?' : data.mode === 'change' || pick ? 'Change this interview?' : 'Add this interview?';
  const jobLine = kind === 'interview'
    ? html`<p>Job: ${hidden(`${job.company}, ${job.role} #${job.num}`)} · <a href="${confirmHref(runId, { ...keep, job: 'pick' })}">Choose another job</a></p>` : '';
  const top = html`<p class="confirm-sentence">${question}</p>${notices(data)}${data.understood ? understoodLine(data.understood) : ''}${jobLine}`;
  const card = pick
    ? html`<section class="card confirm">${top}${pickList(data)}<form method="post" action="/tasks/skip/${runId}">${csrfInput(csrf)}<button type="submit" class="btn btn-quiet" name="stay" value="1">Cancel</button></form></section>`
    : html`<form class="card confirm cal-check" method="post" action="/tasks/apply/${runId}">${csrfInput(csrf)}<input type="hidden" name="seen" value="${seen}">${Object.entries(keep).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
${top}<div class="say-fields">${boxes(data)}</div>${alsoLine(data)}${calendar(data)}
<div class="confirm-buttons"><button type="submit" class="btn btn-primary" name="go" value="file">Save and get the calendar file</button><button type="submit" class="btn btn-secondary" name="go" value="only">Save only</button><button type="submit" class="btn btn-quiet" name="stay" value="1" formaction="${skip}" formnovalidate>Cancel</button></div>
<p class="confirm-foot">Nothing is saved until you press Save.</p></form>`;
  // With no job there is no box on Next up to point to.
  const where = data.noJobs ? html`Add the job first on <a href="/career">Job hunt</a>` : html`Use the box on <a href="/career">Next up</a>`;
  const hint = data.hint ? note(html`Is this a job interview? ${where}, so it is saved with the job.`, 'info') : '';
  return { title: 'Check and save', body: html`<div class="say-page">${pageHeader({ title: 'Check and save', sub: 'Change what is wrong, then save.', back: data.back })}${youSaid(data.said)}${data.ai ? writtenBy(data.ai) : ''}${hint}${card}</div>` };
}

// After Cancel, or a second press. decision: 'skipped' or 'applied'.
export function overPage({ kind, said, decision, openHref }) {
  const title = kind === 'reminder' ? 'Reminder draft' : 'Interview draft';
  const body = decision === 'applied'
    ? html`<p>This is already saved.</p>${openHref ? html`<a class="btn btn-secondary" href="${openHref}">${kind === 'reminder' ? 'Open Reminders' : 'Open the job'}</a>` : ''}`
    : html`<p>${decision === 'skipped' ? 'You did not add it.' : 'Nothing is waiting here.'}</p>`;
  return { title, body: html`<div class="say-page">${pageHeader({ title, back: TASKS })}<section class="card">${youSaid(said)}${body}</section></div>` };
}

// A run that gave no draft: failed, stopped, not the expected shape, not set up (ready: false) or signed out.
// The sentence is kept and the form can always be filled by hand.
export function failPage(ctx, { run, said, back, ready = true }) {
  const ai = aiOfRun(run);
  const title = `${ai.Name} could not do it`;
  const why = run.status === 'cancelled' ? 'You stopped it. Nothing was saved.'
    : /expected shape/.test(run.error ?? '') ? run.error : `${ai.Name} could not fill this in. Your words are kept above. Nothing was saved.`;
  const red = note(why, 'danger', 'alert');
  const box = ready ? failedBox(ctx, run, red, { noAgain: true }) : note(html`${ai.Name} is not set up yet. <a href="/getting-ready">Get ready</a>`, 'danger', 'alert');
  const again = ready ? retryParts(ctx, run) : null;
  const retry = again ? html`<form method="post" action="/tasks/retry/${run.id}" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="stay" value="1">${again.field}<button type="submit" class="btn btn-primary">Try again</button></form> ` : '';
  return { title, body: html`<div class="say-page">${pageHeader({ title, back })}${youSaid(said)}${box}<div class="row-actions">${retry}<a class="btn ${ready ? 'btn-secondary' : 'btn-primary'}" href="${confirmHref(run.id, { by: 'hand' })}">Fill it in myself</a></div>${again?.note ?? ''}</div>` };
}

// The green line on the page after a save: part 1's saved page, the job's page or Reminders.
// { kind, reminder (its line was written), lost: 'time'|'alert', noFile, still (the second thing, as said),
//   already (the interview was there before), link: 'saved'|'removed', alert: 'saved'|'usual' (what was stored for it) }
export function savedPage(page, { kind, reminder = false, lost = '', noFile = false, still = '', clock = null, already = false, link = '', alert = '' }) {
  const stored = already ? [
    link === 'saved' ? 'Its meeting link or place was saved.' : link ? 'Its meeting link or place was taken off.' : '',
    alert === 'saved' ? 'Its alert was saved.' : alert ? 'Its alert is now the usual one.' : '',
  ] : [];
  const words = [
    already ? 'This interview is already there.' : kind === 'interview' ? 'Interview saved.' : 'Reminder added.',
    ...stored,
    lost ? `Its ${lost} could not be kept.` : kind === 'interview' && reminder && !noFile && !already ? 'Reminder added.' : '',
    noFile ? 'The calendar file could not be made. Press Add to calendar to try again.' : '',
  ].filter(Boolean).join(' ');
  const line = html`${note(words, noFile || lost ? 'info' : 'success', 'status')}${clock ? note(clockWords(clock, clock.today)) : ''}${still ? note(html`Still to say: ${hidden(`“${still}”`)}`, 'info') : ''}`;
  // Under the page heading. The Reminders page has a plain heading, not a page header.
  let found = false;
  const placed = underHeader({ ...page, body: mapHtml(page.body, (s) => { found ||= s.includes('</header>'); return s; }) }, line);
  return found ? placed : { ...page, body: mapHtml(page.body, (s) => s.replace(/<\/h1>(<p class="page-sub">[\s\S]*?<\/p>)?/, (m) => `${m}${line.__html}`)) };
}
