// Check-ins (new look), route /career/follow-ups: the classic page's rows and forms, drawn as short rows. The status
// select sits in a closed fold, and what was logged, or needs a first date, folds away under the list.
import { app, html, mapHtml, name, details, icon, empty, tabs, sortHeader, pager } from '../../html.mjs';
import { careerPage } from '../../shell.mjs';
import { pageHeader, scoreBadge } from '../../components.mjs';
import { plural } from '../../text.mjs';
import { pressingSentence } from '../../data/cadence.mjs';
import { statusWord } from '../../look/words.mjs';
import { render as followUps, statusSelect, checkInControls } from '../career-follow-ups.mjs';
import { appLink } from '../career.mjs';
import { followedUpForm, snoozeForm, logDetailsForm, clearPinForm } from '../career-followup-forms.mjs';
import { loggedFollowupsSection, seedSection, quietCompaniesSection } from '../career-follow-ups-extra.mjs';
import { friendlyDate } from './job.mjs';
import { checkInWords } from './check-in-words.mjs';

const PATH = '/career/follow-ups';
const SORTS = [['Next date', 'next'], ['Company', 'company'], ['Role', 'role'], ['Match', 'score'], ['Status', 'status'], ['Urgency', 'urgency']];

function when(e, today) {
  if (!e.nextFollowupDate) return 'no date';
  const d = e.daysUntilNext;
  const rel = d === null ? '' : d < 0 ? `, ${plural(-d, 'day')} late` : d === 0 ? ', today' : `, in ${plural(d, 'day')}`;
  return `${friendlyDate(e.nextFollowupDate, today)}${rel}`;
}

function row(e, ctx, canChange, calendar) {
  const form = { csrf: ctx.csrf, back: PATH, today: ctx.today };
  return html`<li class="ci-row" id="checkin-${e.num}">${e.score === null ? '' : scoreBadge(`${e.score}/5`)}<div class="ci-what"><p><strong>${appLink(e.num, name(e.company))}</strong> <span class="muted">${name(e.role)} #${e.num}</span></p>
<p class="ci-when"><span class="tag ${e.urgency === 'overdue' || e.urgency === 'urgent' ? 'tag-danger' : 'tag-neutral'}">${app(e.urgency)}</span> ${when(e, ctx.today)} · ${statusWord(e.status) || 'no status'}</p>${calendar.has(e.num) ? html`<p class="cal-line">${calendar.get(e.num)}</p>` : ''}</div>
<div class="ci-acts">${checkInWords(followedUpForm(e, form))}${checkInWords(snoozeForm(e, form))}${e.nextOverride ? checkInWords(clearPinForm(e, form)) : ''}
${canChange ? details(app('Change status'), statusSelect(e, true)) : ''}${checkInWords(logDetailsForm(e, form))}</div></li>`;
}

async function draw(ctx, { c, view, info, link, tabItems, tab, state, rowForms, changeable, search, notes, lq }) {
  const now = c.counts.overdue + c.counts.urgent;
  const later = c.counts.all - now;
  const sub = `${now} to check in now, ${later} later`;
  const pressing = html`<div class="notice ${now ? 'notice-danger' : 'notice-success'}" role="status"><div>${now ? pressingSentence(c.entries) : app('Nothing needs a check-in today.')}</div></div>`;
  const calendar = await checkInControls(info.items, ctx);
  const list = view.length === 0
    ? html`<div class="empty-state">${icon('check')}<p class="empty-title">${c.entries.length === 0 ? app('No check-ins due') : 'Nothing matches'}</p><p class="empty-text">${c.entries.length === 0 ? 'Nothing needs a nudge today.' : 'Try another tab or a different search.'}</p><a class="btn btn-secondary btn-sm" href="/career/applications">Open My jobs</a></div>`
    : html`<p class="ci-sort"><span>Sort by</span>${SORTS.map(([label, key]) => sortHeader(app(label), key, state, link, PATH))}</p>
<ul class="ci-list">${info.items.map((e) => row(e, ctx, changeable(e), calendar))}</ul>${rowForms}`;
  // What was logged and the first date of a job stay one press away.
  const fold = (title, section) => (section ? details(app(title), mapHtml(section, (s) => s.replace(/<h2>[^<]*<\/h2>/, '').replace('>Seed follow-up</button>', '>Set date</button>'))) : '');
  const skipped = c.skipped > 0 ? html`<p class="note">${plural(c.skipped, 'entry', 'entries')} left out because the data was incomplete.</p>` : '';
  const body = html`<div class="ci">${notes.map((n) => html`<p class="note">${n}</p>`)}${pressing}${skipped}${tabs(tabItems, tab)}${list}
${view.length > 25 ? pager(info, link, PATH) : ''}
${fold('Past check-ins', loggedFollowupsSection(ctx))}${fold('Set the first check-in date', seedSection(ctx))}${await quietCompaniesSection(ctx)}</div>`;
  return careerPage(PATH, { title: app('Check-ins'), header: pageHeader({ title: app('Check-ins'), sub: lq.q ? `${sub}, searched for "${lq.q}"` : sub, actions: search }), body });
}

export const render = (ctx) => followUps(ctx, (parts) => draw(ctx, parts));
