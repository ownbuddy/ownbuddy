// Today (route /career): follow-ups due, applications awaiting a decision, upcoming interviews, then the counts.
import { appStart } from '../look/words.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { app, html, name, section, empty, tooBigNote } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, initialsBadge, scoreBadge, emptyState } from '../components.mjs';
import { briefing } from '../briefing.mjs';
import { nextStepCard, oldestOverdue, bestUnapplied } from '../next-step.mjs';
import { attempt } from '../files.mjs';
import { plural } from '../text.mjs';
import { moduleNotice } from '../project-map.mjs';
import { csrfInput } from '../http.mjs';
import { readTracker, numberWarnings } from '../data/tracker.mjs';
import { findReport } from '../data/reports.mjs';
import { parseReport } from '../data/report-sections.mjs';
import { readCheckIns } from '../data/cadence.mjs';
import { upcomingInterviews, INTERVIEW_WINDOW_DAYS } from '../data/interviews.mjs';
import { readFollowUps } from '../data/follow-ups.mjs';
import { followedUpForm, snoozeForm } from './career-followup-forms.mjs';
import { statsSections } from './career-stats.mjs';
import { quickEvaluateForm, oneClickForm } from './career-ai-forms.mjs';
import { waitingMatches } from './waiting-matches.mjs';
import { setupBanner, warmSetupBanner } from './career-settings.mjs';
import { sayCard } from './say-box.mjs';
import { freshMatchesSection } from './career-fresh-matches.mjs';

const SHOWN = 10;
const MIN_SCORE = 4;
const SEE_ALL_DUE = '/career/follow-ups?tab=overdue';
const SEE_ALL_DECIDE = '/career/applications?status=Evaluated&sort=score&dir=desc';

// A link to an application page, or plain text when there is no number.
export const appLink = (num, text) => (num === null || num === undefined ? text : html`<a href="/career/applications/${num}">${text}</a>`);

// One note line per warning text.
export const warningNotes = (lines) => lines.map((l) => html`<p class="note">${l}</p>`);

// Slots for later tasks. Each takes the page context and returns safe HTML ('' for now).
export const todaySlots = {
  setupBanner,
  oneClick: (ctx) => {
    let job = null;
    try { job = ctx.oneClick?.active?.() ?? null; } catch { job = null; }
    let lists = [];
    try { lists = ctx.paste?.run?.list?.() ?? []; } catch { lists = []; }
    return oneClickForm({ csrf: ctx.csrf, back: '/career', job, lists });
  },
  quickEvaluate: (ctx) => quickEvaluateForm({ csrf: ctx.csrf, back: '/career', id: 'today-eval' }),
  freshMatches: (ctx) => freshMatchesSection(ctx),
};

// The check-ins due now, from the follow-up dates script. Never throws: a failure is one note line.
export async function readDue(ctx, rows) {
  const c = await readCheckIns(ctx.scriptReads?.followupCadence, rows);
  if (c.failed !== null) return { note: c.failed ? appStart(c.failed, 'Follow-up dates') : app('Follow-up dates are not available right now.'), due: [] };
  if (c.noData) return { note: null, due: [] }; // no applications yet: nothing is due, and nothing is wrong
  if (c.error) return { note: c.error, due: [] };
  if (!c.enabled) return { note: app('Follow-ups are turned off in your profile.'), due: [] };
  return { note: null, due: c.due, all: c.entries };
}
// "See all": the Overdue tab, unless some of the counted ones are urgent and not on it.
export const seeAllDue = (due) => (due.some((e) => e.urgency === 'urgent') ? '/career/follow-ups' : SEE_ALL_DUE);

