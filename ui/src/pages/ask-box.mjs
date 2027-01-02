// The Ask box: "Ask Claude to..." and up to 4 ready-made buttons. Posts to /tasks/ask with { tab, text, preset }.
import { askedCard } from './asked-card.mjs';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { ASK_ROUTES } from '../tasks/tasks.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiWords, aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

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
  const ai = tab === 'reminders' ? aiOfTask(ctx, 'reminder-draft') : aiWords('claude');
  return html`<section class="ask-box" aria-label="Ask ${ai.name}">
${said && Object.hasOwn(NOTES, said) ? notice(NOTES[said], 'info') : ''}
<form method="post" action="/tasks/ask" class="stack-form ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}<input type="hidden" name="tab" value="${tab}">
<label for="${id}">Ask ${ai.name} to...${betaBadge(ai)}</label>
<input id="${id}" name="text" type="text" maxlength="1000" placeholder="remind me to call the dentist on Friday">
${speakControls(id, { submit: askButton('Ask'), ai, timed: tab === 'reminders' })}
<div class="chip-row">${r.presets.slice(0, 4).map((p) => html`<button type="submit" name="preset" value="${p.id}" class="chip">${p.label}</button>`)}</div></form>
<p class="note">${ai.Name} only writes a draft. Nothing changes until you say yes.${goesTo(ai)}</p>
</section>${askedCard(ctx, tab)}`;
}
