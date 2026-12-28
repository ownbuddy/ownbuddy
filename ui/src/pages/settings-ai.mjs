// The AI card of the Settings page: how each AI stands, and which one does which part. Codex and Copilot show only where they are in the
// registry (a Mac), Ollama everywhere. An AI is in the choice when it passed its test, or when it is saved there already.
// It reads files and the runs list only: drawing it starts no program. When an AI can really be chosen, it leaves NOT_READY.
import { html, raw, badge } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { labelOf } from '../shell.mjs';
import { AI_PARTS, codexState, savedChoice } from '../data/codex-state.mjs';
import { ollamaState } from '../data/ollama-state.mjs';
import { copilotState } from '../data/copilot-state.mjs';
import { copilotRow } from './settings-copilot.mjs';
import { aiWords } from '../ai-words.mjs';

export const NOT_READY = Object.freeze([
  ['Codex', 'An AI from OpenAI, the makers of ChatGPT.'],
  ['Copilot', 'An AI from GitHub, which is part of Microsoft.'],
  ['Gemini', 'An AI from Google.'],
]);
export const TESTED_WITH = 'Ownbuddy was tested with Codex 0.178.0 from Homebrew. Another version may be refused.';
export const UNTRIED = 'Not yet tried with a real ChatGPT account.';
export const NO_ANSWER = 'You are signed in, but Codex did not answer the test. Often this means that your ChatGPT plan does not include Codex. It is made for Plus and higher.';
export const OFFLINE = 'Codex could not reach the internet. Check the connection, then test again.';
export const betaBadge = () => badge('Beta', 'warn');

const row = (name, text, label, kind) => html`<li class="mod-row"><div class="mod-text"><strong>${name}</strong> ${badge(label, kind)}<p class="note">${text}</p></div></li>`;
const soon = (has) => NOT_READY.filter(([name]) => !has[name]).map(([name, text]) => row(name, text, 'Under development', 'warn'));

const SET_UP = '/sign-in/codex/set-up';
const link = (href, label, cls = 'btn-secondary') => html`<a class="btn ${cls}" href="${href}">${label}</a>`;
const test = (ctx, label, cls = 'btn-secondary') => html`<form method="post" action="/career/do/codex-check" class="row-form">${csrfInput(ctx.csrf)}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const acts = (...buttons) => html`<div class="ai-acts">${buttons}</div>`;
const command = (text) => html`<p><code>${text}</code></p>`;

// state -> [badge word, badge kind, what stands under the row]
const STATES = {
  testing: (ctx) => ['Testing', 'neutral', html`${raw('<meta http-equiv="refresh" content="3">')}<p role="status">Ownbuddy is testing Codex. This page checks by itself.</p>`],
  missing: () => ['Not installed', 'neutral', html`<p>Codex is a free program. Ownbuddy needs the version from Homebrew, a tool that installs programs on a Mac. If you have Homebrew, open Terminal and run:</p>${command('brew install --cask codex')}<p class="note">${TESTED_WITH}</p><p class="note">How to get Homebrew: open brew.sh in your browser.</p>${acts(link('/settings#ai', 'Check again'))}`],
  start: (ctx, s) => ['Not set up', 'neutral', html`${s.last === 'signed-out' ? html`<p>Codex is not signed in with your ChatGPT account.</p>` : ''}${acts(link(SET_UP, 'Set up Codex'))}`],
  untested: (ctx) => ['Not tested', 'neutral', html`<p>You are signed in. Test Codex once before you choose it.</p>${acts(test(ctx, 'Test Codex'))}`],
  ready: (ctx) => ['Signed in', 'good', acts(test(ctx, 'Test Codex'))],
  'no-answer': (ctx) => ['No answer', 'bad', html`<div class="notice notice-danger" role="status"><div><p>${NO_ANSWER}</p><p>Claude works as before.</p></div></div>${acts(test(ctx, 'Test again'), link(SET_UP, 'Sign in with another account', 'btn-quiet'))}`],
  offline: (ctx) => ['No internet', 'bad', html`<div class="notice notice-danger" role="status"><div><p>${OFFLINE}</p><p>Claude works as before.</p></div></div>${acts(test(ctx, 'Test again'))}`],
  stopped: (ctx) => ['Stopped', 'bad', html`<div class="notice notice-danger" role="status"><div><p><strong>Ownbuddy stopped Codex.</strong></p><p>Codex tried to use a tool, and it may only answer from the text. Its answer was thrown away, and nothing was changed.</p></div></div>${acts(test(ctx, 'Test again'))}`],
  old: (ctx) => ['Too old', 'bad', html`<p>This Codex is too old for Ownbuddy. Open Terminal and run:</p>${command('brew upgrade --cask codex')}${acts(test(ctx, 'Check again'))}`],
  new: (ctx) => ['Too new', 'bad', html`<p>This Codex is newer than Ownbuddy has tested, so it stays off for now. Update Ownbuddy, or use Claude.</p>${acts(link('#updates', 'Check for an Ownbuddy update'), test(ctx, 'Check again', 'btn-quiet'))}`],
  'no-lock': (ctx) => ['Off', 'bad', html`<p>Ownbuddy cannot make sure that Codex sees only the text for its task on this computer. So Codex stays off. Claude works as before.</p>${acts(test(ctx, 'Check again'))}`],
  refused: (ctx, s) => ['Off', 'bad', html`<p>${s.detail}</p>${acts(test(ctx, 'Check again'))}`],
};

const option = (value, label, now) => html`<option value="${value}"${value === now ? raw(' selected') : ''}>${label}</option>`;
const pick = (value, now, title, note) => html`<label class="pick"><input type="radio" name="ai" value="${value}"${now ? raw(' checked') : ''}> <strong>${title}</strong><span class="note">${note}</span></label>`;

// What an outside AI is sent for each part, in one paragraph, also with two of them.
const SENT = 'Friends & family, the people you saved (up to 300); Expenses, up to 13 months of totals per category; Notes, that topic’s notes and calls; Documents, one letter; Study notes and Reminders, what you type, and for Study notes the topic’s notes too.';
const CODEX_STOPS = 'Codex may ask you to sign in again from time to time, or stop working when it renews your sign in.';
const COPILOT_STOPS = 'Copilot stops when the limit of your plan is used up. Ownbuddy then says so, and you can use Claude for that task.';
const sends = (codex, copilot) => {
  const first = codex && copilot ? 'With Codex or Copilot, each part sends its maker, OpenAI or GitHub:' : codex ? 'With Codex, each part sends OpenAI:' : 'With Copilot, each part sends GitHub:';
  return [first, SENT, codex ? CODEX_STOPS : '', copilot ? COPILOT_STOPS : ''].filter(Boolean).join(' ');
};

// Three choices, and the one picked alone says what is saved. The selects are what "Choose for each part" means, so they
// show only while it is picked (life.css, no JavaScript needed).
function choice(ctx, saved, ids) {
  const has = (id) => ids.includes(id);
  const all = (id) => AI_PARTS.every((p) => saved.parts[p] === id);
  const now = !saved.understood ? '' : ['claude', 'codex', 'copilot', 'ollama'].find(all) ?? 'parts';
  const parts = AI_PARTS.map((p) => html`<label for="part-${p}">${labelOf(p)} <select id="part-${p}" name="part-${p}">${['claude', ...ids].map((id) => option(id, aiWords(id).name, saved.parts[p]))}</select></label>`);
  return html`<h3>Which AI does the work</h3>${saved.understood ? '' : html`<p class="notice notice-danger" role="status">Your saved choice could not be understood. Choose again and press Save.</p>`}
