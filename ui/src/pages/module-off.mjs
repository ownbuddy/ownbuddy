// The note shown instead of a page whose module is turned off. Nothing is deleted; the link goes to Settings.
import { html } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { labelOf } from '../shell.mjs';

export function offPage(key) {
  const name = labelOf(key);
  return {
    status: 200,
    title: `${name} is turned off`,
    body: html`${pageHeader({ title: name })}<div class="notice notice-info safe" role="status"><p>${name} is turned off. <a href="/settings#m-${key}">Turn it on in Settings.</a></p></div><p class="note">Your files are still saved. Nothing was deleted.</p>`,
  };
}
