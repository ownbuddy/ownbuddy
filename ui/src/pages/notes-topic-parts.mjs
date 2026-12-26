// Parts of the Notes topic page: the "Ask Claude about this topic" box, the open points with a Done button each, the
// message after a change (with Undo after Done) and the Summarise button. Every button is a plain POST form.
import { askedCard } from './asked-card.mjs';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { longDate } from '../dates.mjs';
import { readPoints, POINT_ID } from '../data/notes-points.mjs';
import { RUN_ID } from '../routes.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const day = (d) => { try { return longDate(d); } catch { return d; } };
const READY = ['What is still open?', 'What did we decide so far?'];
const DID = {
  undo: 'Moved back to the open points.', 'point-added': 'Added the open point.', 'point-open': 'This point is already open.', 'answer-saved': 'Saved the answer as a note.',
  'summary-saved': 'Saved the summary as a note.', 'summary-stands': 'Saved the summary as a note and updated Where it stands.', nothing: 'Nothing was saved.',
};
const RUN = new RegExp(`^${RUN_ID}$`);

export function summariseButton(ctx, folder, label = 'Summarise this topic', cls = 'btn-secondary', { where = true } = {}) {
  const ai = aiOfTask(ctx, 'notes-sum');
  return html`<form method="post" action="/notes/${folder}/summarise" class="inline-form">${csrfInput(ctx.csrf)}${aiField(ai)}<button type="submit" class="btn ${cls}">${label}${betaBadge(ai)}</button>${where ? goesTo(ai) : ''}</form>`;
}

export function askBox(ctx, t) {
  const said = ctx.query?.get?.('ask');
  const c = csrfInput(ctx.csrf);
  const ai = aiOfTask(ctx, 'notes-ask');
  return html`<section class="card ask-card" id="ask" aria-labelledby="ask-h"><h2 id="ask-h">Ask ${ai.name} about this topic${betaBadge(ai)}</h2>
<p class="note">${ai.Name} reads only this topic's notes and calls${ai.id === 'claude' ? ', the same way Claude Code reads them' : ''}. It answers on its own page; nothing changes unless you press a button there.${goesTo(ai)}</p>
${said === 'empty' ? notice('Please type your question first.', 'info') : said === 'claude' ? notice(html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>`, 'info') : ''}
<form method="post" action="/notes/${t.folder}/ask" class="stack-form">${c}${aiField(ai)}
<label for="ask-q" class="sr-only">Your question</label><textarea id="ask-q" name="question" rows="3" maxlength="1000" placeholder="Say it or type it. For example: what did we decide about the next step?"></textarea>
${speakControls('ask-q', { submit: askButton(undefined, ai), ai })}</form>
<form method="post" action="/notes/${t.folder}/ask" class="chip-row">${c}${aiField(ai)}<span class="note">Or ask:</span> ${READY.map((q) => html`<button type="submit" name="question" value="${q}" class="chip">${q}</button> `)}</form></section>${askedCard(ctx, 'notes', t.folder)}`;
}

// The message after Done, Undo or a Claude result button. After Done it names the point and offers Undo.
export function changeNote(ctx, t, points) {
  const did = ctx.query?.get?.('did') ?? '';
  const run = ctx.query?.get?.('run') ?? '';
  const back = RUN.test(run) && ['point-added', 'point-open', 'answer-saved'].includes(did) ? html` <a href="/notes/${t.folder}/answer/${run}">Back to the answer</a>` : '';
  if (did === 'done') {
    const id = ctx.query.get('point') ?? '';
    const p = POINT_ID.test(id) ? points.done.find((x) => x.id === id) : null;
    if (!p) return notice('Marked done.', 'success');
    return html`<div class="notice notice-success toast-undo" role="status"><span>Marked done: “${p.text}”.</span>
<form method="post" action="/notes/${t.folder}/point/undo">${csrfInput(ctx.csrf)}<input type="hidden" name="point" value="${p.id}"><button type="submit" class="btn btn-sm btn-secondary">Undo</button></form></div>`;
  }
  return Object.hasOwn(DID, did) ? html`<div class="notice notice-success" role="status">${DID[did]}${back}</div>` : '';
}

export function openPoints(ctx, t, points = readPoints(t.text)) {
  const c = csrfInput(ctx.csrf);
  const doneLink = points.done.length ? html`<p><a href="/notes/${t.folder}/done">Show done points (${points.done.length})</a></p>` : '';
  const rest = points.rest ? html`<div class="md">${renderMarkdown(points.rest, { headingOffset: 2 })}</div>` : '';
  if (!points.open.length) {
    return html`<section class="card" id="open-points" aria-labelledby="op-h"><h2 id="op-h">Open points</h2>${rest}
<p><strong>Nothing open.</strong></p><p class="note">Ask ${aiOfTask(ctx, 'notes-ask').name} “What is still open?” or summarise the topic to find new points.</p>${doneLink}</section>`;
  }
  return html`<section class="card" id="open-points" aria-labelledby="op-h"><h2 id="op-h">Open points <span class="note">${points.open.length} open</span></h2>
<ul class="point-list">${points.open.map((p) => html`<li class="point-row"><form method="post" action="/notes/${t.folder}/point/done">${c}<input type="hidden" name="point" value="${p.id}"><button type="submit" class="btn btn-sm btn-secondary" aria-label="Mark done: ${p.text}">Done</button></form>
<div class="point-text"><strong>${p.text}</strong>${p.noted ? html`<span class="note">Noted ${day(p.noted)}</span>` : ''}</div></li>`)}</ul>${rest}${doneLink}</section>`;
}
