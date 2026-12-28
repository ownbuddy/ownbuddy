// Next up (/career in the new look): one job at a time with its choices, then the boxes to add jobs, fresh jobs and
// interviews. Every change is the same form as on the classic Today page and still asks first. Later stores nothing:
// it is only in the address (?skip=).
import { app, raw, html, name, section, empty, tooBigNote, icon, mapHtml } from '../../html.mjs';
import { careerPage } from '../../shell.mjs';
import { pageHeader, scoreBadge, statusDot, buttonLink } from '../../components.mjs';
import { csrfInput } from '../../http.mjs';
import { attempt } from '../../files.mjs';
import { plural } from '../../text.mjs';
import { addDays } from '../../dates.mjs';
import { moduleNotice } from '../../project-map.mjs';
import { plainFiles } from '../../data/plain-files.mjs';
import { readTracker, numberWarnings } from '../../data/tracker.mjs';
import { findReport } from '../../data/reports.mjs';
import { parseReport } from '../../data/report-sections.mjs';
import { upcomingInterviews, INTERVIEW_WINDOW_DAYS } from '../../data/interviews.mjs';
import { readFollowUps } from '../../data/follow-ups.mjs';
import { readPrep } from '../../data/career-write.mjs';
import { focusList, doneToday, parseSkip, LIST } from '../../data/next-up.mjs';
import { findEntry, statusUndoValid } from '../../actions/undo-rule.mjs';
import { appLine, statusWord } from '../../look/words.mjs';
import { todaySlots, readDue, awaiting, groupOf, appLink, warningNotes, seeAllDue } from '../career.mjs';
import { warmSetupBanner } from '../career-settings.mjs';
import { followedUpForm, snoozeForm } from '../career-followup-forms.mjs';
import { readLoggedFollowups } from '../../data/logged-followups.mjs';
import { oneClickForm, quickEvaluateForm, PASTE_NOTE, formHelperLink } from '../career-ai-forms.mjs';
import { foundBlock } from './found.mjs';
import { checkInWords } from './check-in-words.mjs';
import { removeLoggedForm } from '../career-follow-ups-extra.mjs';
import { routeStops, friendlyDate } from './job.mjs';
import { sayCard } from '../say-box.mjs';
import { createDecisions, needsYou } from '../../tasks/tasks.mjs';
import { join } from 'node:path';

const SEE_ALL_DECIDE = '/career/applications?status=Evaluated&sort=score&dir=desc';
const BANDS = {
  offer: ['check', 'You have an offer'], interview: ['today', 'Interview'], reply: ['inbox', 'They replied'],
  filled: ['cv', 'A form is ready to check'], checkin: ['followups', 'Time to check in'], decide: ['clock', 'Your call'],
};
const NOTES = {
  offer: 'Ownbuddy explains the offer. You answer it yourself.',
  interview: 'Opening the preparation changes nothing.',
  reply: 'Nothing is sent. The date only goes into your own list.',
  filled: 'Ownbuddy never presses Submit. You check it and send it yourself.',
  checkin: 'Ownbuddy writes the draft. You send it.',
  decide: 'Ownbuddy helps with the form. You check it and send it yourself.',
};

const address = (params) => {
  const q = Object.entries(params).filter(([, v]) => v !== '' && v !== 0).map(([k, v]) => `${k}=${v}`).join('&');
  return q ? `/career?${q}` : '/career';
};
const key = (k) => html` <kbd aria-hidden="true">${k}</kbd>`;
const keyLink = (href, label, k, kind = 'primary') => html`<a class="btn btn-${kind}" href="${href}" data-key="${k.toLowerCase()}">${label}${key(k)}</a>`;

function statusButton(row, status, label, ctx, { k = '', kind = 'secondary' } = {}) {
  return html`<form method="post" action="/career/do/status" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="status" value="${status}"><input type="hidden" name="back" value="/career"><button type="submit" class="btn btn-${kind}"${k ? html` data-key="${k.toLowerCase()}"` : ''}>${label}${k ? key(k) : ''}</button></form>`;
}

