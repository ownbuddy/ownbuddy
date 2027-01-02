// The Documents tab list: tiles, Upload and Add by hand, status chips, search, a sender filter (?sender=), the letters
// and the Ask Claude upload box with the tab's own Claude tasks. Plain links and forms, so it works without JavaScript.
import { askedCard } from './asked-card.mjs';
import { join } from 'node:path';
import { plural } from '../text.mjs';
import { html, sens, badge, empty, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { cannotNow } from '../run/ai-ready.mjs';
import { pageNotice } from '../preview.mjs';
import { readLetters } from '../data/letters.mjs';
import { loadRegister } from '../data/letters-book.mjs';
import { longDate } from '../dates.mjs';
import { createDecisions, stateOf, tabOf } from '../tasks/tasks.mjs';
import { taskCard } from './task-card.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiWords, aiOfRun, aiOfTask, betaBadge } from '../ai-words.mjs';
import { filesNote, onceNote } from './codex-failed.mjs';
import { aiField } from './named-ai.mjs';
import { here, sayHere } from '../phone/words.mjs';

export const STATUS_WORDS = Object.freeze({ open: ['Needs action', 'warn'], done: ['Done', 'good'], 'no action': ['No action', 'info'] });
export const statusBadge = (s) => { const [w, k] = STATUS_WORDS[s] ?? [s || 'Unknown', 'neutral']; return badge(w, k); };
const CHIPS = [['open', 'Needs action'], ['no action', 'No action'], ['done', 'Done'], ['', 'All']];
const SAID = /^(?:Saved|Added|Deleted|Marked done|Marked no action|Open again|Nothing was saved)\.(?: The deadline has passed, so it is listed as overdue\.)?(?: (?:A reminder was added|Its reminder was closed too|Its reminder is back too|The reminder could not be added|The reminder moved to the new deadline)\.)?$/;
const ASK_NOTES = {
  claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>`,
  empty: 'Choose a file or paste the text of the letter first.',
  type: 'Only PDF, photo (png, jpg, webp, gif) and text files can be read.',
};

export const saidNote = (ctx) => { const s = ctx.query?.get('said') ?? ''; return SAID.test(s) ? notice(s, 'success') : ''; };

export function deadlineBadge(l) {
  if (!l.deadline) return '';
  if (l.urgency === 'overdue') return badge(`Overdue by ${plural(-l.days, 'day')}`, 'bad');
  if (l.urgency === 'soon') return badge(l.days === 0 ? 'Due today' : `Due in ${plural(l.days, 'day')}`, 'warn');
  return badge(l.date ? `Due ${longDate(l.date)}` : l.deadline, 'neutral');
}

function hrefWith(ctx, changes) {
  const q = new URLSearchParams();
  for (const k of ['status', 'q', 'sender']) { const v = k in changes ? changes[k] : ctx.query?.get(k); if (v) q.set(k, v); }
  const s = q.toString();
  return `/letters${s ? `?${s}` : ''}`;
}

const item = (l, ctx) => html`<li class="doc-item"><div class="doc-main"><a class="doc-title" href="/letters/${l.id}">${l.subject || l.sender || 'Letter'}</a>
<span class="doc-meta"><a href="${hrefWith(ctx, { sender: l.sender, status: '', q: '' })}">${l.sender || 'Unknown sender'}</a> · received ${l.received || 'not known'}${l.deadline ? ` · deadline ${l.deadline}` : ''}${l.ref && !/^(none|-)$/i.test(l.ref) ? html` · ref ${sens(l.ref)}` : ''}</span>
${l.action && !/^(none|no|-)\.?$/i.test(l.action) ? html`<span class="doc-meta">${l.action}</span>` : ''}</div>
<span class="doc-badges">${l.status === 'open' ? deadlineBadge(l) : ''}${statusBadge(l.status)}</span></li>`;

// The upload form: the text field comes before the file field, so the server reads it before the file arrives.
export function uploadBox(ctx, { text = '', once = false } = {}) {
  const said = ctx.query?.get('ask');
  const no = once ? '' : cannotNow(ctx, 'letter-read', { upload: 'a-file', ext: 'pdf' });
  const ai = once ? aiWords('claude') : aiOfTask(ctx, 'letter-read'); // text only; a PDF or a photo is another question, answered by ${'`'}no${'`'}
  const claude = ai.id === 'claude';
  return html`<section class="card ask-box doc-ask" id="upload" aria-label="Ask ${ai.name} about a letter">
<h2>Ask ${ai.name}${betaBadge(ai)}</h2>
<p class="note">${claude ? 'Upload a PDF or a photo of the letter, or paste its text.' : 'Paste the text of the letter.'} ${ai.Name} explains it and shows you what it will save. Nothing is saved until you press Save.</p>
${said && Object.hasOwn(ASK_NOTES, said) ? notice(ASK_NOTES[said], 'info') : ''}${no ? notice(filesNote(ai, no), 'info') : ''}
<form method="post" action="/letters/upload" enctype="multipart/form-data" class="doc-ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}
${once ? onceNote : ''}<label for="letter-text">Paste the text (optional)</label>
<textarea id="letter-text" name="text" rows="3" maxlength="20000" placeholder="Paste the letter here, or attach the file below">${text}</textarea>
${speakControls('letter-text', { ai, submit: askButton(undefined, ai), file: html`<label class="btn btn-secondary ask-file" for="letter-camera" hidden data-needs-js>Take a photo</label><input id="letter-camera" class="ask-file-input" type="file" accept="image/*" capture="environment" data-copy-to="letter-file" hidden><label class="btn btn-secondary ask-file" for="letter-file">Photo or file</label><input id="letter-file" class="ask-file-input" name="file" type="file" accept="image/*,.pdf,.txt,.md">` })}
<p class="note">On a phone, Photo or file also offers the camera.</p></form>
<p class="note">${sayHere('The file is kept on this computer.')} To read it, ${claude ? 'Claude sends what is in it to Anthropic' : ai.id === 'ollama' ? here('Ollama works on this computer') : ai.receiver ? `${ai.name} sends the text to ${ai.receiver}` : `${ai.name} gets the text`}. It does this in the background; you can leave this page.</p></section>${askedCard(ctx, 'letters')}`;
}

// The Documents tasks that still matter: waiting, working, waiting for Save, and failed today.
function tasks(ctx) {
  const runs = ctx.runs;
  if (!runs?.list) return '';
  const dec = createDecisions(join(ctx.dataDir, 'ui-state')).all();
  const shown = runs.list().filter((r) => tabOf(r) === 'letters').filter((r) => {
    const s = stateOf(r, dec);
    return s === 'waiting' || s === 'working' || s === 'needs-you' || (s === 'failed' && String(r.endedAt ?? '').slice(0, 10) >= ctx.today);
  }).slice(0, 5);
  const by = shown.map(aiOfRun);
  const who = by.every((a) => a === by[0]) ? by[0]?.Name : 'The AI';
  return shown.length ? html`<h2 class="group-title">${who} is working on</h2><div class="task-list">${shown.map((r) => taskCard(r, { page: '/letters', csrf: ctx.csrf, runs, signIn: ctx.signIn, decisions: dec, hint: runs.hint?.(r.id) }))}</div>` : '';
}

function tiles(letters, reg, ctx) {
  const month = ctx.today.slice(0, 7);
  const doneIds = new Set(reg.history.filter((h) => h.date.startsWith(month) && h.text === 'marked done').map((h) => h.id));
  const n = { open: letters.filter((l) => l.status === 'open').length, soon: letters.filter((l) => l.urgency === 'soon').length,
    done: letters.filter((l) => l.status === 'done' && doneIds.has(l.id)).length };
  const tile = (label, v, cls = '') => html`<div class="stat${cls}"><span class="stat-label">${label}</span><span class="stat-value">${v}</span></div>`;
  return html`<div class="stat-grid rem-tiles">${tile('Need action', n.open)}${tile('Due in 7 days', n.soon, n.soon ? ' rem-hot' : '')}${tile('Done this month', n.done)}</div>`;
}

export function render(ctx) {
  const reg = loadRegister(ctx.dataDir);
  const head = pageHeader({ title: 'Documents', sub: 'Letters and papers, what they mean and what to do.' });
  if (reg.tooBig) return { title: 'Documents', body: html`${pageNotice(ctx.map, 'letters') ?? ''}${head}${tooBigNote(reg.tooBig)}` };
  const letters = readLetters(ctx.dataDir, ctx.today);
  const sender = (ctx.query?.get('sender') ?? '').trim().slice(0, 200);
  if (sender) return bySender(ctx, letters, sender);
  const status = CHIPS.some(([k]) => k && k === ctx.query?.get('status')) ? ctx.query.get('status') : '';
  const q = (ctx.query?.get('q') ?? '').trim().slice(0, 100).toLowerCase();
  const shown = letters.filter((l) => (!status || l.status === status) && (!q || `${l.sender} ${l.subject} ${l.ref}`.toLowerCase().includes(q)));
  const chip = ([k, label]) => html`<a href="${hrefWith(ctx, { status: k })}"${k === status ? html` aria-current="page"` : ''}>${label} <span class="utab-count">${letters.filter((l) => !k || l.status === k).length}</span></a>`;
  const filters = html`<div class="rem-filters"><nav class="utabs" aria-label="Filter by status">${CHIPS.map(chip)}</nav>
<form method="get" action="/letters" class="search" role="search"><label for="q" class="visually-hidden">Search letters</label><input type="search" id="q" name="q" value="${q}" maxlength="100" placeholder="Search letters" title="Search sender, subject or ref no.">${status ? html`<input type="hidden" name="status" value="${status}">` : ''}</form></div>`;
  const buttons = html`<div class="row-actions doc-buttons"><a class="btn btn-primary" href="#upload">Upload a letter</a><a class="btn btn-secondary" href="/letters/new">Add by hand</a></div>`;
  const list = !letters.length
    ? html`${empty(`No letters yet. Upload or paste a letter below and ${aiOfTask(ctx, 'letter-read').name} explains it, or add one by hand.`)}<p><a class="btn btn-secondary" href="/letters/new">Add a letter by hand</a></p>`
    : !shown.length ? html`<p class="empty">No letters match.</p>` : html`<ul class="doc-list">${shown.map((l) => item(l, ctx))}</ul>`;
  return {
    title: 'Documents',
    body: html`${pageNotice(ctx.map, 'letters') ?? ''}${head}${saidNote(ctx)}${tiles(letters, reg, ctx)}${buttons}${letters.length ? filters : ''}${list}${tasks(ctx)}${uploadBox(ctx)}`,
  };
}

// /letters?sender=<name>: every letter from one sender, newest first.
function bySender(ctx, letters, sender) {
  const mine = letters.filter((l) => l.sender.toLowerCase() === sender.toLowerCase()).sort((a, b) => b.received.localeCompare(a.received));
  return {
    title: `Documents from ${sender}`,
    body: html`${pageHeader({ title: sender, sub: mine.length ? `${plural(mine.length, 'letter')}, newest first.` : 'No letters from this sender.', back: ['/letters', 'Documents'] })}
${mine.length ? html`<ul class="doc-list">${mine.map((l) => item(l, ctx))}</ul>` : html`<p class="empty">No letters from this sender.</p>`}`,
  };
}

// The Documents card on Home: open letters with a deadline in the next 7 days (overdue ones too). Nothing when none.
export function homeCard(ctx) {
  let letters;
  try { letters = readLetters(ctx.dataDir, ctx.today); } catch { return ''; }
  const due = letters.filter((l) => l.urgency === 'soon' || l.urgency === 'overdue');
  if (!due.length) return '';
  return html`<section class="card doc-home" aria-label="Documents due soon"><h2>Documents</h2>
<p><strong>${plural(due.length, 'letter')} due in the next 7 days${due.some((l) => l.urgency === 'overdue') ? ' or overdue' : ''}</strong></p>
<ul class="doc-home-list">${due.slice(0, 3).map((l) => html`<li><a href="/letters/${l.id}">${l.subject || l.sender}</a>${l.action ? html`, ${l.action}` : ''} ${deadlineBadge(l)}</li>`)}</ul>
<a class="btn btn-sm btn-secondary" href="/letters?status=open">Open Documents</a></section>`;
}
