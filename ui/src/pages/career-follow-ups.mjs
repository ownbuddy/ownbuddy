// Follow-ups page (route /career/follow-ups): who needs a nudge, from the follow-up dates script.
// Tabs, search, sort and paging are GET links. Every button is a small POST form that goes to the
// confirmation page. No JavaScript. The status select uses one form per row kept outside the table.
import { appStart } from '../look/words.mjs';
import { appStatus } from '../look/words.mjs';
import { app, html, name, raw, icon, empty, tabs, sortHeader, pager } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, initialsBadge, scoreBadge } from '../components.mjs';
import { parseListQuery, paginate, buildQuery } from '../list.mjs';
import { readTracker, STATUS_ORDER } from '../data/tracker.mjs';
import { parseCadence, viewCadence, pressingSentence, TABS, SORT_KEYS } from '../data/cadence.mjs';
import { csrfInput } from '../http.mjs';
import { friendlyDate } from '../dates.mjs';
import { isOn, readModules } from '../modules.mjs';
import { recordsFor } from '../data/calendar-list.mjs';
import { onOf } from '../data/calendar-events.mjs';
import { calendarFor, calendarHref, rowControl, byHandNotice } from './calendar-lines.mjs';
import { followedUpForm, snoozeForm, logDetailsForm, clearPinForm } from './career-followup-forms.mjs';
import { nextStepCard, oldestOverdue, bestUnapplied } from '../next-step.mjs';
import { appLink } from './career.mjs';
import { loggedFollowupsSection, seedSection, quietCompaniesSection } from './career-follow-ups-extra.mjs';

const PATH = '/career/follow-ups';
const TAB_LABEL = { all: 'All', overdue: 'Overdue', urgent: 'Urgent', waiting: 'Waiting', cold: 'Cold' };
const URGENCY_TAG = { overdue: 'tag-danger', urgent: 'tag-warning', waiting: 'tag-info', cold: 'tag-neutral' };
const COLUMNS = [['company', 'Company and role'], ['score', 'Score'], ['status', 'Status'], ['urgency', 'Urgency'], ['next', 'Next date']];

// Slot for the later wave (remove a logged follow-up, quiet companies). Replace the function to add a block.
export const followUpSlots = {
  extra: async (ctx) => html`${loggedFollowupsSection(ctx)}${seedSection(ctx)}${await quietCompaniesSection(ctx)}`,
};