// The sentence of why this job is on top.
function reason(item, ctx) {
  const { type, row } = item;
  if (type === 'offer') return 'Read it with care before you answer.';
  if (type === 'interview') return `Interview ${item.interview.date === ctx.today ? 'today' : 'tomorrow'}${item.interview.time ? ` at ${item.interview.time}` : ''}${item.interview.round ? `, ${item.interview.round}` : ''}. Have your preparation ready.`;
  if (type === 'reply') return 'There is no interview date yet. Add it, so it is not lost.';
  if (type === 'filled') return 'The answers are typed into their form.';
  if (type === 'checkin') {
    const days = item.entry.daysSinceApplication;
    return `${days === 0 ? 'You applied today' : `You applied ${plural(days, 'day')} ago`} and the check-in date has passed.`;
  }
  const rep = findReport(ctx.dataDir, row); // the one report this page reads
  const parsed = rep.state === 'ok' ? parseReport(rep.text) : null;
  const meta = plainFiles([parsed?.legitimacy, parsed?.verdictLine].filter(Boolean).join(' · '));
  return html`<strong>${groupOf(row.score, parsed?.legitimacy)}.</strong>${meta ? ` ${meta}` : ''}`;
}

function choices(item, ctx, later) {
  const { type, row, num } = item;
  const job = `/career/applications/${num}`;
  const skip = keyLink(later, 'Later', 'L', 'secondary');
  const open = buttonLink(job, 'Open job', { kind: 'quiet' });
  if (type === 'offer') return html`${keyLink(`${job}#claude`, 'Explain this offer', 'A')}${skip}${open}`;
  if (type === 'interview') {
    const saved = attempt(() => readPrep(ctx.dataDir, row)).value;
    return html`${keyLink(`${job}#${saved ? 'saved-prep' : 'claude'}`, 'Open preparation', 'A')}${skip}${open}`;
  }
  if (type === 'reply') return html`${keyLink(`${job}#interview-date`, 'Book the interview', 'A')}${skip}${open}`;
  if (type === 'filled') return html`${keyLink(`/career/one-click/${item.job.id}`, 'Check the form', 'A')}${skip}${open}`;
  if (type === 'checkin') {
    const form = { csrf: ctx.csrf, back: '/career', today: ctx.today };
    const checked = mapHtml(followedUpForm(item.entry, form), (t) => t.replace(/class="btn btn-secondary btn-sm" aria-label="[^"]*">Mark followed up<\/button>/,
      'class="btn btn-secondary" data-key="s">I checked in <kbd aria-hidden="true">S</kbd></button>'));
    const week = html`<form method="post" action="/career/do/followup-snooze" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${num}"><input type="hidden" name="back" value="/career"><input type="hidden" name="date" value="${addDays(ctx.today, 7)}"><button type="submit" class="btn btn-secondary" data-key="l">Snooze 1 week${key('L')}</button></form>`;
    return html`${keyLink(`${job}#messages`, 'Write a draft', 'A')}${checked}${week}${checkInWords(snoozeForm(item.entry, form))}${open}`;
  }
  return html`${keyLink(`${job}/apply`, 'Prepare to apply', 'A')}${statusButton(row, 'Discarded', 'Drop this job', ctx, { k: 'S' })}${skip}${statusButton(row, 'Applied', 'I applied', ctx, { kind: 'quiet' })}${open}`;
}

function ticket(item, ctx, later) {
  const [ic, band] = BANDS[item.type];
  const title = item.type === 'interview' ? `Interview ${item.interview.date === ctx.today ? 'today' : 'tomorrow'}${item.interview.time ? ` at ${item.interview.time}` : ''}` : band;
  return html`<article class="rf-ticket" aria-labelledby="rf-job"><p class="rf-band">${icon(ic)} ${title}</p><div class="rf-body">
<div class="rf-who">${scoreBadge(item.row.score)}<div><h2 id="rf-job">${appLink(item.num, name(item.row.company))}</h2><p class="muted">${name(item.row.role)}</p></div>${statusDot(item.row.status, statusWord(item.row.status))}</div>
${routeStops(item.row.status)}
<p class="rf-why">${reason(item, ctx)}</p>
<div class="rf-choices">${choices(item, ctx, later)}</div>
<p class="note">${NOTES[item.type]}</p></div></article>`;
}

function progress(done, left) {
  const passed = done % LIST;
  const total = Math.min(LIST, passed + left);
  const dots = Array.from({ length: total }, (_, i) => html`<i class="${i < passed ? 'on' : i === passed ? 'now' : 'ahead'}"></i>`);
  return html`<div class="rf-progress"><span>${passed + 1} of ${total}</span><span class="rf-dots" role="img" aria-label="${passed} of ${total} done">${dots}</span></div>`;
}

