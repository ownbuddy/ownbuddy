// A placeholder page for a Career route whose wave is not built yet. The wave replaces the page file that uses this.
import { html } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader } from '../components.mjs';

export function stubPage(title, current, sub = 'This page is not built yet.') {
  return async () => careerPage(current, { title, header: pageHeader({ title, sub }), body: html`<p class="empty">Coming soon.</p>` });
}
