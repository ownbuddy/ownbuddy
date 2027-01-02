// Claude's notes on a pasted job offer: GET /career/applications/<n>/offer/<run id>. While Claude works the page reloads
// itself (Stop); when the run failed or was stopped it says nothing was sent (Try again); when it is done it shows the
// numbers, things to ask, words explained and ONE reply draft to edit and copy. It is never sent and nothing is saved:
// "Done" only closes the task, "Write another version" starts a new run with the same offer.
import { signInBox } from './sign-in-box.mjs';
import { app, html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { readTracker } from '../data/tracker.mjs';
import { join } from 'node:path';
import { here } from '../phone/words.mjs';

const REFRESH = raw('<meta http-equiv="refresh" content="4">');
const button = (c, action, label, cls = 'btn-secondary') => html`<form method="post" action="${action}">${c}<button type="submit" class="btn ${cls}">${label}</button></form>`;
export const NOT_ADVICE = 'This is not legal or tax advice. Claude explains what the offer says. Check the contract with someone qualified before you sign.';
const legal = html`<div class="notice notice-info offer-legal" role="note"><strong>This is not legal or tax advice.</strong> Claude explains what the offer says. Check the contract with someone qualified before you sign.</div>`;
const strs = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);

// The parsed offer notes of a finished run, or null.
export function readOfferResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'offer.json') ?? 'null');
    if (!v || typeof v !== 'object') return null;
    const str = (s) => (typeof s === 'string' ? s : '');
    const numbers = (Array.isArray(v.numbers) ? v.numbers : []).filter((x) => x && typeof x.what === 'string' && typeof x.offer === 'string').map((x) => ({ what: x.what, offer: x.offer, target: str(x.target), note: str(x.note) }));
    const words = (Array.isArray(v.words) ? v.words : []).filter((w) => w && typeof w.word === 'string' && typeof w.meaning === 'string');
    const message = typeof v.message === 'string' ? v.message : '';
    if (!numbers.length && !message.trim()) return null;
    return { summary: String(v.summary ?? ''), numbers, ask: strs(v.ask), words, subject: String(v.subject ?? ''), message };
  } catch { return null; }
}

