// /sign-in/copilot/set-up, "Good to know first": what Copilot does with a person's text and what the sign in allows, read
// before the sign in. The sign in starts only from here (and from "Try again" and the box of a run that failed). The app
// answers "page not found" for it while Copilot is not in the registry.
import { html, badge } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { copilotSignInButton } from './sign-in-box.mjs';
import { SENT } from './codex-set-up.mjs';
import { STORED, UNTRIED } from './settings-copilot.mjs';

export async function render(ctx) {
  return {
    title: 'Set up Copilot',
    body: html`${pageHeader({ title: 'Set up Copilot' })}<section class="card"><p>${badge('Beta', 'warn')} ${UNTRIED}</p><h2>Good to know first</h2><ul class="facts">
<li>For each task, Ownbuddy sends GitHub <strong>your words and what that part needs</strong>:${SENT}</li>
<li>GitHub <strong>may use it to train AI models</strong>. GitHub says this for the Free, Pro and Pro+ plans, and its page does not say for Max. The switch for it is on github.com/settings/copilot/features.</li>
<li>GitHub may pass the text on to the company that runs the model.</li>
<li>Each task uses some of your Copilot plan. The free plan has a limit, and GitHub gives no number for it. Paid plans have credits. When they run out, Copilot stops until they are renewed. If you set a budget on GitHub for extra use, it can go on and <strong>cost money</strong>.</li>
<li><strong>Job hunt still needs Claude.</strong> So do photos, PDFs, web searches and the open chat.</li>
<li>Copilot cannot open your files or change anything.</li>
<li>Ownbuddy has its own sign in. Your own Copilot and your other GitHub sign ins are not used or changed.</li></ul>
<h2>What the sign in allows</h2><ul class="facts">
<li>GitHub will ask you to allow much more than Copilot: <strong>to read and change all your repositories, private ones too, your gists and your codespaces</strong>, and to read your profile and organisations.</li>
<li>The sign in is kept in a file that is <strong>not encrypted</strong>, on this Mac: <code>${STORED}</code>. It is not in the Mac keychain.</li>
<li><strong>Any program that runs as you can read that file and act on GitHub as you.</strong> Ownbuddy uses it only for Copilot.</li>
<li>Signing out here deletes the file, but does not withdraw the permission. To withdraw it, on github.com open Settings, Applications, Authorized OAuth Apps, GitHub Copilot CLI, and press Revoke. That may sign out your own Copilot too.</li>
<li>If this Mac is lost or infected, withdraw the permission at GitHub.</li>
<li>Nobody here has tried this with a real account. <strong>Do not use an account with work or important code.</strong></li></ul>
<p>You open GitHub’s page from here, and you sign in there. Ownbuddy never sees your password.</p><div class="ai-acts">${copilotSignInButton(ctx)}<a class="btn btn-quiet" href="/settings#ai">Not now</a></div></section>`,
  };
}
