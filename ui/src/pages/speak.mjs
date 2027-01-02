// Speak to Claude: the Speak button under every Ask Claude box, and the small Ask box at the top of an Add form that
// fills the form from what was said or typed. Pages without JavaScript keep typing: the Speak row is hidden until
// speak.js shows it. The recording uses this computer's microphone and is turned into text on this Mac.
import { CANNOT, FIRST_TIME, voiceState } from '../data/voice.mjs';
import { failedBox } from './codex-failed.mjs';
import { html, raw, icon } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { RUN_ID } from '../routes.mjs';
import { FILL_FORMS } from '../data/fill-forms.mjs';
import { aiWords, aiOfRun, aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';
import { here, sayHere, onPhone } from '../phone/words.mjs';

const RUN = new RegExp(`^${RUN_ID}$`);
const SCRIPT = raw('<script src="/static/speak.js" defer></script>');

// speakControls(target, { submit, file }): the one toolbar of an Ask box for the text field with id `target` (inside its
// form): Speak, an optional file or photo picker, "Send when I stop recording", and the box's own submit button pushed right.
// timed: the words name a time, so "um halb drei" is not turned into English (Whisper makes it half past three).
// Speak and the tick box stay hidden until speak.js shows them, so without JavaScript the toolbar is the picker and the button.
export function speakControls(target, { auto = true, label = 'Send when I stop recording', submit = '', file = '', ai = aiWords('claude'), timed = false } = {}) {
  const voice = voiceState(); // where voice cannot work, only the picker and the button are shown, with a plain sentence
  const off = voice.works ? '' : raw(' data-speak-off');
  const first = voice.works && !voice.downloaded ? html` data-speak-first="${here(FIRST_TIME)} Press OK to go on."` : '';
  return html`<div class="speak"${onPhone() ? raw(' data-speak-where="your Mac"') : ''} data-speak="${target}"${timed ? raw(' data-speak-timed') : ''}${ai.id === 'claude' ? '' : html` data-speak-ai="${ai.name}"`}${off}${first}><div class="ask-tools">
<button type="button" class="btn btn-secondary speak-btn" data-speak-act="start" aria-label="Speak: record your voice" hidden>${icon('mic')} <span data-speak-part="label">Speak</span></button>${file}
<label class="speak-auto" data-speak-part="auto" hidden><input type="checkbox" data-speak-act="auto"${auto ? html` checked` : ''}> ${label}</label>
<span class="ask-tools-gap"></span>${submit}</div>
<div class="speak-rec" data-speak-part="rec" hidden><span class="speak-dot" aria-hidden="true"></span><strong data-speak-part="clock">Recording 00:00</strong>
<button type="button" class="btn btn-primary btn-sm" data-speak-act="stop">Stop</button><button type="button" class="btn btn-quiet btn-sm" data-speak-act="cancel">Cancel</button></div>
<p class="speak-status safe" data-speak-part="status" role="status" aria-live="polite"></p>
<p class="note speak-hint" data-speak-part="hint" hidden>Speak in any language. ${sayHere('The sound stays on this computer and is turned into text here.')}</p>${voice.works ? '' : html`
<p class="note">${here(CANNOT)}</p>`}
</div>${SCRIPT}`;
}

// The usual primary submit button of an Ask box.
export const askButton = (label, ai = aiWords('claude')) => html`<button type="submit" class="btn btn-primary ask-send">${label ?? `Ask ${ai.name}`}</button>`;

const FILL_NOTES = { empty: 'Please say or type what to fill in first.', claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>` };

// fillBox(ctx, form, { topic }): the Ask box above an Add form. Posts to /speak/fill; the page comes back with ?fill=<run id>.
export function fillBox(ctx, form, { topic = '', placeholder = '', submit = 'Save' } = {}) {
  if (!Object.hasOwn(FILL_FORMS, form)) return '';
  const id = `fill-${form}`;
  const said = ctx.query?.get?.('fillsaid');
  const ai = FILL_FORMS[form].module === 'career' ? aiWords('claude') : aiOfTask(ctx, 'form-fill', { form });
  return html`<section class="card ask-box fill-box" aria-labelledby="${id}-h"><h2 id="${id}-h">Ask ${ai.name}${betaBadge(ai)}</h2>
<p class="note">Say it or type it. ${ai.Name} fills in the form below and marks what it filled. Nothing is saved until you press ${submit}.${goesTo(ai)}</p>
${said && Object.hasOwn(FILL_NOTES, said) ? notice(FILL_NOTES[said], 'info') : ''}
<form method="post" action="/speak/fill" class="stack-form">${csrfInput(ctx.csrf)}${aiField(ai)}<input type="hidden" name="form" value="${form}">${topic ? html`<input type="hidden" name="topic" value="${topic}">` : ''}
<label for="${id}" class="sr-only">Message to ${ai.name}</label><textarea id="${id}" name="text" rows="2" maxlength="1000" placeholder="Say it or type it.${placeholder ? ` For example: ${placeholder}` : ''}"></textarea>
${speakControls(id, { submit: askButton(undefined, ai), ai })}</form></section>`;
}

// fillState(ctx, form) -> { v, filled, note }: the values Claude found (when its run for this form is done), the names
// it filled, and the note to show above the form (working, filled, or could not fill). Nothing when there is no ?fill=.
export function fillState(ctx, form) {
  const none = { v: {}, filled: new Set(), note: '' };
  const id = ctx.query?.get?.('fill') ?? '';
  if (!RUN.test(id) || !ctx.runs?.get) return none;
  const run = ctx.runs.get(id);
  if (!run || run.kind !== 'form-fill' || run.params?.form !== form) return none;
  const words = String(run.params?.text ?? '').slice(0, 300).replace(/[.!?]+$/, '');
  const ai = aiOfRun(run);
  if (run.status === 'queued' || run.status === 'running') {
    return { ...none, note: html`<meta http-equiv="refresh" content="2"><div class="notice notice-info fill-note" role="status"><strong>${ai.Name} is filling in the form…</strong> From what you said: “${words}”. This page updates by itself.</div>` };
  }
  if (run.status !== 'done') return { ...none, note: failedBox(ctx, run, notice(html`${ai.Name} could not fill in the form${run.error ? html`: ${here(run.error)}` : '.'} Please fill it in yourself, or ask again.`, 'danger'), { retry: true }) };
  let v = {};
  try { v = JSON.parse(ctx.runs.readFile(id, 'fill.json') || '{}'); } catch { v = {}; }
  const fields = FILL_FORMS[form].fields;
  v = Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, x]) => Object.hasOwn(fields, k) && typeof x === 'string'));
  return {
    v, filled: Object.assign(new Set(Object.keys(v)), { ai }), // ai: who filled them, for the marks
    note: html`<div class="notice notice-info fill-note" role="status">${ai.Name} filled the form from what you said: “${words}”. The marked fields were filled. Check them, then save.${ai.beta ? ` Written by ${ai.name}, Beta.` : ''}</div>`,
  };
}

// The class and the small "Filled by Claude" mark for one field.
export const filledClass = (st, name) => (st.filled.has(name) ? ' is-filled' : '');
export const filledMark = (st, name) => (st.filled.has(name) ? html` <span class="fill-mark">Filled by ${(st.filled.ai ?? aiWords('claude')).name}</span>` : '');
