// The Ask box: "Ask Claude to..." and up to 4 ready-made buttons. Posts to /tasks/ask with { tab, text, preset }.
import { askedCard } from './asked-card.mjs';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { ASK_ROUTES } from '../tasks/tasks.mjs';
import { speakControls, askButton } from './speak.mjs';

const NOTES = {
  claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>`,
  empty: 'Please type what you want first.',
  pick: 'Pick a tab first.',
};

// askBox(tab, ctx): ctx = { csrf, query }. A tab without a route shows nothing.
export function askBox(tab, ctx = {}) {
  const r = ASK_ROUTES[tab];
  if (!r) return '';
  const said = ctx.query?.get?.('ask');
  const id = `ask-${tab}`;
  return html`<section class="ask-box" aria-label="Ask Claude">
${said && Object.hasOwn(NOTES, said) ? notice(NOTES[said], 'info') : ''}
<form method="post" action="/tasks/ask" class="stack-form ask-form">${csrfInput(ctx.csrf)}<input type="hidden" name="tab" value="${tab}">
<label for="${id}">Ask Claude to...</label>
<input id="${id}" name="text" type="text" maxlength="1000" placeholder="remind me to call the dentist on Friday">
${speakControls(id, { submit: askButton('Ask') })}
<div class="chip-row">${r.presets.slice(0, 4).map((p) => html`<button type="submit" name="preset" value="${p.id}" class="chip">${p.label}</button>`)}</div></form>
<p class="note">Claude only writes a draft. Nothing changes until you say yes.</p>
</section>${askedCard(ctx, tab)}`;
}
