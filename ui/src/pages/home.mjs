import { join } from 'node:path';
import { html, section, table, badge, empty, icon } from '../html.mjs';
import { navFor } from '../shell.mjs';
import { isPreview } from '../preview.mjs';
import { briefing } from '../briefing.mjs';
import { todayCard } from './today-card.mjs';
import { homeCard as lettersCard } from './letters.mjs';
import { homeCard as peopleCard } from './people.mjs';
import { homeCard as studyCard } from './study.mjs';
import { homeCard as expensesCard } from './expenses.mjs';
import { attempt } from '../files.mjs';
import { readTracker } from '../data/tracker.mjs';
import { upcomingInterviews } from '../data/interviews.mjs';
import { readData, FileTooBigError } from '../files.mjs';
import { section as mdSection, sectionGroup, clean, bullets, bulletText, numberedText } from '../md.mjs';
import { isOn, tabShown, ALL_ON, MODULE_KEYS } from '../modules.mjs';
import { createDecisions, needsYou, tabOf } from '../tasks/tasks.mjs';
import { homeUpdateLine, homeLookLine } from './settings-updates.mjs';
import { withMacAppLine } from './settings-mac-app.mjs';
import { homeBackupLine } from './settings-backups.mjs';
import { phoneLine } from './settings-phone.mjs';
import { TABS } from '../data/reminders-book.mjs';
import { readReminders, groupReminders, daysLeft } from '../data/reminders.mjs';

const TAB_NAMES = Object.fromEntries(TABS);

function group(title, rows, today, emptyText, withDays = true) {
  return html`<h3>${title}</h3><div class="long-text">${table(
    ['Due', 'What', 'Tab', 'Note'],
    rows.map((r) => [withDays && r.date ? `${r.date} (${when(daysLeft(r.date, today))})` : (r.Due || 'No date'), r.What, TAB_NAMES[r.Module] ?? 'Mine', r.Note]),
    emptyText,
  )}</div>`;
}

function when(n) {
  if (n === 0) return 'today';
  if (n === 1) return 'in 1 day';
  if (n > 0) return `in ${n} days`;
  return `${-n} ${n === -1 ? 'day' : 'days'} ago`;
}

export function inboxItems(text) {
  const g = sectionGroup(text, 'open');
  if (!g) return [];
  const items = [];
  for (const line of g.body.split('\n')) {
    if (/^\s/.test(line)) continue; // nested items do not count
    const t = /^[-*]\s/.test(line) ? bulletText(line) : /^\d+\./.test(line) ? numberedText(line) : null;
    if (t !== null) items.push(clean(t));
  }
  for (const c of g.children) items.push(clean(c.title));
  return items.filter((t) => t && !/^\(none\)$/i.test(t));
}


