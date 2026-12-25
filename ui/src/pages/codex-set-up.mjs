// /sign-in/codex/set-up, "Good to know first": what Codex does with a person's text, read before the sign in. The sign in
// starts only from here (and from "Try again" and the box of a run that failed). The app answers "page not found" for it
// while Codex is not in the registry.
import { html } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { codexSignInButton } from './sign-in-box.mjs';
import { betaBadge, TESTED_WITH, UNTRIED } from './settings-ai.mjs';

export async function render(ctx) {
  return {
    title: 'Set up Codex',
    body: html`${pageHeader({ title: 'Set up Codex' })}<section class="card"><p>${betaBadge()} ${UNTRIED}</p><h2>Good to know first</h2><ul class="facts">
<li>For each task, Ownbuddy sends OpenAI <strong>only the text that this task needs</strong>, such as one letter or one note.</li>
<li>OpenAI <strong>may use it to train its AI</strong>. You can switch that off in ChatGPT: Settings, Data controls, “Improve the model for everyone”.</li>
<li>Each task uses the Codex part of your ChatGPT plan. You need <strong>Plus or higher</strong>. Free and Go may not work.</li>
<li>Codex cannot open your files or change anything.</li></ul>
<p>${TESTED_WITH}</p>
<p>Your browser opens OpenAI’s page, and you sign in there. Ownbuddy never sees your password.</p><div class="ai-acts">${codexSignInButton(ctx)}<a class="btn btn-quiet" href="/settings#ai">Not now</a></div></section>`,
  };
}