const note = (text) => html`<p class="note">${text}</p>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function statusSelect(e, canChange) {
  if (!canChange) return appStatus(e.status) || html`<span class="muted">none</span>`;
  const id = `st-${e.num}`;
  const opts = STATUS_ORDER.map((s) => html`<option value="${s}"${s.toLowerCase() === String(e.status).toLowerCase() ? raw(' selected') : ''}>${appStatus(s)}</option>`);
  return html`<span class="inline-form"><select name="status" form="${id}" aria-label="New status for application ${e.num}">${opts}</select> <button type="submit" form="${id}" class="btn btn-secondary btn-sm">Change</button></span>`;
}

function nextText(e) {
  if (!e.nextFollowupDate) return html`<span class="muted">none</span>`;
  const d = e.daysUntilNext;
  const rel = d === null ? '' : d < 0 ? ` (${plural(-d, 'day', 'days')} late)` : d === 0 ? ' (today)' : ` (in ${plural(d, 'day', 'days')})`;
  return `${e.nextFollowupDate}${rel}`;
}

// ---- Add to calendar: the check-in rows of this page (both looks) and the job page's Check-ins section.

const lineOf = (found, ctx, company, from) => (found.answer !== 'ok' ? [] : rowControl(found, {
  href: calendarHref({ num: found.ident.num, what: 'checkin', from }), today: ctx.today,
  ending: `check in with ${company}, ${friendlyDate(found.current.date, ctx.today)}`,
}));

// The control of each row, by job number. No entry: nothing can be added.
export async function checkInControls(entries, ctx) {
  const events = calendarFor(ctx);
  const found = await Promise.all(entries.map(async (e) => [e.num, lineOf(await events.checkIn(e.num), ctx, e.company, 'list')]));
  return new Map(found.filter(([, control]) => control.length));
}

// For one job page. next: the date that page shows (nextFollowUp), or nothing. line: the link, only when the calendar's
// date is that same date. notices: dates a calendar file was made for that are not planned any more.
export async function jobCheckIn(ctx, row, next, shared) {
  const none = { line: '', notices: [] };
  if (!isOn(ctx.modules ?? readModules(ctx.dataDir), 'career') || ['rejected', 'discarded', 'skip'].includes(String(row.status).toLowerCase())) return none;
  const events = calendarFor(ctx);
  const saved = recordsFor(events.list().events, row.num, row.company).filter((r) => r.kind === 'checkin' && r.saved?.date >= ctx.today);
  if (!saved.length && !(next > ctx.today)) return none; // the dates script is not asked for nothing
  const found = await events.checkIn(row.num);
  const control = !shared && found.answer === 'ok' && found.current.date === next ? lineOf(found, ctx, row.company) : [];
  const unknown = found.failed || ['tooBig', 'broken'].includes(found.answer);
  const planned = found.current ? found.ident.key : null;
  const notices = unknown ? [] : saved.filter((r) => r.key !== planned).map((r) => byHandNotice({
    text: html`Your calendar may still have a ${app('follow-up')} on <span class="private">${friendlyDate(r.saved.date, ctx.today)}</span>. Delete it there by hand.`,
    action: shared ? '' : `${calendarHref({ num: row.num })}/gone?what=checkin&on=${onOf(r.key)}`,
    csrf: ctx.csrf,
  }));
  return { line: control.length ? html`<p class="cal-line">${control}</p>` : '', notices };
}

function row(e, ctx, canChange, back) {
  const form = { csrf: ctx.csrf, back, today: ctx.today };
  return [
    html`<span class="who">${initialsBadge(e.company)}<span class="cell2"><strong>${appLink(e.num, e.company)}</strong><span class="role">${name(e.role)} <span class="num pre">#${e.num}</span></span></span></span>`,
    e.score === null ? html`<span class="muted">none</span>` : scoreBadge(`${e.score}/5`),
    statusSelect(e, canChange),
    html`<span class="tag ${URGENCY_TAG[e.urgency]}">${e.urgency}</span>`,
    nextText(e),
    html`<div class="row-actions">${followedUpForm(e, form)}${snoozeForm(e, form)}${e.nextOverride ? clearPinForm(e, form) : ''}${logDetailsForm(e, form)}</div>`,
  ];
}