const endPage = (title, text, actions) => html`<div class="rf-end"><h2>${title}</h2><p>${text}</p><div class="rf-row rf-center">${actions}</div></div>`;

// The questions and answers of the changes made from here, in short words. Display only: the stored sentence stays.
// -> { ask, done } or null (the plan's own words are used).
export function shortWords(action, args, ctx) {
  const from = () => attempt(() => findEntry(ctx.state, args?.entryId)).value?.change?.from;
  if (action === 'status' && args?.rows?.length === 1 && args.status) {
    const [r] = args.rows;
    return { ask: `Move ${r.company} from ${statusWord(r.status)} to ${statusWord(args.status)}?`, done: `${r.company} is now ${statusWord(args.status)}.` };
  }
  if (action === 'status-undo' && args?.rows?.length === 1 && from()) {
    const [r] = args.rows;
    return { ask: `Move ${r.company} back to ${statusWord(from())}?`, done: `${r.company} is back to ${statusWord(from())}.` };
  }
  if (action === 'followup-log' || action === 'followup-snooze') {
    const company = args?.row?.company ?? (readTracker(ctx.dataDir) ?? []).find((r) => r.num === args?.n)?.company;
    if (!company) return null;
    if (action === 'followup-log') return { ask: `Note that you checked in with ${company}?`, done: `Noted that you checked in with ${company}.` };
    const date = friendlyDate(args.date, ctx.today);
    return { ask: `Move the next check-in with ${company} to ${date}?`, done: `The next check-in with ${company} is ${date}.` };
  }
  return null;
}

// The one line after a change: what was done, Undo where it is allowed, and Details.
function didLine(ctx) {
  const id = String(ctx.query?.get?.('did') ?? '');
  if (!/^[\w-]{1,64}$/.test(id)) return '';
  const entry = attempt(() => findEntry(ctx.state, id)).value;
  if (!entry || !entry.ok || entry.back !== '/career') return '';
  // The short words replace the stored sentence; anything the summary says after it is kept.
  const said = shortWords(entry.action, entry.args, ctx)?.done;
  let text = String(entry.summary ?? '').replace(/^Done\. /, '');
  if (said && text.startsWith(String(entry.sentence))) text = `${said}${text.slice(String(entry.sentence).length)}`;
  let act = '';
  const n = entry.args?.n;
  if (entry.undo?.action === 'status-undo') {
    if (statusUndoValid(entry, ctx.dataDir, ctx.state)) {
      const fields = [...Object.entries(entry.undo.fields || {}), ['entry', entry.id], ['back', '/career']];
      act = html`<form method="post" action="/career/do/status-undo" class="row-form">${csrfInput(ctx.csrf)}${fields.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn btn-quiet btn-sm" data-key="u">Undo${key('U')}</button></form>`;
    }
  } else if (/^followup-(log|snooze)$/.test(entry.action) && Number.isInteger(n)) {
    // A check-in logged just now is removed from here (the confirm page asks first).
    const logged = entry.action === 'followup-log' ? attempt(() => readLoggedFollowups(ctx.dataDir).find((r) => r.appNum === n)).value : null;
    act = logged ? removeLoggedForm(logged, { csrf: ctx.csrf, back: '/career' })
      : html`<a class="rf-link" href="/career/applications/${n}#messages">${entry.action === 'followup-log' ? 'Open the job' : 'Change the date'}</a>`;
  }
  return html`<div class="rf-did" role="status"><p>Done. ${plainFiles(appLine(text))}</p>${act}<a class="rf-link" href="/career/actions/${entry.id}">Details</a></div>`;
}

function interviewList(ctx, ivRead, interviews) {
  return section('Upcoming interviews', () => (ivRead.error ? tooBigNote(ivRead.error.file) : html`<p class="note">Next ${INTERVIEW_WINDOW_DAYS} days.</p>${
    interviews.length === 0 ? empty(`No interviews booked in the next ${INTERVIEW_WINDOW_DAYS} days.`)
      : html`<ul class="list-card">${interviews.map((i) => html`<li class="list-row"><span class="date-chip">${friendlyDate(i.date, ctx.today)}</span><div class="row-main"><p class="row-title">${appLink(i.num, i.company)} <span class="muted">${i.role}</span></p><p class="row-meta">${[i.time, i.round].filter(Boolean).join(' · ')}</p></div></li>`)}</ul>`}`), 'interviews');
}

