// The Friends & family tab: GET /people (tiles, the Ask Claude box, upcoming birthdays, time to reach out, everyone with
// relation chips and search), GET /people/birthdays (birthdays by month) and the Home card. Plain links and forms, so it
// works without JavaScript. The person pages and forms are in person.mjs; the write path is people-wiring.mjs.
import { askedCard } from './asked-card.mjs';
import { html, badge, empty, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice, initialsBadge } from '../components.mjs';
import { pageNotice } from '../preview.mjs';
import { plural } from '../text.mjs';
import { weekdayName } from '../dates.mjs';
import { loadPeopleBook, enrich, keepLabel } from '../data/people-book.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CHIPS = [['', 'All'], ['family', 'Family'], ['friend', 'Friends'], ['work', 'Work']];
const short = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)}`;
const ASK_NOTES = { empty: 'Please say or type something first.', claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>` };
export const SAID = /^(?:Saved|Added|Deleted|Logged|Snoozed|Nothing was saved)[^<>]{0,300}$/;

export const peopleOf = (ctx) => { const b = loadPeopleBook(ctx.dataDir); return { ...b, people: b.rows.map((p) => enrich(p, ctx.today)) }; };

// "Birthday Sunday", "Birthday today", "Birthday in 8 days" (text and colour, never colour alone).
export function birthdayBadge(p) {
  const d = p.next?.days;
  if (d === undefined || d === null || d > 30) return '';
  if (d === 0) return badge('Birthday today', 'bad');
  if (d <= 6) return badge(`Birthday ${d === 1 ? 'tomorrow' : weekdayName(p.next.date)}`, 'warn');
  return badge(`Birthday in ${plural(d, 'day')}`, 'info');
}
export const overdueBadge = (p) => (p.overdue === null ? '' : badge(p.overdue === 0 ? 'Reach out today' : `Overdue ${p.overdue >= 14 ? plural(Math.floor(p.overdue / 7), 'week') : plural(p.overdue, 'day')}`, 'bad'));
export const lastText = (p) => (p.lastDay ? `Last talk ${short(p.lastDay)}` : 'No contact logged');

// The Ask Claude box of the tab. person: the id of the person page it sits on (Claude then knows who "he" is).
export function peopleAsk(ctx, { person = '', chips = [] } = {}) {
  const said = ctx.query?.get?.('ask');
  const ai = aiOfTask(ctx, 'people-ask');
  return html`<section class="card ask-box" id="ask" aria-labelledby="ask-h"><h2 id="ask-h">Ask ${ai.name}${betaBadge(ai)}</h2>
<p class="note">Say it or type it. ${ai.Name} does the work and shows you what it will save. Nothing is saved until you press Save.${goesTo(ai)}</p>
${said && Object.hasOwn(ASK_NOTES, said) ? notice(ASK_NOTES[said], 'info') : ''}
<form method="post" action="/people/ask" class="stack-form ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}${person ? html`<input type="hidden" name="person" value="${person}">` : ''}
<label for="people-ask" class="sr-only">Message to ${ai.name}</label><textarea id="people-ask" name="text" rows="2" maxlength="1000" placeholder="Say it or type it.${chips[0] ? ` For example: ${chips[0]}` : ''}"></textarea>
${speakControls('people-ask', { submit: askButton(undefined, ai), ai })}
${chips.length ? html`<div class="chip-row">${chips.map((c) => html`<button type="submit" name="text" value="${c}" class="chip">${c}</button>`)}</div>` : ''}</form></section>${askedCard(ctx, 'people', person)}`;
}

const card = (p, extra = '') => html`<li class="doc-item person-item">${initialsBadge(p.name)}<div class="doc-main"><a class="doc-title" href="/people/${p.id}">${p.name}</a>
<span class="doc-meta">${extra}</span></div><span class="doc-badges">${birthdayBadge(p)}${overdueBadge(p)}</span></li>`;