// draw: another look draws the same rows and forms its own way (route/check-ins.mjs). Without it, this page.
export async function render(ctx, draw = null) {
  const params = ctx.query ?? new URLSearchParams();
  const lq = parseListQuery(params, { sorts: SORT_KEYS, defaultSort: 'next', defaultDir: 'asc' });
  const notes = [...lq.notes];
  const tabRaw = params.get('tab');
  let tab = 'all';
  if (tabRaw) { if (TABS.includes(tabRaw)) tab = tabRaw; else notes.push('That tab is not known, so All is shown.'); }
  const header = (sub, actions) => pageHeader({ title: app('Follow-ups'), sub, actions });
  const search = html`<form method="get" action="${PATH}" class="search" role="search"><label for="q" class="visually-hidden">Search</label>${icon('search')}<input type="search" id="q" name="q" value="${lq.q}" maxlength="100" placeholder="Search company or role">${tab === 'all' ? '' : html`<input type="hidden" name="tab" value="${tab}">`}</form>`;
  let next = '';
  const page = (sub, body) => careerPage(PATH, { title: app('Follow-ups'), next, header: header(sub, search), body: html`${notes.map(note)}${body}` });

  const read = ctx.scriptReads?.followupCadence;
  if (typeof read !== 'function') return page('', empty(app('Follow-up dates are not available right now.')));
  let r;
  try { r = await read(); } catch { r = null; }
  if (!r?.ok) return page('', empty(r?.message ? appStart(r.message, 'Follow-up dates') : app('Follow-up dates are not available right now.')));
  const tracker = readTracker(ctx.dataDir) ?? [];
  const c = parseCadence(r.data, tracker);
  if (!c.enabled) return page('', empty(app('Follow-ups are turned off in your profile.')));
  if (c.noData) return page('', empty(app('No follow-ups yet. After you apply for a job, the date to follow up shows here.')));
  if (c.error) return page('', empty(c.error));

  const seen = new Map();
  for (const t of tracker) seen.set(t.num, (seen.get(t.num) ?? 0) + 1);
  const changeable = (e) => seen.get(e.num) === 1;

  const view = viewCadence(c.entries, { tab, q: lq.q, sort: lq.sort, dir: lq.dir });
  if (!draw) next = nextStepCard(oldestOverdue(view) ?? bestUnapplied(tracker)); // from the rows this page shows
  const info = paginate(view, lq.page, lq.size);
  const link = { q: lq.q, tab: tab === 'all' ? '' : tab, sort: lq.sort === 'next' ? '' : lq.sort, dir: lq.dir === 'asc' ? '' : lq.dir, size: lq.size === 50 ? '' : lq.size };
  const tabItems = TABS.map((k) => [k, TAB_LABEL[k], c.counts[k], `${PATH}${buildQuery(link, { tab: k === 'all' ? null : k })}`]);
  const state = { sort: lq.sort, dir: lq.dir };
  const head = html`<tr><th>${sortHeader('Company', 'company', state, link, PATH)} <span class="sort-sep">and</span> ${sortHeader('role', 'role', state, link, PATH)}</th>${COLUMNS.slice(1).map(([k, label]) => html`<th>${sortHeader(label, k, state, link, PATH)}</th>`)}<th>Actions</th></tr>`;
  const back = PATH;
  const rowForms = info.items.filter(changeable).map((e) => html`<form id="st-${e.num}" method="post" action="/career/do/status" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${e.num}"><input type="hidden" name="back" value="${back}"></form>`);

  const sub = `${c.counts.all} active, ${c.counts.urgent} urgent, ${c.counts.overdue} overdue`;
  const hot = c.counts.overdue + c.counts.urgent > 0;
  const pressing = html`<div class="notice ${hot ? 'notice-danger' : 'notice-success'}" role="status"><div>${pressingSentence(c.entries)}</div></div>`;
  const calendar = await checkInControls(info.items, ctx);
  const dated = (cell, i, e) => (COLUMNS[i]?.[0] === 'next' && calendar.has(e.num) ? html`${cell}<p class="cal-line">${calendar.get(e.num)}</p>` : cell);
  const body = view.length === 0
    ? html`<div class="empty-state">${icon('check')}<p class="empty-title">${c.entries.length === 0 ? app('No follow-ups due') : 'Nothing matches'}</p><p class="empty-text">${c.entries.length === 0 ? 'Nothing needs a nudge today.' : 'Try another tab or a different search.'}</p><a class="btn btn-secondary btn-sm" href="/career/applications">Open the Pipeline</a></div>`
    : html`<div class="table-card"><div class="table-wrap"><table class="stack fu"><thead>${head}</thead><tbody>${info.items.map((e) => html`<tr id="checkin-${e.num}">${row(e, ctx, changeable(e), back).map((cell, i) => html`<td data-label="${[...COLUMNS.map(([, l]) => l), 'Actions'][i]}">${dated(cell, i, e)}</td>`)}</tr>`)}</tbody></table></div></div>${rowForms}`;
  if (draw) return draw({ c, view, info, link, tabItems, tab, state, rowForms, changeable, search, notes, lq });
  const skipped = c.skipped > 0 ? note(`${plural(c.skipped, 'entry was', 'entries were')} left out because its data was incomplete.`) : '';
  return page(sub, html`${pressing}${skipped}${tabs(tabItems, tab)}${body}${view.length > 25 ? pager(info, link, PATH) : ''}${await followUpSlots.extra(ctx, c)}`);
}