<form id="ai-form" method="post" action="/career/do/ai-set">${csrfInput(ctx.csrf)}
${pick('claude', now === 'claude', 'Claude for everything', 'As today.')}
${has('codex') ? pick('codex', now === 'codex', 'Codex, and Claude for Job hunt', 'Codex does Study notes, Notes, Documents, Reminders, Expenses and Friends & family. Their text goes to OpenAI. Job hunt stays with Claude for now.') : ''}
${has('copilot') ? pick('copilot', now === 'copilot', 'Copilot, and Claude for Job hunt', 'Copilot does Study notes, Notes, Documents, Reminders, Expenses and Friends & family. Their text goes to GitHub. Job hunt stays with Claude for now.') : ''}
${has('ollama') ? html`${pick('ollama', now === 'ollama', 'Ollama, and Claude for Job hunt', 'Ollama does Study notes, Notes, Documents, Reminders, Expenses and Friends & family. Their text goes only to Ollama on this computer. Job hunt stays with Claude for now.')}
` : ''}${pick('parts', now === 'parts', 'Choose for each part', 'Say for each part which AI does it. Job hunt stays with Claude for now.')}
<div class="parts">${parts}</div>
<p class="note">Web searches, photos, PDFs and the open chat always need Claude. Ownbuddy asks you first, and never changes to another AI by itself.</p>
${has('codex') || has('copilot') ? html`<p class="note">${sends(has('codex'), has('copilot'))}</p>
` : ''}${has('ollama') ? html`<p class="note">Ollama is slower than Claude and makes more mistakes. Check amounts and dates before you use them. Ollama has to be open while it works.</p>
` : ''}<button type="submit" class="btn btn-primary">Save</button></form><script src="/static/ai-choice.js" defer></script>`;
}

// The settings file stops the AI tasks: what is wrong, what the button does, and the button.
const trouble = (ctx) => (ctx.runs?.trouble?.() ? html`<div class="notice notice-danger" role="alert"><div><p><strong>Your settings file could not be read or understood.</strong> Ownbuddy does not know which AI you chose, so it sends nothing to any AI.</p>
<p>The button keeps the old file beside the new one, with “damaged” and the date in its name. Claude then does every task, and your other settings go back to normal.</p>
<form method="post" action="/career/do/ai-reset" class="row-form">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-primary">Use Claude for everything</button></form></div></div>` : '');

