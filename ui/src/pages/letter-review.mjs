// Claude's result pages on the Documents tab: GET /letters/review/<run id> (a letter Claude read: working, could not
// read, or the result card to check, change and Save) and GET /letters/answer/<run id> (the answer to a question about
// one letter). Every button is a real POST form; while Claude works the page reloads itself (no JavaScript needed).
import { readLetters } from '../data/letters.mjs';
import { failedBox } from './codex-failed.mjs';
import { join } from 'node:path';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { letterForm } from './letter-detail.mjs';
import { answerOf, aiOfRun, writtenBy } from '../ai-words.mjs';
import { retryParts } from './named-ai.mjs';
import { API_KEY, SIGNED_OUT } from '../run/providers/codex.mjs';
import { TEXT_EXT } from '../data/letters-files.mjs';
import { here } from '../phone/words.mjs';

const BACK = ['/letters', 'Documents'];
const REFRESH = raw('<meta http-equiv="refresh" content="4">');
const notFound = (what) => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: `${what} not found`, back: BACK })}<p class="empty">This task is not known. It may be older than the kept history.</p>` });

// The result Claude saved for a letter-read run, or null.
export function letterResult(runs, id) {
  try { const v = JSON.parse(runs.readFile(id, 'letter.json') ?? 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

const savedLetter = (runs, id) => { try { const v = JSON.parse(runs.readFile(id, 'saved.json') ?? 'null')?.letter; return /^[a-z0-9][a-z0-9-]{0,70}$/.test(String(v)) ? v : ''; } catch { return ''; } };
// What Claude read from the letter, after Save or Cancel.
function readBack(runs, id) {
  const r = letterResult(runs, id);
  if (!r) return '';
  return html`<section class="card doc-side private"><p>${[r.sender, r.subject, r.reference, r.deadline ? `deadline ${r.deadline}` : ''].filter(Boolean).join(', ')}</p>${r.action ? html`<p>${r.action}</p>` : ''}<div class="md">${renderMarkdown(r.explanation || '', { headingOffset: 2 })}</div></section>`;
}

const findsLetter = (ctx, id) => !ctx.dataDir || readLetters(ctx.dataDir, ctx.today).some((l) => l.id === id);
const letterLink = (ctx, id) => (!id ? '' : findsLetter(ctx, id) ? html`<p><a class="btn btn-secondary" href="/letters/${id}">Open the letter</a></p>` : html`<p class="note">The letter was deleted later.</p>`);

function working(run, what) {
  return html`${REFRESH}<section class="card" role="status"><p><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> ${what}</p>
<p class="note">This page checks again every few seconds. You can leave it: the result waits under Earlier questions on the Documents page, and under Tasks.</p></section>`;
}

// Seen with a real model: it explained a tax letter well and left out the month to object.
const MISSES = html`<p class="warning">Ollama can leave things out, such as the time you have to object. Read the letter yourself too.</p>`;

// A Codex run that only lacked the sign in, with no photo or PDF in it: a better photo would not help.
const codexSignIn = (run) => run.ai === 'codex' && (run.error === SIGNED_OUT || run.error === API_KEY) && (!run.params?.upload || TEXT_EXT.includes(String(run.params.ext)));

// GET /letters/review/<run id>
export function renderReview(ctx, form = {}) {
  const id = ctx.params.runId;
  const run = ctx.runs?.get?.(id);
  if (!run || run.kind !== 'letter-read') return notFound('Result');
  const c = csrfInput(ctx.csrf);
  const decision = createDecisions(join(ctx.dataDir, 'ui-state')).all()[id];
  const state = stateOf(run, decision ? { [id]: decision } : {});
  const head = (title, sub) => pageHeader({ title, sub, back: BACK });
  const ai = aiOfRun(run);
  if (state === 'waiting' || state === 'working') {
    return { title: `${ai.Name} is reading it`, body: html`${head(`${ai.Name} is reading the letter`, run.label || '')}${working(run, 'Reading the letter, finding the sender, the reference number and the deadline, and writing a plain English explanation.')}
<form method="post" action="/tasks/cancel/${id}">${c}<button type="submit" class="btn btn-sm btn-quiet">Stop</button></form>` };
  }
  if (state === 'failed' || state === 'stopped') {
    const retry = retryParts(ctx, run);
    return {
      title: 'Could not read it',
      body: html`${head(`${ai.Name} could not read this letter`, run.label || '')}
