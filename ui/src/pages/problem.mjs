// The page after a form that was refused: what is wrong, and a way back to the form with everything that was typed.
// form-keep.js shows the "Go back" button and fills the form in again. Without JavaScript only the reason is shown.
import { html } from '../html.mjs';
import { reportHref } from '../page-type.mjs';
import { labelOf, moduleOf } from '../shell.mjs';
import { placeOf } from '../look/places.mjs';
import { placeFor } from './confirm.mjs';
import { MISSING as CLAUDE_GONE } from '../run/providers/claude-words.mjs';
import { AT_SETTINGS } from '../run/providers/copilot-words.mjs';
import { here } from '../phone/words.mjs';
import { CANNOT_LOCK, NOT_FOUND } from '../run/providers/codex.mjs';
import { CANNOT } from '../data/voice.mjs';

// The name a phone shows at the top: the place the form came from, told by the address it was sent to.
function placeName(address) {
  const path = String(address ?? '').split('?')[0];
  const action = /^\/career\/do\/([\w-]+)/.exec(path)?.[1];
  const at = action ? placeFor({ action }) : path;
  if (path.startsWith('/career')) return placeOf(at)?.label ?? 'Job hunt';
  return moduleOf(path) === 'home' ? 'Ownbuddy' : labelOf(moduleOf(path));
}

// The app's own refusals that name the computer: a phone is told "your Mac".
const NAMES_THE_MAC = [CLAUDE_GONE, ...AT_SETTINGS, CANNOT_LOCK, NOT_FOUND, CANNOT];

// Only for a form a person sent. Programs (fetch, tests) do not ask for text/html and still get the plain text.
export const wantsPage = (req, status, type) => req.method === 'POST' && status >= 400 && type.startsWith('text/plain')
  && /\btext\/html\b/.test(String(req.headers.accept ?? ''));

export function problemPage(status, message, address) {
  const mine = status >= 500;
  const typed = status === 400 || status === 413; // the form itself needs a change
  return {
    title: mine ? 'Something went wrong' : 'Please check this',
    place: placeName(address),
    body: html`<h1>${mine ? 'Something went wrong' : 'Please check this'}</h1>
<section class="card problem"><p role="alert">${mine ? (message && message !== 'Server error' ? message : 'Ownbuddy could not finish this. Check whether your change is there before you try again.') : NAMES_THE_MAC.includes(message) ? here(message) : message}</p>
<p><button type="button" class="btn btn-primary" data-go-back hidden>${typed ? 'Go back and fix it' : 'Go back'}</button></p>
${AT_SETTINGS.includes(message) ? html`<p><a href="/settings#ai">Choose Claude or look at Copilot in Settings</a></p>` : ''}
${message === CLAUDE_GONE ? html`<p><a href="/getting-ready">Open Getting ready</a></p>` : ''}
${mine ? html`<p><a href="${reportHref(address)}">Report a problem</a></p>` : ''}
${typed ? html`<p class="note">Nothing was saved.<span data-go-back-note hidden> What you typed is still there when you go back.</span></p>` : ''}</section>`,
  };
}
