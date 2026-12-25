// One person: GET /people/<id> (card, timeline, notes, gift ideas, Ask Claude), /people/<id>/edit, /delete, /log, /gifts,
// and the Add a person form /people/new (with the Ask box that fills it). Every action is a plain POST form.
import { html, sens, empty } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice, initialsBadge } from '../components.mjs';
import { longDate } from '../dates.mjs';
import { plural } from '../text.mjs';
import { RELATIONS, KEEPS, HOWS, findPerson, readTimeline, keepLabel, birthdayParts } from '../data/people-book.mjs';
import { peopleOf, peopleAsk, overdueBadge, birthdayBadge, SAID } from './people.mjs';
import { fillBox, fillState } from './speak.mjs';
import { loadBook } from '../data/reminders-book.mjs';
import { isOn } from '../modules.mjs';
import { moneyRow } from './expense-owed.mjs';
import { aiWords, aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const BACK = ['/people', 'Friends & family'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (d) => { try { return longDate(d); } catch { return d; } };
const notFound = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Person not found', back: BACK })}<p class="empty">This person is not in your list any more.</p>` });
const one = (ctx) => { const b = peopleOf(ctx); return b.people.find((p) => p.id === ctx.params.id) ?? null; };
export const personLink = (id) => `/people/${id}`;

// The reminders that came from this person (Link = /people/<id>), open ones.
export function birthdayReminders(dataDir, id) {
  const b = loadBook(dataDir);
  return b.found && !b.tooBig ? b.open.filter((r) => r.link === personLink(id)) : [];
}

// The add and edit form. v: values; error: the sentence above it; filled: names Claude filled (marked).
export function personForm(ctx, { action, v = {}, error = '', submit = 'Save', cancel = '/people', filled = new Set(), remind = true }) {
  const fc = (n) => (filled.has(n) ? html` class="is-filled"` : '');
  const fm = (n) => (filled.has(n) ? html` <span class="fill-mark">Filled by ${(filled.ai ?? aiWords('claude')).name}</span>` : '');
  const opt = (list, cur) => list.map(([val, label]) => html`<option value="${val}"${String(cur ?? '').toLowerCase() === String(val).toLowerCase() ? html` selected` : ''}>${label}</option>`);
  const rel = RELATIONS.map((r) => [r, r]);
  if (v.relation && !RELATIONS.some((r) => r.toLowerCase() === String(v.relation).toLowerCase())) rel.push([v.relation, v.relation]);
  return html`${error ? html`<div class="notice notice-danger" role="alert" id="person-err">${error}</div>` : ''}
<form method="post" action="${action}" class="card doc-form" id="person-form">${csrfInput(ctx.csrf)}
<label class="wide">Name${fm('name')} <input name="name" value="${v.name ?? ''}" maxlength="80" required autocomplete="off"${fc('name')}${error && /name/i.test(error) ? html` aria-invalid="true" aria-describedby="person-err"` : ''}></label>
<label>Relation${fm('relation')} <select name="relation"${fc('relation')}>${opt(rel, v.relation ?? 'Friend')}</select></label>
<fieldset class="bday-row"><legend>Birthday (day and month)${fm('day')}</legend>
<label>Day <input name="day" type="number" min="1" max="31" inputmode="numeric" value="${v.day ?? ''}"${fc('day')}${error && /birthday/i.test(error) ? html` aria-invalid="true" aria-describedby="person-err"` : ''}></label>
<label>Month <select name="month"${fc('month')}><option value="">Month</option>${opt(MONTHS.map((m, i) => [String(i + 1), m]), v.month)}</select></label>
<label>Year, if known <input name="year" type="number" min="1900" max="2100" inputmode="numeric" value="${v.year ?? ''}"${fc('year')}></label></fieldset>
<label>Keep in touch${fm('keep')} <select name="keep"${fc('keep')}>${opt(KEEPS.map(([a, b]) => [a, b]), v.keep ?? 'none')}</select></label>
<label>Phone (optional)${fm('phone')} <input name="phone" type="tel" value="${v.phone ?? ''}" maxlength="40" autocomplete="off"${fc('phone')}></label>
<label class="wide">Notes${fm('notes')} <textarea name="notes" rows="3" maxlength="1000"${fc('notes')}>${v.notes ?? ''}</textarea></label>
<label class="wide check"><input type="checkbox" name="remind" value="1"${remind ? html` checked` : ''}> Remind me 3 days before the birthday</label>
<div class="row-actions wide"><button type="submit" class="btn btn-primary">${submit}</button><a class="btn btn-quiet" href="${cancel}">Cancel</a></div></form>`;
}

// A person's values for the form.
export const formValues = (p) => { const b = birthdayParts(p.birthday); return { ...p, day: b?.day ?? '', month: b ? String(b.month) : '', year: b?.year ?? '' }; };

// GET /people/new (and again with the error after a refused POST).
export function renderNew(ctx, { v, error } = {}) {
  const st = v || error ? { v: {}, filled: new Set(), note: '' } : fillState(ctx, 'person-add');
  const fv = { ...st.v };
  const b = fv.birthday ? birthdayParts(fv.birthday) : null;
  if (b) Object.assign(fv, { day: String(b.day), month: String(b.month), year: b.year ? String(b.year) : '' });
  const filled = new Set([...st.filled].flatMap((n) => (n === 'birthday' ? ['day', 'month', ...(b?.year ? ['year'] : [])] : [n])));
  return {
    status: error ? 400 : 200,
    title: 'Add a person',
    body: html`${pageHeader({ title: 'Add a person', back: BACK })}
${fillBox(ctx, 'person-add', { placeholder: 'Add Mia Chen as a friend, birthday 5 March, she likes board games, remind me every month' })}${st.note}
${personForm(ctx, { action: '/people/new', v: v ?? fv, error, filled })}`,
  };
}

// GET /people/<id>
export function renderPerson(ctx) {
  const p = one(ctx);
  if (!p) return notFound();
  const said = ctx.query?.get('said') ?? '';
  const line = readTimeline(ctx.dataDir, p.id);
  const open = p.gifts.filter((g) => !g.given);
  const age = p.next?.turns ? `, turns ${p.next.turns}` : '';
  const facts = html`<dl class="doc-facts">
<dt>Relation</dt><dd>${p.relation || 'Friend'}</dd>
<dt>Birthday</dt><dd>${p.birthday ? html`${p.next ? `${/^29 Feb/.test(p.birthday) ? '29 Feb' : `${Number(p.next.date.slice(8))} ${MONTHS[Number(p.next.date.slice(5, 7)) - 1].slice(0, 3)}`}${age}` : p.birthday} ${birthdayBadge(p)}` : 'Not saved'}</dd>
<dt>Phone</dt><dd>${p.phone ? sens(p.phone) : 'None'}</dd>
<dt>Keep in touch</dt><dd>${keepLabel(p.keep)} ${overdueBadge(p)}</dd>
<dt>Last contact</dt><dd>${p.lastDay ? day(p.lastDay) : 'None logged'}</dd>${ctx.modules && isOn(ctx.modules, 'expenses') ? moneyRow(ctx, p.id) : ''}</dl>
<div class="rem-actions"><a class="btn btn-sm btn-secondary" href="/people/${p.id}/edit">Edit</a><a class="btn btn-sm btn-quiet" href="/people/${p.id}/delete">Delete</a></div>
<h3>Gift ideas</h3>${open.length ? html`<ul>${open.slice(0, 5).map((g) => html`<li>${g.text}</li>`)}</ul>` : html`<p class="note">None yet.</p>`}
<a class="btn btn-sm btn-secondary" href="/people/${p.id}/gifts">Manage gift ideas</a>`;
  const first = p.name.split(' ')[0];
  const main = html`<section class="card"><div class="row-head"><h2>Timeline</h2><a class="btn btn-sm btn-primary" href="/people/${p.id}/log">I talked to them</a></div>
${line.length ? html`<ul class="timeline">${line.map((x) => html`<li><p><strong>${x.how === 'note' ? '' : `${x.how[0].toUpperCase()}${x.how.slice(1)}${x.text ? ': ' : ''}`}${x.text}</strong></p><p class="note">${day(x.date)}</p></li>`)}</ul>` : empty('No contacts logged yet.')}</section>
<section class="card"><h2>Notes</h2>${p.notes ? html`<p>${p.notes}</p>` : html`<p class="note">No notes yet.</p>`}</section>
${peopleAsk(ctx, { person: p.id, chips: [`Gift ideas for ${first} under 30 EUR`, `${first} got a new job`] })}`;
  return {
    title: p.name,
    body: html`${pageHeader({ title: p.name, back: BACK })}${SAID.test(said) ? notice(said, 'success') : ''}
<div class="doc-two person-two"><div>${main}</div><aside class="card doc-side">${initialsBadge(p.name, 'lg')}${facts}</aside></div>`,
  };
}

export function renderEdit(ctx, { v, error } = {}) {
  const p = one(ctx);
  if (!p) return notFound();
  return {
    status: error ? 400 : 200, title: `Edit ${p.name}`,
    body: html`${pageHeader({ title: `Edit ${p.name}`, back: [`/people/${p.id}`, p.name] })}${personForm(ctx, { action: `/people/edit/${p.id}`, v: v ?? formValues(p), error, cancel: `/people/${p.id}`, remind: v ? v.remind : birthdayReminders(ctx.dataDir, p.id).length > 0 || !p.birthday })}`,
  };
}

export function renderDelete(ctx) {
  const p = one(ctx);
  if (!p) return notFound();
  return {
    title: `Delete ${p.name}?`,
    body: html`${pageHeader({ title: `Delete ${p.name}?`, back: [`/people/${p.id}`, p.name] })}<section class="card confirm">
<p>This removes ${p.name}, the timeline, gift ideas and the birthday reminder. You cannot undo it.</p>
<div class="confirm-buttons"><form method="post" action="/people/delete/${p.id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-danger">Delete</button></form><a class="btn btn-quiet" href="/people/${p.id}">Keep</a></div></section>`,
  };
}

export function renderLog(ctx, { v = {}, error = '' } = {}) {
  const p = one(ctx);
  if (!p) return notFound();
  const how = v.how ?? 'call';
  return {
    status: error ? 400 : 200, title: `I talked to ${p.name}`,
    body: html`${pageHeader({ title: `I talked to ${p.name.split(' ')[0]}`, back: [`/people/${p.id}`, p.name] })}${error ? html`<div class="notice notice-danger" role="alert">${error}</div>` : ''}
<form method="post" action="/people/log/${p.id}" class="card stack-form">${csrfInput(ctx.csrf)}
<label for="log-date">Date</label><input id="log-date" name="date" type="date" value="${v.date ?? ctx.today}" max="${ctx.today}" required>
<fieldset class="chip-row"><legend>How</legend>${HOWS.map((h) => html`<label class="chip"><input type="radio" name="how" value="${h}"${h === how ? html` checked` : ''}> ${h[0].toUpperCase()}${h.slice(1)}</label>`)}</fieldset>
<label for="log-text">What about (one line)</label><input id="log-text" name="text" type="text" maxlength="300" value="${v.text ?? ''}" placeholder="Planned a climbing day in spring">
<div class="row-actions"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/people/${p.id}">Cancel</a></div></form>`,
  };
}

export function renderGifts(ctx, { error = '' } = {}) {
  const p = one(ctx);
  if (!p) return notFound();
  const c = csrfInput(ctx.csrf);
  const btn = (op, i, label, cls) => html`<form method="post" action="/people/gift/${p.id}">${c}<input type="hidden" name="op" value="${op}"><input type="hidden" name="i" value="${i}"><button type="submit" class="btn btn-sm ${cls}" aria-label="${label}: ${p.gifts[i].text}">${label}</button></form>`;
  const when = p.next ? `Birthday ${Number(p.next.date.slice(8))} ${MONTHS[Number(p.next.date.slice(5, 7)) - 1].slice(0, 3)}, in ${plural(p.next.days, 'day')}.` : 'No birthday saved.';
  return {
    status: error ? 400 : 200, title: `Gift ideas for ${p.name}`,
    body: html`${pageHeader({ title: `Gift ideas for ${p.name.split(' ')[0]}`, sub: when, back: [`/people/${p.id}`, p.name] })}${error ? html`<div class="notice notice-danger" role="alert">${error}</div>` : ''}
${p.gifts.length ? html`<ul class="doc-list">${p.gifts.map((g, i) => html`<li class="doc-item"><div class="doc-main"><span class="doc-title">${g.text}</span>${g.given ? html`<span class="doc-meta">Given ${day(g.given)}</span>` : ''}</div>
<div class="rem-actions">${g.given ? html`<span class="badge badge-good">Given</span>` : html`${btn('given', i, 'Mark given', 'btn-secondary')}${btn('remove', i, 'Remove', 'btn-quiet')}`}</div></li>`)}</ul>` : empty('No gift ideas yet.')}
<form method="post" action="/people/gift/${p.id}" class="card stack-form">${c}<input type="hidden" name="op" value="add">
<label for="gift-new">New idea</label><input id="gift-new" name="text" type="text" maxlength="120" required placeholder="A book in the series she reads, about 15 EUR">
<div class="row-actions"><button type="submit" class="btn btn-primary">Add</button></div></form>
<form method="post" action="/people/ask" class="inline-form">${c}${aiField(aiOfTask(ctx, 'people-ask'))}<input type="hidden" name="person" value="${p.id}"><input type="hidden" name="text" value="Gift ideas for ${p.name} under 30 EUR"><button type="submit" class="btn btn-secondary">Ask ${aiOfTask(ctx, 'people-ask').name} for ideas${betaBadge(aiOfTask(ctx, 'people-ask'))}</button>${goesTo(aiOfTask(ctx, 'people-ask'))}</form>`,
  };
}
