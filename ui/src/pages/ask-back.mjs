// "Claude asks back": when something is missing or unclear, Claude's result is a short question instead of a draft.
// The card shows the question, up to four tap-able answers (each one a submit button) and a box to type or speak the answer.
// Answering starts the same job again with the question and the answer added; nothing is saved until the person presses Save.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiWords, goesTo, writtenBy } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); // eslint-disable-line no-control-regex

// parseAsk(value) -> { ask, choices } from Claude's JSON object, or null when it asked nothing.
export function parseAsk(v) {
  if (!v || typeof v !== 'object' || typeof v.ask !== 'string') return null;
  const ask = clean(v.ask, 200);
  if (!ask) return null;
  const choices = Array.isArray(v.choices) ? v.choices.map((c) => clean(c, 60)).filter(Boolean).slice(0, 4) : [];
  return { ask, choices };
}

// The words the next run gets: the first words, then each question with its answer.
export const withAnswer = (text, ask, answer) => `${String(text ?? '').slice(0, 3000).replace(/"{3,}/g, '"')}\nClaude asked: ${clean(ask, 200)}\nThe person answered: ${clean(answer, 500).replace(/"{3,}/g, '"')}`;

const quiet = (action, c, label) => html`<form method="post" action="${action}">${c}<button type="submit" class="btn btn-quiet" name="stay" value="1">${label}</button></form>`;

// askBack(ctx, { ask, choices, action, said, cancel }): the card. action: where the answer is posted (field "answer").
// plain: the page title already says Claude asks. cancel: [action, label] for a "Cancel" form. said: the first words, shown so the person knows what it is about.
export function askBack(ctx, { ask, choices = [], action, said = '', cancel = null, id = 'ask-back', plain = false, ai = aiWords('claude'), keep = {}, timed = false }) {
  const c = html`${csrfInput(ctx.csrf)}${aiField(ai)}${Object.entries(keep).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}`;
  const sent = goesTo(ai).trim(); // where the answer goes, said before the first button that sends it
  return html`<section class="card ask-back" aria-labelledby="${id}-h">${plain ? '' : html`<p class="eyebrow">${ai.Name} asks</p>`}
<h2 id="${id}-h" class="ask-back-q">${ask}</h2>${said ? html`<p class="note">About: <span class="private">“${said}”</span></p>` : ''}${sent ? html`<p class="note">${sent}</p>` : ''}
${choices.length ? html`<form method="post" action="${action}" class="chip-row ask-back-chips">${c}${choices.map((x) => html`<button type="submit" name="answer" value="${x}" class="chip">${x}</button> `)}</form>` : ''}
<form method="post" action="${action}" class="stack-form">${c}
<label for="${id}">Or say or type your answer</label><input id="${id}" name="answer" type="text" maxlength="500" required autocomplete="off">
${speakControls(id, { submit: askButton('Answer'), ai, timed })}</form>
${cancel ? quiet(cancel[0], c, cancel[1]) : ''}
<p class="note">Nothing is saved until you press Save.</p>${writtenBy(ai)}</section>`;
}
