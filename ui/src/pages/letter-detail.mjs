// One letter: GET /letters/<id> (facts, what it says, what to do, linked reminder, history, actions and the
// ask-about-this-letter box), /letters/<id>/edit, /letters/<id>/delete and the Add by hand form /letters/new.
// The original is shown by name only; the web server never serves it.
import { askedCard } from './asked-card.mjs';
import { html, sens, section, empty } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { longDate } from '../dates.mjs';
import { readLetters } from '../data/letters.mjs';
import { loadRegister } from '../data/letters-book.mjs';
import { readSummary } from '../data/letters-files.mjs';
import { loadBook } from '../data/reminders-book.mjs';
import { statusBadge, deadlineBadge, saidNote } from './letters.mjs';
import { speakControls, askButton, fillBox, fillState } from './speak.mjs';
import { aiWords, aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';
import { sayHere } from '../phone/words.mjs';

const BACK = ['/letters', 'Documents'];
export const letterLink = (id) => `/letters/${id}`;
const notFound = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Letter not found', back: BACK })}<p class="empty">This letter is not there any more.</p>` });
const findOne = (ctx) => readLetters(ctx.dataDir, ctx.today).find((l) => l.id === ctx.params.id) ?? null;
const hasRef = (ref) => ref && !/^(none|-)$/i.test(ref);

// The reminders that came from this letter (Link column), open ones first.
export function linkedReminders(dataDir, id) {
  const book = loadBook(dataDir);
  if (!book.found || book.tooBig) return [];
  return [...book.open, ...book.done].filter((r) => r.link === letterLink(id));
}

// The add and edit form. v: the values to show; error: a plain sentence shown above it.
export function letterForm(ctx, { action, v = {}, error = '', withReminder = true, submit = 'Save letter', twin = '', filled = new Set() }) {
  const fc = (name) => (filled.has(name) ? html` class="is-filled"` : '');
  const fm = (name) => (filled.has(name) ? html` <span class="fill-mark">Filled by ${(filled.ai ?? aiWords('claude')).name}</span>` : '');
  const bad = (name) => (error && (name === 'deadline' ? /deadline/i : name === 'received' ? /received/i : /who sent/i).test(error) ? html` aria-invalid="true" aria-describedby="doc-err"` : '');
  const field = (name, label, attrs = '', cls = '') => html`<label${cls ? html` class="${cls}"` : ''}>${label}${fm(name)} <input name="${name}" value="${v[name] ?? ''}"${attrs}${fc(name)}${['sender', 'subject'].includes(name) ? bad(name) : ''}></label>`;
  return html`${error ? html`<div class="notice notice-danger" role="alert" id="doc-err">${twin ? html`<p>${error} <a href="/letters/${twin}">Open the saved letter</a></p>` : error}</div>` : ''}
<form method="post" action="${action}" class="card doc-form">${csrfInput(ctx.csrf)}
<label>Received${fm('received')} <input name="received" type="date" value="${v.received ?? ctx.today}"${fc('received')}${bad('received')}></label>
${field('sender', 'Sender', html` maxlength="200" autocomplete="off"`)}
${field('subject', 'Subject', html` maxlength="400"`, 'wide')}
${field('ref', 'Ref no.', html` maxlength="200"`)}
<label>Deadline (optional)${fm('deadline')} <input name="deadline" type="date" value="${v.deadline ?? ''}"${fc('deadline')}${bad('deadline')}></label>
${field('action', 'What to do (leave empty if nothing)', html` maxlength="400"`, 'wide')}
${withReminder ? html`<label class="wide check"><input type="checkbox" name="remind" value="1"${v.remind === false ? '' : html` checked`}> Add a reminder 3 days before the deadline</label>` : ''}
<div class="row-actions wide"><button type="submit" class="btn btn-primary">${submit}</button>${twin ? html`<button type="submit" name="again" value="1" class="btn btn-secondary">Save it anyway</button>` : ''}</div></form>`;
}

// GET /letters/new (and the same page again, with the error, after a refused POST).
export function renderNew(ctx, { v, error, twin } = {}) {
  const filler = aiOfTask(ctx, 'form-fill', { form: 'letter-add' }), reader = aiOfTask(ctx, 'letter-read');
  const st = v || error ? { v: {}, filled: new Set(), note: '' } : fillState(ctx, 'letter-add');
  return {
    status: error ? 400 : 200,
    title: 'Add a letter',
    body: html`${pageHeader({ title: 'Add a letter', sub: `Type the main facts, or say them to ${filler.name}. To have ${reader.name} read and explain the letter itself, upload it on the Documents page instead.`, back: BACK })}
${fillBox(ctx, 'letter-add', { placeholder: 'A letter from the city tax office came today, reference 12 345, pay the dog tax by 15 January', submit: 'Save letter' })}${st.note}
${letterForm(ctx, { action: '/letters/new', v: v ?? st.v, error, twin, filled: st.filled })}
<p class="note">The original paper stays with you. The app keeps only what you type here.</p>`,
  };
}

// GET /letters/<id>
export function renderDetail(ctx) {
  const l = findOne(ctx);
  if (!l) return notFound();
  const c = csrfInput(ctx.csrf);
  const reg = loadRegister(ctx.dataDir);
  const history = reg.history.filter((h) => h.id === l.id);
  const rems = linkedReminders(ctx.dataDir, l.id);
  const s = l.summary ? readSummary(ctx.dataDir, l.summary) : null;
  const ai = aiOfTask(ctx, 'letter-ask');
  const says = !s ? empty(l.summary ? 'The explanation file is missing.' : `No explanation saved. Ask ${ai.name} below, or upload the letter to have it explained.`)
    : s.tooBig ? empty('The explanation is too long to show here.') : html`<div class="md">${renderMarkdown(s.text.replace(/^\s*#\s[^\n]*\n/, ''), { headingOffset: 1 })}</div>`;
  const facts = html`<dl class="doc-facts">
<dt>Sender</dt><dd><a href="/letters?sender=${encodeURIComponent(l.sender)}">${l.sender || 'Unknown'}</a></dd>
<dt>Received</dt><dd>${l.received ? (/^\d{4}-\d{2}-\d{2}$/.test(l.received) ? longDate(l.received) : l.received) : 'Not known'}</dd>
<dt>Ref no.</dt><dd>${hasRef(l.ref) ? sens(l.ref) : 'None'}</dd>
<dt>Deadline</dt><dd>${l.deadline ? html`${l.deadline} ${l.status === 'open' ? deadlineBadge(l) : ''}` : 'None'}</dd>
<dt>Status</dt><dd>${statusBadge(l.status)}</dd>
<dt>Original</dt><dd class="doc-file">${l.file ? l.file.split('/').pop() : 'Not kept'}</dd>
<dt>Reminder</dt><dd>${rems.length ? rems.map((r) => html`<a href="/reminders/${r.id}">${r.what}</a> (${r.list === 'open' ? `due ${r.due || 'no date'}` : 'done'}) `) : 'None'}</dd></dl>`;
  const btn = (verb, label, cls) => html`<form method="post" action="/letters/${verb}/${l.id}">${c}<button type="submit" class="btn btn-sm ${cls}">${label}</button></form>`;
  const actions = html`<div class="rem-actions">${l.status === 'open' ? html`${btn('done', 'Mark done', 'btn-primary')}${btn('noaction', 'No action', 'btn-secondary')}` : btn('reopen', 'Open again', 'btn-secondary')}
<a class="btn btn-sm btn-secondary" href="/letters/${l.id}/edit">Edit</a><a class="btn btn-sm btn-danger" href="/letters/${l.id}/delete">Delete</a></div>`;
  const todo = l.action && !/^(none|no|-)\.?$/i.test(l.action) ? html`<p>${l.action}</p>${l.deadline ? html`<p class="note">By ${l.deadline}.</p>` : ''}` : empty('Nothing to do.');
  return {
    title: l.subject || 'Letter',
    body: html`${pageHeader({ title: l.subject || l.sender || 'Letter', back: BACK })}${saidNote(ctx)}
<div class="doc-two"><div>
${section('What it says', () => says)}
${section('What to do', () => todo)}
${section('History', () => (history.length ? html`<ul class="timeline">${history.map((h) => html`<li><strong>${h.date}</strong> ${h.text}</li>`)}</ul>` : empty('Added before the app kept a history.')))}
</div><aside class="card doc-side">${facts}${actions}</aside></div>
${askAbout(ctx, l)}
<p class="note">The original file stays in your data folder on ${sayHere('this Mac')}. The app shows its name only and never opens it.</p>`,
  };
}

function askAbout(ctx, l) {
  const said = ctx.query?.get('ask');
  const ai = aiOfTask(ctx, 'letter-ask');
  return html`<section class="card ask-box" aria-label="Ask about this letter"><h2>Ask about this letter</h2>
${said === 'empty' ? notice('Please type your question first.', 'info') : said === 'claude' ? notice(html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>`, 'info') : ''}
<form method="post" action="/letters/ask/${l.id}" class="stack-form ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}
<label for="ask-letter">Your question</label>
<input id="ask-letter" name="question" type="text" maxlength="1000" placeholder="Can I pay in parts?">
${speakControls('ask-letter', { submit: askButton('Ask'), ai })}</form>
<p class="note">${ai.Name} answers from the letter's explanation. Nothing is changed.${goesTo(ai)}${betaBadge(ai)}</p></section>${askedCard(ctx, 'letters', l.id)}`;
}