function dueRow(e, ctx) {
  const when = e.daysSinceApplication === 0 ? 'applied today' : `applied ${plural(e.daysSinceApplication, 'day')} ago`;
  const form = { csrf: ctx.csrf, back: '/career', today: ctx.today };
  return html`<li class="list-row spine-coral">${initialsBadge(e.company)}<div class="row-main"><p class="row-title">${appLink(e.num, name(e.company))} <span class="muted">${name(e.role)}</span></p><p class="row-meta">#${e.num} · ${when}</p></div><div class="row-actions">${followedUpForm(e, form)}${snoozeForm(e, form)}</div></li>`;
}

function dueBlock(ctx, d) {
  return section(`Follow-ups due (first ${SHOWN})`, () => {
    if (d.note) return html`<p class="note private">${d.note}</p>`;
    if (d.due.length === 0) return emptyState({ title: 'No follow-ups due', text: 'Nothing needs a nudge today.' });
    const more = d.due.length > SHOWN ? html`<p class="see-all"><a href="${seeAllDue(d.due)}">See all ${d.due.length}</a></p>` : html`<p class="see-all"><a href="${seeAllDue(d.due)}">Open Follow-ups</a></p>`;
    return html`<ul class="list-card">${d.due.slice(0, SHOWN).map((e) => dueRow(e, ctx))}</ul>${more}`;
  }, 'due');
}

// Every Evaluated row, best score first (no score last), then newest. As in the old dashboard, the score is not a filter.
const baseStatus = (st) => String(st ?? '').replace(/\s+\d{4}-\d{2}-\d{2}\s*$/, '').trim().toLowerCase();
export function awaiting(list) {
  const rank = (r) => (r.score === null || r.score === undefined ? -1 : r.score);
  return list.filter((r) => !r.dup && r.num !== null && baseStatus(r.status) === 'evaluated')
    .sort((a, b) => rank(b) - rank(a) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || b.num - a.num);
}

// The old dashboard's groups. A flagged posting above the line is not a recommendation.
export const GROUPS = ['Recommended', 'Check the posting first', 'Below the apply line', 'Not scored yet'];
const flagged = (legit) => /caut|precau|suspic|sospech|scam|fake/i.test(String(legit ?? ''));
export function groupOf(score, legit) {
  if (score === null || score === undefined) return 'Not scored yet';
  if (score < MIN_SCORE) return 'Below the apply line';
  return flagged(legit) ? 'Check the posting first' : 'Recommended';
}

function statusForm(r, status, label, kind, ctx) {
  return html`<form method="post" action="/career/do/status" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${r.num}"><input type="hidden" name="status" value="${status}"><input type="hidden" name="back" value="/career"><button type="submit" class="btn btn-${kind} btn-sm" aria-label="${label} ${r.company}">${label}</button></form>`;
}

function decisionRow({ r, parsed }, ctx) {
  const meta = plainFiles([parsed?.legitimacy, parsed?.verdictLine].filter(Boolean).join(' · '));
  return html`<li class="list-row">${initialsBadge(r.company)}<div class="row-main"><p class="row-title">${appLink(r.num, name(r.company))} <span class="muted">${name(r.role)}</span> ${r.score === null ? '' : scoreBadge(r.score)}</p>${meta ? html`<p class="row-meta">${meta}</p>` : ''}</div><div class="row-actions">${statusForm(r, 'Applied', 'Applied', 'primary', ctx)}${statusForm(r, 'Discarded', 'Skip', 'quiet', ctx)}</div></li>`;
}

function decideBlock(ctx, items) {
  return section('Awaiting your decision', () => {
    if (items.length === 0) return emptyState({ title: 'Nothing waiting', text: 'No application is Evaluated and waiting for you.' });
    const shown = items.slice(0, SHOWN).map((r) => {
      const rep = findReport(ctx.dataDir, r);
      const parsed = rep.state === 'ok' ? parseReport(rep.text) : null;
      return { r, parsed, group: groupOf(r.score, parsed?.legitimacy) };
    });
    const next = shown.find((x) => x.group === 'Recommended');
    const apply = next ? html`<p><a class="btn btn-primary" href="/career/applications/${next.r.num}/apply">Apply next: <span class="private">${next.r.company}</span>, ${next.r.score.toFixed(1)}</a></p>` : '';
    const groups = GROUPS.map((g) => [g, shown.filter((x) => x.group === g)]).filter(([, rows]) => rows.length > 0);
    return html`${apply}${groups.map(([g, rows]) => html`<h3 class="group-title">${g}</h3><ul class="list-card">${rows.map((x) => decisionRow(x, ctx))}</ul>`)}<p class="see-all"><a href="${SEE_ALL_DECIDE}">See all ${items.length}</a></p>`;
  }, 'decide');
}

