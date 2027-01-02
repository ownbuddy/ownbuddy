// The two boxes that take an interview in one sentence: on a job's page (the job is known) and on Next up (the company
// is said). Today's Ask box without the ready-made buttons; it posts to /tasks/ask with { tab: 'interview', n }.
// Drawn only when Claude is set up, so without it every page is as before.
import { join } from 'node:path';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { resolveClaude } from '../run/claude.mjs';
import { onlyClaude } from '../ai-words.mjs';
import { speakControls } from './speak.mjs';

const ID = 'say-interview';

// Reads files on this Mac only. Interviews stay with Claude, whichever AI is chosen for the rest.
function ready(ctx) {
  if (!ctx.runs || !ctx.dataDir || ctx.runs.check?.('interview-draft')?.error) return false;
  return !!resolveClaude({ stateDir: join(ctx.dataDir, 'ui-state'), ...(ctx.claudeFind ?? {}) }).path; // claudeFind: tests only
}

// n: the job of the page. Without it the sentence has to name the company, and Ask is not the page's main button.
export function sayBox(ctx, { n } = {}) {
  if (!ready(ctx)) return '';
  const known = n !== undefined;
  const label = known ? 'Say or type the interview' : 'Say or type the interview, with the company';
  const example = known ? 'Tuesday at 3, second round, on Zoom' : 'Interview with Example Co on Tuesday at 3';
  const ask = html`<button type="submit" class="btn ${known ? 'btn-primary' : 'btn-secondary'} ask-send">Ask</button>`;
  return html`<section class="ask-box say-box">${ctx.query?.get?.('ask') === 'empty' ? notice('Please type what you want first.', 'info') : ''}
<form method="post" action="/tasks/ask" class="stack-form ask-form">${csrfInput(ctx.csrf)}<input type="hidden" name="tab" value="interview">${known ? html`<input type="hidden" name="n" value="${n}">` : ''}
<label for="${ID}">${label}</label>
<input id="${ID}" class="private" name="text" type="text" maxlength="1000" placeholder="${example}">
${speakControls(ID, { submit: ask, timed: true })}</form>
<p class="note">Claude only fills in a draft. Nothing is saved until you press Save.${onlyClaude(ctx) ? '' : ' Job hunt stays with Claude, so what you send goes to Anthropic.'}</p>
</section>`;
}

// The card on Next up.
export function sayCard(ctx) {
  const box = sayBox(ctx);
  return box ? html`<section class="card" id="add-interview"><h2>Add an interview</h2>${box}</section>` : '';
}
