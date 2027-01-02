// "Claude can help with this application": the card on /career/applications/<n> that starts the Job hunt helpers, and the
// "Saved interview prep" fold. Every button is a POST form (career-claude-wiring.mjs), so it works without JavaScript.
// A helper that already runs for this application shows a link to it instead of a second start button.
import { HELPER_PAGES } from '../data/asks.mjs';
import { askedCard } from './asked-card.mjs';
import { html, details } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { notice } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { longDate } from '../dates.mjs';
import { attempt } from '../files.mjs';
import { readPrep } from '../data/career-write.mjs';
import { MAX_NOTE } from '../run/run-kinds/app-row.mjs';
import { MAX_OFFER } from '../run/run-kinds/offer-help.mjs';
import { createDecisions } from '../tasks/tasks.mjs';
import { join } from 'node:path';
import { sayHere } from '../phone/words.mjs';

const radio = (name, value, label, on) => html`<label><input type="radio" name="${name}" value="${value}"${on ? html` checked` : ''}>${label}</label>`;
// "Help me with this offer": only when the status is Offer, open, above the message fold; or the line of the run going.
export function offerPart(base, c, runs, row) {
  if (row.status !== 'Offer') return '';
  const running = activeRun(runs, 'offer-help', row.num);
  if (running) return html`<p class="cc-running"><span class="tag tag-info">${running.status === 'queued' ? 'Waiting' : 'Working'}</span> Claude is reading your offer. <a href="${base}/offer/${running.id}">Open</a></p>`;
  return html`<details class="fold cc-more" open><summary>Help me with this offer</summary>
<form method="post" action="/career/do/ai-offer" class="stack-form cc-form">${c}<input type="hidden" name="n" value="${String(row.num)}"><input type="hidden" name="back" value="${base}">
<label for="offer-text">Paste the offer <span class="muted">(the offer letter or email text)</span></label>
<textarea id="offer-text" name="offer" rows="8" maxlength="${MAX_OFFER}" required aria-describedby="offer-help"></textarea>
<p class="note" id="offer-help">Up to 6000 letters. Paste the text only; leave out bank or tax numbers.</p>
<label for="offer-note">What matters most to you? <span class="muted">(optional)</span></label>
<textarea id="offer-note" name="note" rows="2" maxlength="${MAX_NOTE}" placeholder="Say it or type it. For example: salary and remote days"></textarea>
<p class="note">The offer you paste is sent to Claude (Anthropic) to be read. Nothing goes to the employer.</p>
${speakControls('offer-note', { auto: false, submit: html`<button type="submit" class="btn btn-primary">Explain this offer</button>` })}</form></details>`;
}
// "Write a message to someone there": a closed fold under Prepare for interview, or the line of the draft being written.
export function messagePart(base, c, runs, num) {
  const running = activeRun(runs, 'outreach-draft', num);
  if (running) return html`<p class="cc-running"><span class="tag tag-info">${running.status === 'queued' ? 'Waiting' : 'Working'}</span> Claude is writing your message. <a href="${base}/message/${running.id}">Open</a></p>`;
  return html`<details class="fold cc-more"><summary>Write a message to someone there</summary>
<form method="post" action="${base}/claude/message" class="stack-form cc-form msg-form">${c}
<fieldset><legend>Who is it for?</legend><div class="msg-opts">${radio('who', 'hm', 'The hiring manager', true)}${radio('who', 'recruiter', 'A recruiter')}${radio('who', 'peer', 'Someone on the team')}</div></fieldset>
<label for="msg-name">Their name <span class="muted">(optional)</span></label>
<input type="text" id="msg-name" name="name" maxlength="80" autocomplete="off">
<fieldset><legend>Where will you send it?</legend><div class="msg-opts">${radio('where', 'note', 'LinkedIn connection note', true)}${radio('where', 'message', 'LinkedIn message')}${radio('where', 'email', 'Email')}${radio('where', 'apply', 'Application email with your CV')}${radio('where', 'proposal', 'Job proposal (Upwork or a freelance site)')}</div>
<p class="note">A connection note can hold 300 letters at most. An application email is a short note to send with your CV and cover letter attached. A job proposal answers the questions in the posting, for sites like Upwork.</p></fieldset>
<label for="msg-note">Anything Claude should know? <span class="muted">(optional)</span></label>
<textarea id="msg-note" name="note" rows="2" maxlength="${MAX_NOTE}" placeholder="Say it or type it. For example: we met at a meetup in November"></textarea>
${speakControls('msg-note', { auto: false, submit: html`<button type="submit" class="btn btn-secondary">Write the message</button>` })}</form></details>`;
}

