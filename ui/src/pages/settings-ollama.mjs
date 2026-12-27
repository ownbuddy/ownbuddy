// Set up Ollama (/settings/ollama): get it, pick a model, test it. Drawing the page asks Ollama nothing: it reads what the
// last press found (data/ollama-state.mjs). The buttons are the direct actions ollama-look and ollama-check.
import { totalmem } from 'node:os';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { ollamaState, suggestion, tooBig } from '../data/ollama-state.mjs';
import { AI_PARTS } from '../data/codex-state.mjs';
import { betaBadge } from './settings-ai.mjs';

const TITLE = 'Set up Ollama';
const GB = 1e9; // as Ollama itself counts the size of a model
export const sizeOf = (bytes) => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

const link = (href, label, cls = 'btn-secondary') => html`<a class="btn ${cls}" href="${href}">${label}</a>`;
const lookForm = (ctx, label, cls) => html`<form method="post" action="/career/do/ollama-look" class="row-form">${csrfInput(ctx.csrf)}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const danger = (...lines) => html`<div class="notice notice-danger" role="alert"><div>${lines.map((l) => html`<p>${l}</p>`)}</div></div>`;
const refresh = raw('<meta http-equiv="refresh" content="3">');

const KNOW = html`<section class="card"><h2>Good to know first</h2><ul>
<li>Ollama is a free program. It runs an AI model on this computer. You need no account and no paid plan.</li>
<li>What you write goes only to Ollama on this computer. Ownbuddy refuses models that run somewhere else.</li>
<li>It does Study notes, Notes, Documents, Reminders, Expenses and Friends &amp; family. Job hunt, photos, PDFs, web searches and the open chat need Claude.</li>
<li>It is slower than Claude. An answer can take a few minutes.</li>
<li>It makes more mistakes than Claude. Check amounts and dates before you use them.</li>
</ul></section>`;

// What the last look found, when it was not a list of models.
const LOOKED = {
  '': () => '',
  found: () => '',
  empty: () => '',
  closed: () => danger('Ollama is not open on this computer. Open Ollama, then look again.'),
  old: () => danger('Your Ollama is too old for Ownbuddy. Update Ollama, then look again.'),
  failed: () => danger('Ownbuddy could not ask Ollama. Close Ollama, open it again, then look again.'),
};

function stepGet(ctx, s) {
  const there = s.look === 'found' || s.look === 'empty';
  return html`<section class="card"><h2>1. Get Ollama</h2>${there ? html`<p>Ownbuddy found Ollama on this computer.</p>`
    : html`<p>Open ollama.com in your browser and download Ollama. Install it, then open it.</p>`}${LOOKED[s.look]()}
${s.busy === 'looking' ? html`${refresh}<p role="status">Ownbuddy is looking for Ollama. This page checks by itself.</p>`
    : s.busy ? '' : html`<div class="ai-acts">${lookForm(ctx, s.look ? 'Look again' : 'Look for Ollama', there ? 'btn-secondary' : 'btn-primary')}</div>`}</section>`;
}

const goneNote = (s) => (s.gone ? danger(html`<strong>${s.model}</strong> is not on this computer any more. ${s.models.length ? 'Choose and test another model, or download it again.' : 'To go on with Ollama, get a model again.'}`) : '');

function howToGet(memory) {
  const m = suggestion(memory);
  return html`<p>This model fits the memory of this computer. It is a download of about ${m.size}.</p>
<ol><li>Open the Ollama app.</li><li>Open the list of models beside the message box, and search for <strong>${m.name}</strong>.</li><li>Choose it and send a short message, such as hello. Ollama then downloads it.</li><li>When Ollama answers, come back here and press Look again.</li></ol>
<p class="note">No Ollama app, or do you prefer a command? Open Terminal, or PowerShell on Windows, and run <code>ollama pull ${m.name}</code>.</p>`;
}

function stepModel(ctx, s, memory) {
  if (!['found', 'empty'].includes(s.look)) return html`<section class="card"><h2>2. Choose and test a model</h2><p class="note">A model is the part of Ollama that reads and writes. This step opens when Ownbuddy has found Ollama.</p></section>`;
  if (!s.models.length) return html`<section class="card"><h2>2. Choose and test a model</h2><p>There is no model on this computer yet that Ownbuddy can use. Models that run on Ollama’s own computers do not count: Ownbuddy never sends your text there.</p>${goneNote(s)}${howToGet(memory)}</section>`;
  if (s.busy === 'testing') return html`<section class="card"><h2>2. Choose and test a model</h2>${refresh}<p role="status">Ownbuddy is testing the model with a small made-up bill. The first time can take a few minutes. This page checks by itself.</p>${s.runId ? html`<form method="post" action="/tasks/cancel/${s.runId}">${csrfInput(ctx.csrf)}<input type="hidden" name="stay" value="1"><button type="submit" class="btn btn-quiet">Stop</button></form>` : ''}</section>`;
  const fits = s.models.filter((m) => !tooBig(m.size, memory));
  const has = (name) => s.models.some((m) => m.name === name);
  const first = has(s.test.model) ? s.test.model : has(s.model) ? s.model : (fits.at(-1) ?? s.models[0]).name; // the biggest that fits
  const rows = s.models.map((m) => html`<label class="pick"><input type="radio" name="model" value="${m.name}"${m.name === first ? raw(' checked') : ''}> <strong>${m.name}</strong><span class="note">${sizeOf(m.size)}.${m.name === s.model ? ' Passed the test. Ownbuddy uses this one.' : ''}${tooBig(m.size, memory) ? ' This may be too big for the memory of this computer.' : ''}</span></label>`);
  return html`<section class="card"><h2>2. Choose and test a model</h2><p>Ownbuddy tests the model with a small made-up bill. A bigger model makes fewer mistakes, and is slower.</p>
${goneNote(s)}${s.test.state === 'failed' ? danger(html`<strong>${s.test.model}</strong> did not pass the test.`, s.test.detail) : ''}
<form method="post" action="/career/do/ollama-check">${csrfInput(ctx.csrf)}${rows}<div class="ai-acts"><button type="submit" class="btn ${s.usable && s.test.state !== 'failed' ? 'btn-secondary' : 'btn-primary'}">Test and use this model</button></div></form>
<details class="fold"><summary>Get another model</summary>${howToGet(memory)}</details></section>`;
}

// A new copy starts with Job hunt alone, and that part needs Claude.
const NO_PARTS = html`<p>All the parts that Ollama can do are turned off now. Turn on the ones you want: <a href="/settings#parts">Parts of Ownbuddy</a>.</p>`;
const stepChoose = (ctx, s) => (s.usable && !s.busy ? html`<section class="card"><h2>3. Choose what Ollama does</h2><div class="notice notice-success" role="status"><div><p><strong>${s.model}</strong> passed the test.</p></div></div>
<p>Claude does every task until you choose Ollama in Settings.</p>${AI_PARTS.every((p) => ctx.modules?.[p] === false) ? NO_PARTS : ''}<div class="ai-acts">${link('/settings#ai', 'Choose what Ollama does', 'btn-primary')}</div></section>` : '');

export async function render(ctx) {
  const s = ollamaState(ctx);
  const memory = ctx.memory ?? totalmem();
  return {
    title: TITLE,
    body: html`${pageHeader({ title: TITLE })}<p>${betaBadge()} <a href="/settings#ai">Back to Settings</a></p>${KNOW}${stepGet(ctx, s)}${stepModel(ctx, s, memory)}${stepChoose(ctx, s)}`,
  };
}