const relationOf = (p) => { const r = p.relation.toLowerCase(); return r.startsWith('fam') ? 'family' : r.startsWith('work') || r.startsWith('col') ? 'work' : 'friend'; };

export function render(ctx) {
  const head = pageHeader({ title: 'Friends & family', sub: 'Birthdays coming up and people to reach out to.' });
  const book = peopleOf(ctx);
  const top = html`${pageNotice(ctx.map, 'people') ?? ''}${head}`;
  if (book.tooBig) return { title: 'Friends & family', body: html`${top}${tooBigNote(book.tooBig)}` };
  const said = ctx.query?.get('said') ?? '';
  const saved = SAID.test(said) ? notice(said, 'success') : '';
  const chips = ['Sam’s birthday is 12 January, he likes climbing', 'I called Aunt Rosa today', 'Gift ideas for Sam under 30 EUR'];
  if (!book.people.length) {
    return { title: 'Friends & family', body: html`${top}${saved}<section class="card empty-state"><h2>No people yet.</h2><p class="empty">Add someone, or tell ${aiOfTask(ctx, 'people-ask').name} about a birthday in plain words.</p>
<a class="btn btn-primary" href="/people/new">+ Add a person</a></section>${peopleAsk(ctx, { chips: ['Mum’s birthday is 4 May'] })}` };
  }
  const soon = book.people.filter((p) => p.next && p.next.days <= 30).sort((a, b) => a.next.days - b.next.days);
  const reach = book.people.filter((p) => p.overdue !== null).sort((a, b) => b.overdue - a.overdue);
  const tile = (label, v, cls = '') => html`<div class="stat${cls}"><span class="stat-label">${label}</span><span class="stat-value">${v}</span></div>`;
  const tiles = html`<div class="stat-grid">${tile('Birthdays in 30 days', soon.length)}${tile('Time to reach out', reach.length, reach.length ? ' rem-hot' : '')}${tile('People', book.people.length)}</div>`;
  const buttons = html`<div class="row-actions doc-buttons"><a class="btn btn-primary" href="/people/new">+ Add a person</a><a class="btn btn-secondary" href="/people/birthdays">Birthdays by month</a></div>`;
  const c = csrfInput(ctx.csrf);
  const upcoming = soon.length ? html`<h2>Upcoming birthdays</h2><ul class="doc-list">${soon.map((p) => card(p, html`${short(p.next.date)} · ${p.relation || 'Friend'}${p.next.turns ? ` · turns ${p.next.turns}` : ''} · <a href="/people/${p.id}/gifts">Gift ideas</a>`))}</ul>` : '';
  const reachOut = reach.length ? html`<h2>Time to reach out</h2><ul class="doc-list">${reach.map((p) => html`<li class="doc-item person-item">${initialsBadge(p.name)}<div class="doc-main"><a class="doc-title" href="/people/${p.id}">${p.name}</a>
<span class="doc-meta">${lastText(p)} · keep in touch ${keepLabel(p.keep).toLowerCase()}</span></div><span class="doc-badges">${overdueBadge(p)}</span>
<div class="rem-actions"><a class="btn btn-sm btn-primary" href="/people/${p.id}/log">I talked to them</a><form method="post" action="/people/snooze/${p.id}">${c}<button type="submit" class="btn btn-sm btn-secondary">Snooze 1 week</button></form></div></li>`)}</ul>` : '';
  const rel = CHIPS.some(([k]) => k && k === ctx.query?.get('rel')) ? ctx.query.get('rel') : '';
  const q = (ctx.query?.get('q') ?? '').trim().slice(0, 100).toLowerCase();
  const shown = book.people.filter((p) => (!rel || relationOf(p) === rel) && (!q || `${p.name} ${p.notes}`.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  const href = (k) => { const s = new URLSearchParams(); if (k) s.set('rel', k); if (q) s.set('q', q); const t = s.toString(); return `/people${t ? `?${t}` : ''}#everyone`; };
  const chip = ([k, label]) => html`<a href="${href(k)}"${k === rel ? html` aria-current="page"` : ''}>${label} <span class="utab-count">${book.people.filter((p) => !k || relationOf(p) === k).length}</span></a>`;
  const everyone = html`<h2 id="everyone">Everyone</h2><div class="rem-filters"><nav class="utabs" aria-label="Filter by relation">${CHIPS.map(chip)}</nav>
<form method="get" action="/people" class="search" role="search"><label for="q" class="visually-hidden">Search people</label><input type="search" id="q" name="q" value="${q}" maxlength="100" placeholder="Search people">${rel ? html`<input type="hidden" name="rel" value="${rel}">` : ''}</form></div>
${shown.length ? html`<ul class="doc-list">${shown.map((p) => card(p, html`${p.relation || 'Friend'}${p.birthday ? ` · birthday ${p.next ? short(p.next.date) : `${p.birthday} (date not readable)`}` : ''} · ${lastText(p)}`))}</ul>` : html`<p class="empty">No one matches.</p>`}`;
  return { title: 'Friends & family', body: html`${top}${saved}${tiles}${buttons}${peopleAsk(ctx, { chips })}${upcoming}${reachOut}${everyone}` };
}

// GET /people/birthdays: everyone with a birthday, by month, starting with this month.
export function renderBirthdays(ctx) {
  const book = peopleOf(ctx);
  const withDay = book.people.filter((p) => p.next).sort((a, b) => a.next.days - b.next.days);
  const groups = [];
  for (const p of withDay) {
    const m = MONTHS[Number(p.next.date.slice(5, 7)) - 1];
    if (!groups.length || groups.at(-1)[0] !== m) groups.push([m, []]);
    groups.at(-1)[1].push(p);
  }
  return {
    title: 'Birthdays by month',
    body: html`${pageHeader({ title: 'Birthdays by month', back: ['/people', 'Friends & family'] })}
${groups.length ? groups.map(([m, list]) => html`<h2>${m}</h2><ul class="doc-list">${list.map((p) => card(p, html`${short(p.next.date)}${p.next.turns ? ` · turns ${p.next.turns}` : ''}`))}</ul>`) : empty('No birthdays saved yet.')}`,
  };
}

// The Friends & family card on Home: birthdays this week and one person to reach out to. Nothing when neither.
export function homeCard(ctx) {
  let book;
  try { book = peopleOf(ctx); } catch { return ''; }
  if (book.tooBig) return '';
  const week = book.people.filter((p) => p.next && p.next.days <= 7).sort((a, b) => a.next.days - b.next.days);
  const reach = book.people.filter((p) => p.overdue !== null).sort((a, b) => b.overdue - a.overdue)[0];
  if (!week.length && !reach) return '';
  return html`<section class="card doc-home" aria-label="Friends and family"><h2>Friends &amp; family</h2>
<ul class="doc-home-list">${week.slice(0, 3).map((p) => html`<li><a href="/people/${p.id}">${p.name}</a> ${p.next.turns ? `turns ${p.next.turns}` : 'has a birthday'} ${p.next.days === 0 ? 'today' : `on ${weekdayName(p.next.date)}`}. ${birthdayBadge(p)}</li>`)}
${reach ? html`<li>Reach out: <a href="/people/${reach.id}">${reach.name}</a>. ${overdueBadge(reach)}</li>` : ''}</ul>
<div class="row-actions">${week[0] ? html`<a class="btn btn-sm btn-secondary" href="/people/${week[0].id}/gifts">Gift ideas</a>` : ''}${reach ? html`<a class="btn btn-sm btn-secondary" href="/people/${reach.id}/log"><span>I talked to <span class="private">${reach.name.split(' ')[0]}</span></span></a>` : ''}<a class="btn btn-sm btn-quiet" href="/people">Open Friends &amp; family</a></div></section>`;
}