function frame(ctx) {
  const { num, runId } = ctx.params;
  const run = ctx.runs?.get?.(runId);
  const row = run && run.kind === 'offer-help' && String(run.params?.n) === String(num) ? (readTracker(ctx.dataDir) ?? []).find((r) => r.num === num) : null;
  if (!row) return null;
  const app = `/career/applications/${num}`;
  return { run, row, app, self: `${app}/offer/${runId}`, c: csrfInput(ctx.csrf), back: [app, row.company] };
}
const notFound = { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Offer notes not found', back: ['/career/applications', app('Pipeline')] })}<p class="empty">This is not known. It may be older than the kept history.</p>` };

function numbersList(numbers) {
  if (!numbers.length) return '';
  return html`<h2 class="prep-h">The numbers</h2><ul class="offer-nums">${numbers.map((x) => html`<li class="offer-num"><span><strong>${x.what}</strong><span>Offer: ${x.offer}</span><span class="muted">Your target: ${x.target || 'not set'}</span>${x.note ? html`<span>${x.note}</span>` : ''}</span></li>`)}</ul>`;
}

// GET /career/applications/<n>/offer/<run id>
export function renderOffer(ctx) {
  const f = frame(ctx);
  if (!f) return notFound;
  const { run, row, app, self, c, back } = f;
  const sub = `${row.company} · ${row.role}`;
  if (run.status === 'queued' || run.status === 'running') {
    return {
      title: 'Reading your offer',
      body: html`${REFRESH}${pageHeader({ title: 'Reading your offer', sub, back })}<section class="card" role="status">
<p><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> ${run.status === 'queued' ? 'Waiting for another Claude task to finish.' : 'Claude is reading the offer and writing a reply draft. This takes about a minute.'}</p>
<p class="note">This page checks again every few seconds. You can leave it: the notes wait under Earlier questions on this job’s page, and under Tasks.</p>
<div class="row-actions row-actions-start">${button(c, `${self}/stop`, 'Stop', 'btn-sm btn-quiet')}</div></section>`,
    };
  }
  const o = run.status === 'done' ? readOfferResult(ctx.runs, run.id) : null;
  if (!o) {
    const stopped = run.status === 'cancelled';
    const title = stopped ? 'You stopped reading this offer' : 'Claude could not read this offer';
    return {
      title,
      body: html`${pageHeader({ title, sub, back })}
${stopped ? '' : signInBox(ctx, run, html`<div class="notice notice-danger" role="alert">${String(here(run.error) || '').replace(/\s*Nothing was (sent or saved|saved|changed)\.\s*$/, '')} Nothing was sent or saved. You can try again with the same offer.</div>`)}
<section class="card"><div class="row-actions row-actions-start">${button(c, `${self}/retry`, stopped ? 'Explain this offer again' : 'Try again', 'btn-primary')}<a class="btn btn-secondary" href="${app}">Back to the application</a></div></section>`,
    };
  }
  const decision = createDecisions(join(ctx.dataDir, 'ui-state')).all()[run.id];
  const open = stateOf(run, decision ? { [run.id]: decision } : {}) === 'needs-you';
  if (!open && decision !== 'applied') { // replaced or cancelled; notes closed with Done can still be read
    return { title: 'These offer notes are closed', body: html`${pageHeader({ title: 'These offer notes are closed', sub, back })}<p>Paste the offer again from the application page. <a href="${app}#claude">Back to the application</a></p><section class="card prep-card private">${o.summary ? html`<p class="prep-summary">${o.summary}</p>` : ''}${numbersList(o.numbers)}${o.ask.length ? html`<ul>${o.ask.map((x) => html`<li>${x}</li>`)}</ul>` : ''}${o.message ? html`<p>${o.message}</p>` : ''}</section>` };
  }
  const rows = Math.min(16, Math.max(6, Math.ceil(o.message.length / 70) + o.message.split('\n').length));
  return {
    title: 'Your offer',
    body: html`${pageHeader({ title: 'Your offer, in plain words', sub, back })}
${legal}
<section class="card prep-card offer-card">
${o.summary ? html`<p class="prep-summary">${o.summary}</p>` : ''}
${numbersList(o.numbers)}
${o.ask.length ? html`<h2 class="prep-h">Things to ask or check</h2><ul>${o.ask.map((a) => html`<li>${a}</li>`)}</ul>` : ''}
${o.words.length ? html`<h2 class="prep-h">Words you may not know</h2><dl class="offer-words">${o.words.map((w) => html`<dt>${w.word}</dt><dd>${w.meaning}</dd>`)}</dl>` : ''}
</section>
${o.message ? html`<section class="card prep-card msg-card"><form method="post" action="${self}/save" class="stack-form">${c}
<h2 class="prep-h">A reply you could send</h2>
${o.subject ? html`<label for="msg-subject">Subject</label>
<div class="msg-row"><input type="text" id="msg-subject" value="${o.subject}"><button type="button" class="btn btn-secondary copy" data-copy="msg-subject" hidden>Copy subject</button></div>` : ''}
<label for="msg-draft">Your reply <span class="muted">(edit it here before you copy)</span></label>
<textarea id="msg-draft" class="msg-draft" rows="${rows}">${o.message}</textarea>
<p class="note">Nothing here is sent or saved. Read the reply before you send it. You can also click in the box, select all and copy.</p>
<div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="msg-draft" hidden>Copy message</button>
<button type="submit" formaction="${self}/retry" class="btn btn-secondary">Write another version</button>
${open ? html`<button type="submit" class="btn btn-quiet">Done</button>` : ''}</div></form></section>
${legal}`
    : html`<section class="card"><form method="post" action="${self}/save">${c}<div class="row-actions row-actions-start"><button type="submit" formaction="${self}/retry" class="btn btn-secondary">Write another version</button>${open ? html`<button type="submit" class="btn btn-quiet">Done</button>` : ''}</div></form></section>`}`,
  };
}