// GET /letters/<id>/edit (and again with the error after a refused POST).
export function renderEdit(ctx, { v, error } = {}) {
  const l = findOne(ctx);
  if (!l) return notFound();
  return {
    status: error ? 400 : 200,
    title: 'Edit letter',
    body: html`${pageHeader({ title: 'Edit letter', back: [`/letters/${l.id}`, 'Back'] })}
${letterForm(ctx, { action: `/letters/edit/${l.id}`, v: v ?? { ...l, deadline: l.date ?? '' }, error, withReminder: false, submit: 'Save' })}`,
  };
}

// GET /letters/<id>/delete
export function renderDelete(ctx) {
  const l = findOne(ctx);
  if (!l) return notFound();
  const c = csrfInput(ctx.csrf);
  return {
    title: 'Delete letter?',
    body: html`${pageHeader({ title: 'Delete this letter?', back: [`/letters/${l.id}`, 'Back'] })}<section class="confirm card">
<p class="confirm-sentence">${l.subject || l.sender}</p>
<p class="note">This removes it from the register and closes its reminder. The original file and the explanation stay in your data folder.</p>
<div class="confirm-buttons"><form method="post" action="/letters/delete/${l.id}">${c}<button type="submit" class="btn btn-danger">Yes, delete it</button></form>
<form method="post" action="/letters/delete/${l.id}">${c}<button type="submit" name="cancel" value="1" class="btn btn-quiet">Keep it</button></form></div></section>`,
  };
}
