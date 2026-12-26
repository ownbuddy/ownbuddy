// The Today card at the top of Home. It shows the card the morning task saved (today/YYYY-MM-DD.json) in one of
// these states: written, all clear, writing now, not written yet, yesterday's card, failed. Plain forms, no JavaScript.
import { appLine } from '../look/words.mjs';
import { titleOf } from '../data/asks.mjs';
import { app, html, icon } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { longDate, localToday } from '../dates.mjs';
import { dueForCard } from '../data/cadence.mjs';
import { isOn, tabShown } from '../modules.mjs';
import { oneLine } from '../text.mjs';
import { ID } from '../data/reminders-book.mjs';
import { join } from 'node:path';
import { readCard, readMorning, hhmm, gather, buildCard } from '../today/today.mjs';
import { createDecisions, needsYou, tabOf } from '../tasks/tasks.mjs';
import { startedToday } from '../today/schedule.mjs';
import { onlyClaude } from '../ai-words.mjs';

const SHOW = 3;
const GROUPS = {
  overdue: { title: 'Overdue', tone: 'tag-danger', href: '/reminders', tab: 'Reminders' },
  today: { title: 'Today', tone: 'tag-warning', href: '/reminders', tab: 'Reminders' },
  followups: { title: app('Follow-ups due'), tone: 'tag-info', href: '/career/follow-ups', tab: 'Job hunt' },
  needs: { title: 'Claude needs you', tone: 'tag-success', href: '/tasks', tab: 'Tasks' },
};
const MODULE = { reminders: ['Reminders', 'reminders'], career: ['Job hunt', 'career'], tasks: ['Tasks', null] };
const REMINDER_ID = new RegExp(`^${ID}$`);

const words = (ctx, line) => (ctx.look === 'route' ? appLine(line) : line);

const refresh = (csrf, label, primary = false) => html`<form method="post" action="/tasks/today" class="today-act">${csrfInput(csrf)}<button type="submit" class="btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}">${label}</button></form>`;

function head(ctx, meta, button) {
  return html`<div class="today-top"><div><h2 class="today-title">Today, ${longDate(ctx.today)}</h2><p class="today-meta">${meta}</p></div>${button}</div>`;
}

function row(ctx, r, on) {
  const [label] = MODULE[r.module] ?? MODULE.tasks;
  const done = r.module === 'reminders' && on('reminders') && REMINDER_ID.test(String(r.id ?? ''))
    ? html`<form method="post" action="/reminders/done/${r.id}" class="today-done">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="/"><button type="submit" class="btn btn-sm btn-quiet" aria-label="Done: ${r.what}">Done</button></form>` : '';
  return html`<li><span class="today-what">${oneLine(r.what)} <small>${r.when}</small></span><span class="today-side"><span class="tag tag-neutral">${label}</span>${done}</span></li>`;
}

// The groups the card saved, without the rows of a part that is switched off now. A group left empty is not shown.
function groups(ctx, card, on) {
  return card.groups.map((g) => {
    const def = g.key === 'needs' && !whose(ctx) ? { ...GROUPS.needs, title: 'Waiting for you' } : GROUPS[g.key];
    if (!def) return '';
    const keep = (r) => { const m = (MODULE[r.module] ?? MODULE.tasks)[1]; return (!m || on(m)) && (!r.tab || on(r.tab)); };
    const rows = g.rows.filter(keep);
    const count = rows.length === g.rows.length ? Math.max(Number(g.count) || 0, rows.length) : rows.length;
    if (!rows.length) return '';
    // The new look's words. Changed here, not by the page walk: a heading on a private page is left alone there.
    const route = ctx.look === 'route' && g.key === 'followups';
    const title = route ? app('Check-ins due') : def.title;
    const shownRows = route ? rows.map((r) => ({ ...r, what: String(r.what).replace(/^Follow up, /, 'Check in, ') })) : rows;
    const more = count - Math.min(SHOW, rows.length);
    return html`<section class="today-grp" aria-label="${title}"><h3><span class="tag ${def.tone}">${count}</span> ${title}</h3>
<ul class="today-rows">${shownRows.slice(0, SHOW).map((r) => row(ctx, r, on))}</ul>${more > 0 ? html`<p class="today-more"><a href="${def.href}">and ${more} more in ${def.tab}</a></p>` : ''}</section>`;
  });
}

// 'Claude ' while every task that waits for a yes, and every choice, is Claude's. With another AI the card names none.
const whose = (ctx) => { const done = createDecisions(join(ctx.dataDir, 'ui-state')).all(); return onlyClaude(ctx, (ctx.runs?.list?.() ?? []).filter((r) => needsYou(r, done))) ? 'Claude ' : ''; };