export async function render(ctx) {
  await warmSetupBanner(ctx);
  const notice = moduleNotice(ctx.map, 'career');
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

  const interviewSection = section('Upcoming interviews', () => ivRead.error ? tooBigNote(ivRead.error.file) : html`<p class="note">Next ${INTERVIEW_WINDOW_DAYS} days.</p>${
    interviews.length === 0 ? empty(`No interviews booked in the next ${INTERVIEW_WINDOW_DAYS} days.`)
      : html`<ul class="list-card">${interviews.map((i) => html`<li class="list-row"><span class="date-chip">${i.date}</span><div class="row-main"><p class="row-title">${appLink(i.num, i.company)} <span class="muted">${i.role}</span></p><p class="row-meta">${i.time || 'Time not set'}${i.round ? html` · ${i.round}` : ''}</p></div></li>`)}</ul>`}`, 'interviews');

  const dueCount = cad.note ? null : cad.due.length;
  const waiting = awaiting(list).length;
  const tile = (href, n, label, spine) => html`<a class="tile${spine ? ` spine-${spine}` : ''}" href="${href}"><span class="num big">${n}</span><span class="tl">${label}</span></a>`;
  const tiles = html`<div class="tiles">${tile('#due', dueCount === null ? '-' : dueCount, dueCount === null ? 'Follow-ups unavailable' : dueCount === 1 ? 'Follow-up due' : 'Follow-ups due', dueCount ? 'coral' : '')}${tile('#decide', waiting, 'Awaiting your decision', waiting ? 'amber' : '')}${tile('#interviews', ivRead.error ? '-' : interviews.length, interviews.length === 1 ? `Interview in the next ${INTERVIEW_WINDOW_DAYS} days` : `Interviews in the next ${INTERVIEW_WINDOW_DAYS} days`, '')}</div>`;
  const line = briefing({ today: ctx.today, followUps: dueCount, interviews, decisions: waiting });

  const stats = statsSections({ ctx, rows, list, fu, fuError: fuRead.error, interviews, ivError: ivRead.error, dueCount });
  return careerPage('/career', {
    title: 'Job hunt',
    next: nextStepCard(oldestOverdue(cad.due) ?? bestUnapplied(list)),
    header: html`${pageHeader({ title: 'Today' })}<p class="briefing">${line}</p>`,
    body: html`${notice ?? ''}${warningNotes(warnings)}${todaySlots.setupBanner(ctx)}${waitingMatches(ctx, 'score')}${list.length ? tiles : ''}${list.length ? sayCard(ctx) : ''}${list.length ? '' : todaySlots.quickEvaluate(ctx)}${todaySlots.oneClick(ctx)}${list.length ? todaySlots.quickEvaluate(ctx) : ''}${list.length || cad.note ? dueBlock(ctx, cad) : ''}${todaySlots.freshMatches(ctx)}${list.length ? decideBlock(ctx, awaiting(list)) : ''}${list.length || interviews.length || ivRead.error ? interviewSection : ''}<section class="card more-tools"><h2>More ways Claude can help</h2><ul class="blist">
<li><a href="/career/skills">Tell Claude about your skills</a>: answer the skills jobs ask for, add a project from a link, or check if a course is worth it.</li>
<li><a href="/career/pitch">Cold pitch</a>: pitch yourself to a company for a role it has not posted.</li></ul></section>${list.length ? stats : ''}`,
  });
}