// The two paste boxes, each closed until asked for. Open on a first start, and while a pasted job is being worked on.
function addBoxes(ctx, first) {
  let job = null;
  let lists = [];
  try { job = ctx.oneClick?.active?.() ?? null; } catch { job = null; }
  try { lists = ctx.paste?.run?.list?.() ?? []; } catch { lists = []; }
  const busy = first || Boolean(job) || lists.some((l) => l && ['reading', 'review', 'applying'].includes(l.status));
  const box = oneClickForm({ csrf: ctx.csrf, back: '/career', job, lists, id: 'one-click', heading: 'Paste a job', note: '', helper: '' });
  const match = mapHtml(quickEvaluateForm({ csrf: ctx.csrf, back: '/career', id: 'today-eval' }), (t) => t.replace('<h2>Only score a job</h2>', ''));
  return html`<details class="rp-fold rf-box-fold"${busy || ctx.query?.get?.('paste') === '1' ? raw(' open') : ''}><summary>Paste a job</summary><p class="note">Paste one link or a whole list. Ownbuddy finds the match, writes the CV and letter and fills the form. You press Submit yourself.</p>${mapHtml(box, (t) => t.replace(/<h2>[^<]*<\/h2>/, ''))}
<details class="rp-fold"><summary>What can I paste?</summary>${PASTE_NOTE}</details><p class="note">${formHelperLink(app('Form helper'))}</p></details>
<details class="rp-fold rf-box-fold"${first || ctx.query?.get?.('match') === '1' ? raw(' open') : ''}><summary>Only get the match</summary>${match}</details>`;
}

// A finished match that is not saved yet: one line, so it is not lost when the person left its page.
function waitingMatches(ctx) {
  const list = attempt(() => { const done = createDecisions(join(ctx.dataDir, 'ui-state')).all(); return (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'evaluate' && needsYou(r, done)); }).value ?? [];
  if (!list.length) return '';
  return html`<p class="notice notice-info">${list.length === 1 ? 'A match is ready and not saved yet.' : `${list.length} matches are ready and not saved yet.`} <a href="${list.length === 1 ? `/career/runs/${list[0].id}` : '/tasks'}">${list.length === 1 ? 'See the match' : 'See them'}</a></p>`;
}