${failedBox(ctx, run, html`<div class="notice notice-danger" role="alert">${here(run.error) || 'The run stopped.'}</div>`)}
<section class="card"><p>Nothing was saved.${codexSignIn(run) || ['copilot', 'ollama'].includes(run.ai) ? '' : ' Try a sharper photo in good light, a PDF, or paste the text of the letter.'}</p>
<div class="row-actions"><form method="post" action="/tasks/retry/${id}">${c}${retry.field}<button type="submit" class="btn btn-primary">Try again</button></form>
<a class="btn btn-secondary" href="/letters/new">Add by hand</a>
<form method="post" action="/letters/discard/${id}">${c}<button type="submit" class="btn btn-quiet">${run.params?.upload ? 'Remove the uploaded file' : 'Close'}</button></form></div>${retry.note}</section>`,
    };
  }
  if (decision) {
    return { title: 'Already handled', body: html`${head(decision === 'applied' ? 'This letter is saved' : 'This result was not saved')}<p><a href="/letters">Back to Documents</a></p>${letterLink(ctx, savedLetter(ctx.runs, id))}${readBack(ctx.runs, id)}` };
  }
  const r = letterResult(ctx.runs, id);
  if (!r) return notFound('Result');
  const v = form.v ?? { ...r, received: r.received || ctx.today, remind: Boolean(r.deadline) };
  return {
    status: form.error ? 400 : 200,
    title: 'Check and save',
    body: html`${head(`New letter from ${r.sender || 'an unknown sender'}`, 'Check it, change anything that is not right, then save.')}${writtenBy(ai)}${ai.id === 'ollama' ? MISSES : ''}
<div class="doc-two"><div>${letterForm(ctx, { action: `/letters/save/${id}`, v, error: form.error, twin: form.twin, submit: 'Save' })}</div>
<aside class="card doc-side"><h2>What it says</h2><div class="md">${renderMarkdown(r.explanation || '', { headingOffset: 2 })}</div></aside></div>
<form method="post" action="/letters/discard/${id}">${c}<button type="submit" class="btn btn-quiet">Cancel, save nothing</button></form>
<p class="note">Save keeps the original file in your data folder, the explanation, a row in the register and, if ticked, a reminder.</p>`,
  };
}

// GET /letters/answer/<run id>
export function renderAnswer(ctx) {
  const id = ctx.params.runId;
  const run = ctx.runs?.get?.(id);
  if (!run || run.kind !== 'letter-ask') return notFound('Answer');
  const letter = /^[a-z0-9][a-z0-9-]{0,70}$/.test(String(run.params?.id ?? '')) ? run.params.id : '';
  const back = letter && findsLetter(ctx, letter) ? [`/letters/${letter}`, 'Back to the letter'] : BACK;
  const question = String(run.params?.question ?? '').slice(0, 1000);
  const c = csrfInput(ctx.csrf);
  const ai = aiOfRun(run);
  if (run.status === 'queued' || run.status === 'running') {
    return { title: `${ai.Name} is answering`, body: html`${pageHeader({ title: question || 'Your question', back })}${working(run, `${ai.Name} is answering your question.`)}` };
  }
  if (run.status !== 'done') {
    const retry = retryParts(ctx, run);
    return {
      title: 'No answer',
      body: html`${pageHeader({ title: question || 'Your question', back })}${failedBox(ctx, run, notice(run.error || 'The run stopped.', 'danger'))}
<form method="post" action="/tasks/retry/${id}">${c}${retry.field}<button type="submit" class="btn btn-primary">Try again</button></form>${retry.note}`,
    };
  }
  const answer = ctx.runs.readFile(id, 'answer.md') ?? '';
  return {
    title: answerOf(ai),
    body: html`${pageHeader({ title: question || 'Your question', back })}${writtenBy(ai)}<section class="card"><h2>${answerOf(ai)}</h2>
<div class="md">${renderMarkdown(answer, { headingOffset: 2 })}</div>
<p class="note">Based on the letter and its explanation. Nothing was changed.</p>
${letter && findsLetter(ctx, letter) ? html`<a class="btn btn-secondary" href="/letters/${letter}">Back to the letter</a>` : ''}</section>`,
  };
}