export function render(ctx) {
  const today = ctx.today;
  const mods = ctx.modules ?? ALL_ON;
  const on = (k) => isOn(mods, k);
  const { open, found, tooBig } = readReminders(ctx.dataDir);
  const shownRows = open.filter((r) => tabShown(mods, r.Module)); // a reminder of a tab that is off leaves Home
  const g = groupReminders(shownRows, today);
  // What would be forgotten without a word: due or waiting things of a tab that is off.
  const lost = attempt(() => {
    const due = on('reminders') ? groupReminders(open.filter((r) => !tabShown(mods, r.Module)), today) : null;
    const decided = createDecisions(join(ctx.dataDir, 'ui-state')).all();
    const waiting = (ctx.runs?.list?.() ?? []).filter((r) => needsYou(r, decided) && !tabShown(mods, tabOf(r))).length;
    return waiting + (due ? due.overdue.length + due.today.length + due.soon.length : 0);
  }).value ?? 0;
  const elsewhere = lost ? html`<p class="note">${lost} more in a tab that is off.</p>` : '';

  const reminders = !on('reminders') ? '' : section('Reminders', () => {
    if (tooBig) throw new FileTooBigError(tooBig); // section() shows the shared too-big note
    if (!found) return empty('No reminders file yet. Reminders you add will appear here.');
    if (shownRows.length === 0) return empty('No open reminders.');
    return html`${group('Overdue', g.overdue, today, 'Nothing overdue.')}
${group('Due today', g.today, today, 'Nothing due today.')}
${group('Due in the next 7 days', g.soon, today, 'Nothing due in the next 7 days.')}
${group('No date', g.undated, today, 'No undated reminders.', false)}
${g.later.length ? html`<p class="note">${g.later.length} more reminder${g.later.length === 1 ? ' is' : 's are'} due later than 7 days. See the Reminders page.</p>` : ''}`;
  });

  const inbox = section('Open founder inbox items', () => {
    const text = readData(join(ctx.projectDir, 'founder-inbox.md'));
    if (text === null) return empty('No founder-inbox.md yet.');
    const items = inboxItems(text);
    return items.length ? html`<ul>${items.map((t) => html`<li>${t}</li>`)}</ul>` : empty('Nothing waiting for the founder.');
  });

  const status = section('Milestone', () => {
    const text = readData(join(ctx.projectDir, 'status.md'));
    if (text === null) return empty('No status.md yet.');
    const ms = mdSection(text, 'Current milestone');
    const wait = mdSection(text, 'Waiting on founder');
    const msText = ms ? clean(ms.body.split('\n').find((l) => l.trim()) ?? '') : '';
    const waitText = wait ? (bullets(wait.body).map(clean).join('; ') || clean(wait.body.replace(/\s+/g, ' '))) : '';
    return html`<p><strong>Current milestone:</strong> ${msText || 'Not set.'}</p>
<p><strong>Waiting on founder:</strong> ${waitText || 'Nothing.'}</p>`;
  });

  const modules = section('Modules', () => {
    const mods = ctx.map?.modules ?? [];
    if (mods.length === 0) return empty('No module table found in PROJECT-MAP.md.');
    return html`<div class="chip-row">${mods.map((m) => html`<span class="chip-item">${m.name} ${m.built ? badge('Built', 'good') : badge('In progress, ready soon', 'warn')}</span>`)}</div>`;
  });

  // The briefing counts only what this page already reads: reminders, plus the interviews in the tracker.
  const iv = !on('career') ? [] : attempt(() => upcomingInterviews(ctx.dataDir, readTracker(ctx.dataDir) ?? [], today)).value ?? [];
  const line = briefing({ today, overdue: on('reminders') && found && !tooBig ? g.overdue.length : null, dueToday: on('reminders') ? g.today.length : 0, interviews: iv });
  const week = g.overdue.length + g.today.length + g.soon.length;
  const hints = { '/career': 'Job search', '/learn': 'Study and questions', '/letters': 'Letters and papers',
    '/reminders': found ? `${week} due this week or overdue` : 'Dates and deadlines', '/expenses': 'Spending by month',
    '/notes': 'Topics, calls and handovers', '/people': 'Birthdays and contacts', '/project': 'Plan and status' };
  const tiles = html`<div class="modgrid">${navFor(ctx.hasProject !== false, mods).filter(([href]) => href !== '/').map(([href, label, ic]) =>
    html`<a class="tile modtile m-${ic}" href="${href}">${icon(ic)}<span class="tl"><strong>${label}</strong>${isPreview(ic) ? html` ${badge('Preview', 'warn')}` : ''}<span>${hints[href]}</span></span></a>`)}</div>`;
  // Quick capture: links only, to the places where each thing is added. Nothing is written from here.
  const buttons = [
    on('reminders') ? html`<a class="btn btn-secondary" href="/reminders">${icon('reminders')} Add a reminder</a>` : '',
    on('expenses') ? html`<a class="btn btn-secondary" href="/expenses">${icon('expenses')} Add an expense</a>` : '',
    on('career') ? html`<a class="btn btn-primary" href="/career${ctx.look === 'route' ? '?match=1' : ''}#today-eval-url">${icon('scan')} Evaluate a job link</a>` : '',
  ].filter(Boolean);
  const capture = buttons.length ? html`<nav class="capture" aria-label="Quick capture"><span class="capture-label">Quick add</span>
${buttons}</nav>` : '';
  const more = MODULE_KEYS.some((k) => !on(k)) ? html`<p class="note">Want more? Turn on other parts in <a href="/settings">Settings</a>.</p>` : '';

  // The launcher asks with ?probe=1: that is not a visit, so the notes that show once are left for the person.
  const notes = ctx.query?.has?.('probe') ? '' : withMacAppLine(ctx, html`${homeLookLine(ctx)}${homeUpdateLine(ctx)}${homeBackupLine(ctx)}`);
  const under = html`${phoneLine(ctx)}${notes}`; // a connected phone comes first
  return {
    title: 'Home',
    under: under.__html ?? '',
    body: html`<header class="home-head"><h1>Home</h1></header>${under}${todayCard(ctx, { modules: mods, live: line })}${on('letters') ? lettersCard(ctx) : ''}${on('people') ? peopleCard(ctx) : ''}${on('learn') ? studyCard(ctx) : ''}${on('expenses') ? expensesCard(ctx) : ''}${capture}${tiles}${more}${elsewhere}${reminders}${ctx.hasProject === false ? '' : html`<div class="two">${inbox}${status}</div>${modules}`}`,
  };
}
