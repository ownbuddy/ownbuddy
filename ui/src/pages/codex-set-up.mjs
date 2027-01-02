// /sign-in/codex/set-up, "Good to know first": what Codex does with a person's text, read before the sign in. The sign in
// starts only from here (and from "Try again" and the box of a run that failed). The app answers "page not found" for it
// while Codex is not in the registry.
import { html } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { codexSignInButton } from './sign-in-box.mjs';
import { betaBadge, TESTED_WITH, UNTRIED } from './settings-ai.mjs';

// What each part sends; the same for "Set up Copilot".
export const SENT = html`<ul>
<li>Friends &amp; family: every person you saved (up to 300), with name, relation, birthday and the start of their notes, for any question.</li>
<li>Expenses: your categories and their shop words, up to 13 months of totals per category, and the names of people you mention. For a friendly message, that person and what is open.</li>
<li>Notes: the notes and call transcripts of that topic.</li>
<li>Documents: one letter.</li>
<li>Study notes: your topic names, and the notes and questions of the topic you ask about.</li>
<li>Reminders: what you type.</li></ul>`;

export async function render(ctx) {
  return {
    title: 'Set up Codex',
    body: html`${pageHeader({ title: 'Set up Codex' })}<section class="card"><p>${betaBadge()} ${UNTRIED}</p><h2>Good to know first</h2><ul class="facts">
<li>For each task, Ownbuddy sends OpenAI <strong>your words and what that part needs</strong>:${SENT}</li>
<li>OpenAI <strong>may use it to train its AI</strong>. You can switch that off in ChatGPT: Settings, Data controls, “Improve the model for everyone”.</li>
<li>Each task uses the Codex part of your ChatGPT plan. You need <strong>Plus or higher</strong>. Free and Go may not work.</li>
<li>Codex cannot open your files or change anything.</li>
<li>Codex may ask you to sign in again from time to time, or stop working when it renews your sign in.</li></ul>
<p>${TESTED_WITH}</p>
<p>Your browser opens OpenAI’s page, and you sign in there. Ownbuddy never sees your password.</p><div class="ai-acts">${codexSignInButton(ctx)}<a class="btn btn-quiet" href="/settings#ai">Not now</a></div></section>`,
  };
}