// What was just done: after Save, and after Test.
function said(ctx, saved, state, copilot) {
  const note = (inner) => html`<div class="notice notice-success" role="status"><div>${inner}</div></div>`;
  if (ctx.query?.get('codex') === 'test' && state === 'ready') return note(html`<p>Test passed. Codex answered.</p>`);
  if (ctx.query?.get('copilot') === 'test' && copilot === 'ready') return note(html`<p>Test passed. Copilot answered.</p>`);
  if (ctx.query?.get('saved') === 'fresh') return note(html`<p>Done. Claude does every task. The old settings file is kept in the ui-state folder.</p>`);
  if (ctx.query?.get('saved') !== 'ai') return '';
  const does = (id) => AI_PARTS.filter((p) => saved.parts[p] === id);
  const others = ['codex', 'copilot', 'ollama'].filter((id) => does(id).length);
  if (!others.length) return note(html`<p>Saved. Claude does everything again. Old answers from another AI keep its name.</p>`);
  const whole = others.length === 1 && does(others[0]).length === AI_PARTS.length;
  const words = whole ? `${aiWords(others[0]).name} now does everything except Job hunt.`
    : `${others.map((id) => `${aiWords(id).name} now does: ${does(id).map(labelOf).join(', ')}.`).join(' ')} Claude does the rest.`;
  const tryIt = saved.parts.letters !== 'claude' && ctx.modules?.letters !== false;
  const off = AI_PARTS.filter((p) => saved.parts[p] !== 'claude').every((p) => ctx.modules?.[p] === false);
  return note(html`<p>Saved. ${words}</p>${off ? html`<p>These parts are turned off now. Turn on the ones you want: <a href="#parts">Parts of Ownbuddy</a>.</p>` : ''}${tryIt ? acts(link('/letters', 'Try it with a letter')) : ''}`);
}

const ollamaBadge = (s) => (s.busy === 'testing' ? ['Testing', 'neutral'] : !s.usable ? (s.test.state === 'failed' || s.model ? ['Needs a look', 'bad'] : ['Not set up', 'neutral']) : ['Ready', 'good']);
function ollamaRow(s) {
  const [label, kind] = ollamaBadge(s);
  return html`<li class="mod-row ai-row"><div class="mod-text"><strong>Ollama</strong> ${betaBadge()} ${badge(label, kind)}<p class="note">A free program that runs an AI model on this computer. No account and no paid plan.${s.usable ? html` Model: ${s.model}.` : ''}</p>${s.gone ? html`<p>The model ${s.model} is not on this computer any more. Set up Ollama again.</p>` : ''}${acts(link('/settings/ollama', s.usable ? 'Change or test the model' : 'Set up Ollama'))}</div></li>`;
}

function codexRow(ctx, s) {
  const [label, kind, more] = STATES[s.state](ctx, s);
  return html`<li class="mod-row ai-row"><div class="mod-text"><strong>Codex</strong> ${betaBadge()} ${badge(label, kind)}<p class="note">An AI from OpenAI, the makers of ChatGPT. It needs ChatGPT Plus or higher. ${UNTRIED}</p>${more}</div></li>`;
}

export function aiCard(ctx) {
  const codex = ctx?.signIn?.hasCodex ? codexState(ctx) : null;
  const copilot = ctx?.signIn?.hasCopilot ? copilotState(ctx) : null;
  const ollama = ollamaState(ctx);
  const saved = savedChoice(ctx.dataDir);
  const inUse = (id) => AI_PARTS.some((p) => saved.parts[p] === id);
  const ids = [codex?.state === 'ready' || inUse('codex') ? 'codex' : '', copilot?.state === 'ready' || inUse('copilot') ? 'copilot' : '', ollama.usable || inUse('ollama') ? 'ollama' : ''].filter(Boolean);
  // The choice shows when an AI can be chosen, and whenever a choice is saved, so that there is always a way back.
  const form = ids.length || saved.set ? choice(ctx, saved, ids) : '';
  return html`${said(ctx, saved, codex?.state, copilot?.state)}<section class="gr-settings" id="ai"><h2>AI</h2>
<p class="note">Claude does every task unless you choose another AI here.</p>${trouble(ctx)}
${form}${form ? html`<h3>The AIs</h3>` : ''}<ul class="mod-list">${row('Claude', 'An AI from Anthropic. It can do every task.', 'Ready', 'good')}${codex ? codexRow(ctx, codex) : ''}${copilot ? copilotRow(ctx, copilot) : ''}${ollamaRow(ollama)}${soon({ Codex: !!codex, Copilot: !!copilot })}</ul></section>`;
}