export async function render(ctx) {
  await warmSetupBanner(ctx);
  const rows = readTracker(ctx.dataDir);
  const list = rows ?? [];
  const fuRead = attempt(() => readFollowUps(ctx.dataDir));
  const ivRead = attempt(() => upcomingInterviews(ctx.dataDir, list, ctx.today));
  const fu = fuRead.value;
  const interviews = ivRead.value ?? [];
  const cad = await readDue(ctx, rows);
  const warnings = numberWarnings(list);
  if (fu && fu.badDates > 0) warnings.push(`${plural(fu.badDates, 'follow-up log row has', 'follow-up log rows have')} an unreadable date and ${fu.badDates === 1 ? 'was' : 'were'} skipped.`);
  if (fu && fu.badPins > 0) warnings.push(`${plural(fu.badPins, 'pin line has', 'pin lines have')} an impossible set date and ${fu.badPins === 1 ? 'was' : 'were'} skipped.`);

  const skip = parseSkip(ctx.query?.get?.('skip'));
  const more = Number(/^\d{1,3}$/.exec(String(ctx.query?.get?.('more') ?? ''))?.[0] ?? 0);
  const decisions = awaiting(list);
  const filled = attempt(() => ctx.oneClick?.list?.() ?? []).value ?? [];
  const done = doneToday(attempt(() => ctx.state?.allEntries?.() ?? []).value, ctx.today);
  const items = focusList({ rows: list, interviews, overdue: cad.due, decisions, filled: filled.filter((j) => j.status === 'filled'), today: ctx.today, skip, handled: done + skip.length });

  const dueCount = cad.note ? null : cad.due.length;
  const counts = `${dueCount === null ? '' : `${plural(dueCount, 'check-in')} due and `}${decisions.length} to decide in all.`;
  const sub = list.length ? `${items.length ? `Today's best ${Math.min(LIST, (done % LIST) + items.length)}. ` : ''}${counts}` : '';

  let main;
  let aside = '';
  if (!list.length) {
    main = endPage('Start with one job', 'Paste a job you like into one of the boxes below. It gets a match score, and this page then shows what to do next.',
      html`${buttonLink('/getting-ready', 'Open Getting ready')}${buttonLink('/career/inbox', 'Find jobs')}`);
  } else if (items.length && done > 0 && done % LIST === 0 && more < done / LIST) {
    main = endPage('You reached the end of the line', `${done} done today. The rest can wait.`,
      html`<a class="btn btn-primary" href="${address({ more: done / LIST, skip: skip.join(',') })}">Take ${Math.min(LIST, items.length)} more</a>${buttonLink('/career/applications', 'My jobs', { kind: 'quiet' })}`);
  } else if (!items.length) {
    main = skip.length
      ? endPage('You moved everything on for now', 'Nothing was changed. Start again to see those jobs.', html`<a class="btn btn-primary" href="/career?skip=">Start again</a>${buttonLink('/career/applications', 'My jobs', { kind: 'quiet' })}`)
      : endPage('Nothing left for today', 'No job needs you right now.', html`${buttonLink('/career/inbox', 'Find jobs', { kind: 'primary' })}${buttonLink('/career/applications', 'My jobs', { kind: 'quiet' })}`);
  } else {
    const [item, ...rest] = items;
    const later = address({ more, skip: [...skip, item.num].join(',') });
    main = html`${progress(done, items.length)}${ticket(item, ctx, later)}`;
    aside = html`<section class="rf-box"><h2>Coming next</h2>${rest.length
      ? html`<ul class="rf-next">${rest.slice(0, 4).map((n) => html`<li><a href="/career/applications/${n.num}"><strong>${name(n.row.company)}</strong><span class="muted">${BANDS[n.type][1]}</span></a></li>`)}</ul>`
      : html`<p class="muted">This is the last one.</p>`}</section>`;
  }
  if (list.length || cad.note) {
    aside = html`${aside}<section class="rf-box" id="due"><h2>Check-ins</h2>${cad.note ? html`<p class="note">${cad.note}</p>` : html`<p>${dueCount ? `${plural(dueCount, 'check-in is', 'check-ins are')} due.` : 'No check-ins are due.'}</p>`}
<p>${dueCount ? html`<a class="rf-link" href="${seeAllDue(cad.due)}">See all ${dueCount} due</a> ` : ''}<a class="rf-link" href="/career/follow-ups">All check-ins</a></p></section>`;
  }
  if (list.length) {
    aside = html`${aside}<section class="rf-box" id="decide"><h2>To decide</h2><p>${decisions.length ? `${plural(decisions.length, 'job waits', 'jobs wait')} for your call.` : 'Nothing is waiting for your call.'}</p>
<p><a class="rf-link" href="${SEE_ALL_DECIDE}">${decisions.length ? `See all ${decisions.length}` : 'Open the list'}</a></p></section>`;
  }

  const add = addBoxes(ctx, !list.length);
  // One compact line; on a phone only the start and the link.
  const setup = todaySlots.setupBanner(ctx);
  const banner = setup ? mapHtml(setup, (t) => t.replace(/(<\/strong> )([^<]*)(<a )/, '$1<span class="rf-more">$2</span>$3')) : '';
  return careerPage('/career', {
    title: 'Next up',
    header: pageHeader({ title: 'Next up', sub }),
    body: html`<div class="rf-next-up" data-focus data-today="${ctx.today}">${moduleNotice(ctx.map, 'career') ?? ''}${warningNotes(warnings)}${banner}${waitingMatches(ctx)}${didLine(ctx)}
<div class="${aside ? 'rf-two' : 'rf-one'}"><div>${main}${list.length ? sayCard(ctx) : ''}</div>${aside ? html`<aside class="rf-side">${aside}</aside>` : ''}</div>
${list.length || interviews.length || ivRead.error ? interviewList(ctx, ivRead, interviews) : ''}
<div class="rf-add">${add}</div>
${foundBlock(ctx)}
<section class="card more-tools"><h2>More ways Claude can help</h2><ul class="blist">
<li><span><a href="/career/skills">Tell Claude about your skills</a>: answer the skills jobs ask for, add a project from a link, or check if a course is worth it.</span></li>
<li><span><a href="/career/pitch">Cold pitch</a>: pitch yourself to a company for a role it has not posted.</span></li></ul></section></div>
<script src="/static/focus.js" defer></script>`,
  });
}