function body(ctx, card, live, on) {
  const changed = (card.off?.reminders === false && !on('reminders')) || (card.off?.career === false && !on('career'));
  const gone = card.groups.some((g) => g.rows.some((r) => r.tab && !on(r.tab))); // a tab turned off since the card was written
  const line = changed || gone ? live : card.summary; // a part switched off since the card was written: the live line keeps it out
  const first = card.first && !gone ? html`<p class="today-first">First step: <strong>${oneLine(card.first.what)}</strong>, ${card.first.detail}.</p>` : '';
  const next = card.next && !gone ? html`<p class="note">Next up: <span class="private">${oneLine(card.next)}</span>.</p>` : '';
  return html`<p class="briefing">${words(ctx, line)}</p>${first}${next}${groups(ctx, card, on)}`;
}

// The saved card is from the morning. What was added or done since then must show too, so today's card is counted again
// from the same files. When that fails, the saved one is shown.
function cardNow(ctx, modules, saved) {
  if ((saved.off?.reminders === false && !isOn(modules, 'reminders')) || (saved.off?.career === false && !isOn(modules, 'career'))) return saved;
  try {
    const decided = createDecisions(join(ctx.dataDir, 'ui-state')).all();
    const needs = (ctx.runs?.list?.() ?? []).filter((r) => needsYou(r, decided)).map((r) => ({ label: words(ctx, titleOf(r).slice(0, 120)), at: r.endedAt ?? null, tab: tabOf(r), ai: r.ai }));
    const due = ctx.checkIns ? dueForCard(ctx.checkIns) : null;
    // the dates could not be read now: a card that has check-ins is kept as it is, so their number does not vanish
    if (!due && isOn(modules, 'career') && saved.groups.some((g) => g.key === 'followups')) return saved;
    return buildCard(gather(ctx.dataDir, ctx.today, modules, needs, due));
  } catch { return saved; }
}

// todayCard(ctx, { modules, live }): live is the briefing line counted now, shown when no card fits.
export function todayCard(ctx, { modules, live }) {
  const on = (k) => isOn(modules, k);
  const read = readCard(ctx.dataDir, ctx.today);
  let morning;
  try { morning = readMorning(ctx.dataDir); } catch { morning = { on: true, hour: 7 }; }
  let runs = [];
  try { runs = startedToday(ctx.runs?.list?.() ?? [], ctx.today ?? localToday()); } catch { runs = []; }
  const last = runs[0] ?? null; // list() is newest first
  const writing = last && (last.status === 'queued' || last.status === 'running');
  const at = `${morning.hour}:00`;
  let top;
  let main;
  let tone = '';
  if (writing) {
    top = head(ctx, "Writing today's card", html`<a class="btn btn-sm btn-secondary" href="/tasks">Open in Tasks</a>`);
    main = html`<ol class="today-steps"><li>Read reminders</li><li>Read interviews and follow-ups</li><li>Check ${whose(ctx)}tasks that need you</li></ol>${read ? body(ctx, read.card, live, on) : ''}`;
  } else if (read?.fresh) {
    top = head(ctx, `Written at ${hhmm(read.card.writtenAt)} from your files`, refresh(ctx.csrf, 'Refresh now'));
    main = body(ctx, cardNow(ctx, modules, read.card), live, on);
  } else if (last && last.status !== 'done') {
    tone = 'today-bad';
    top = head(ctx, "Could not write today's card", refresh(ctx.csrf, 'Try again', true));
    main = html`<p class="briefing">${words(ctx, live)}</p><p>${last.error || 'The morning task stopped.'}</p><p class="note">Everything else still works. <a href="/tasks">Open Tasks</a> to see the details.</p>`;
  } else if (read) {
    tone = 'today-warn';
    top = head(ctx, `From ${longDate(read.card.date)}, ${hhmm(read.card.writtenAt)}`, refresh(ctx.csrf, "Write today's card", true));
    main = html`${body(ctx, read.card, live, on)}<p class="note">${morning.on ? `Today's card was not written at ${at}. It is written the next time Ownbuddy starts after ${at}.` : 'The morning card is switched off in Settings.'}</p>`;
  } else {
    top = head(ctx, 'Not written yet today', refresh(ctx.csrf, 'Write it now', true));
    main = html`<p class="briefing">${words(ctx, live)}</p><p class="note">${morning.on ? `Your Today card is written every morning at ${at}. You can change the time or switch it off in ` : 'The morning card is switched off. Switch it on in '}<a href="/settings#morning">Settings</a>.</p>`;
  }
  return html`<section class="card today-card ${tone}" id="today" aria-label="Today">${top}${main}
<p class="today-links">${on('reminders') ? html`<a href="/reminders">${icon('reminders')} Open reminders</a>` : ''}${on('career') ? html`<a href="/career">${icon('career')} Open Job hunt</a>` : ''}</p></section>`;
}
