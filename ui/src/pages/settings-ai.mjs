// The AI card of the Settings page: which AI Ownbuddy uses, and the ones that are not ready. Words only: there is nothing to
// choose, no form and no link. When an AI can really be chosen, it leaves NOT_READY.
import { html, badge } from '../html.mjs';

export const NOT_READY = Object.freeze([
  ['Ollama', 'A free program that runs AI models on your own computer.'],
  ['Codex', 'An AI from OpenAI, the makers of ChatGPT.'],
  ['Copilot', 'An AI from GitHub, which is part of Microsoft.'],
  ['Gemini', 'An AI from Google.'],
]);

const row = (name, text, label, kind) => html`<li class="mod-row"><div class="mod-text"><strong>${name}</strong> ${badge(label, kind)}<p class="note">${text}</p></div></li>`;

export const aiCard = () => html`<section class="gr-settings" id="ai"><h2>AI</h2>
<p class="note">Ownbuddy works with Claude. The others are not ready yet, so you cannot choose them.</p>
<ul class="mod-list">${row('Claude', 'The AI that Ownbuddy uses for every task.', 'Works today', 'good')}${NOT_READY.map(([name, text]) => row(name, text, 'Under development', 'warn'))}</ul></section>`;