// The newest offer notes of this application that can still be read (replaced or cancelled ones are not).
function offerNotes(base, ctx, num) {
  const run = attempt(() => {
    const gone = createDecisions(join(ctx.dataDir, 'ui-state')).all();
    return ctx.runs?.list?.().find((r) => r.kind === 'offer-help' && r.status === 'done' && String(r.params?.n) === String(num) && gone[r.id] !== 'skipped' && ctx.runs.readFile(r.id, 'offer.json'));
  }).value;
  return run ? html`<p class="note">Claude's notes on your offer · <a href="${base}/offer/${run.id}">Open the offer notes</a></p>` : '';
}

// The result page name of each helper -> its run kind. The task card links Needs you and Done tasks with it.
export const CAREER_PAGES = HELPER_PAGES;

const day = (d) => { try { return longDate(d); } catch { return d; } };
const SAID = {
  'prep-saved': ['Interview prep saved. It is below, under Saved interview prep.', 'success'],
  'prep-cancelled': ['Nothing was saved.', 'info'],
  'message-done': ['Message closed. Nothing was saved.', 'info'],
  'message-cancelled': ['Message closed. Nothing was saved.', 'info'],
  'offer-done': ['Offer help closed. Nothing was saved.', 'info'],
  'offer-cancelled': ['Offer help closed. Nothing was saved.', 'info'],
};

// The newest waiting or working run of a kind for this application, or null.
export function activeRun(runs, kind, num) {
  return runs?.list?.().find((r) => r.kind === kind && ['queued', 'running'].includes(r.status) && String(r.params?.n) === String(num)) ?? null;
}

// The pieces of the card, so that the new job page can put them in two places. ctx = { csrf, runs, query, dataDir }.
export function claudeParts(row, ctx) {
  const c = csrfInput(ctx.csrf);
  const base = `/career/applications/${row.num}`;
  const q = ctx.query;
  const said = SAID[q?.get?.('did')];
  const setup = q?.get?.('claude') === 'setup' ? notice(html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>`, 'info') : '';
  const prep = attempt(() => readPrep(ctx.dataDir, row)).value;
  const running = activeRun(ctx.runs, 'interview-prep', row.num);
  const prepPart = running
    ? html`<p class="cc-running"><span class="tag tag-info">${running.status === 'queued' ? 'Waiting' : 'Working'}</span> Claude is preparing you for this interview. <a href="${base}/prep/${running.id}">Open</a></p>`
    : html`<form method="post" action="${base}/claude/prep" class="stack-form cc-form">${c}
<label for="cc-note">Anything Claude should know? <span class="muted">(optional: the round, who you meet)</span></label>
<textarea id="cc-note" name="note" rows="2" maxlength="${MAX_NOTE}" placeholder="Say it or type it. For example: second round with the team lead"></textarea>
${speakControls('cc-note', { submit: html`<button type="submit" class="btn btn-primary">Prepare for interview</button>` })}</form>`;
  return {
    c, base, said, setup, prepPart,
    offer: offerPart(base, c, ctx.runs, row), offerNotes: offerNotes(base, ctx, row.num), message: messagePart(base, c, ctx.runs, row.num),
    savedLine: prep?.saved ? html`<p class="note">Saved prep: ${day(prep.saved)} · <a href="#saved-prep">Open</a></p>` : '',
    privacy: html`<p class="note">Claude's program runs on ${sayHere('this computer')}. What it reads (this job's report, your CV, your profile and what you type or paste here) is sent to Anthropic to answer. Nothing goes to an employer. You decide what is saved.</p>`,
  };
}

// claudeCard(row, ctx): ctx = { csrf, runs, query, dataDir }.
export function claudeCard(row, ctx) {
  const { said, setup, prepPart, offer, offerNotes: notes, message, savedLine, privacy } = claudeParts(row, ctx);
  return html`<section class="card cc-card" id="claude" aria-labelledby="cc-title"><h2 id="cc-title">Claude can help with this application</h2>
${said ? notice(said[0], said[1]) : ''}${setup}${prepPart}
${offer}
${notes}
${message}
${savedLine}
${privacy}</section>${askedCard(ctx, 'career', row.num)}`;
}

// The "Saved interview prep" fold, open right after a save. Empty when there is no prep file.
export function savedPrepFold(row, ctx) {
  const r = attempt(() => readPrep(ctx.dataDir, row));
  if (r.error) return html`<p class="note">The saved interview prep is too big to show here.</p>`;
  if (!r.value) return '';
  const open = ctx.query?.get?.('did') === 'prep-saved';
  return html`<div id="saved-prep" class="card prep-saved-card">${details(`Saved interview prep${r.value.saved ? `, ${day(r.value.saved)}` : ''}`, html`<article class="md prep-saved">${renderMarkdown(r.value.text, { headingOffset: 1 })}</article>`, { open })}</div>`;
}
