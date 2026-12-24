// Lines an answer page adds under its heading: what the person asked, and that the thing it was about is gone.
import { html, mapHtml } from '../html.mjs';

export const youAsked = (words) => (words ? html`<p class="note private">You asked: “${words}”</p>` : '');
export const wasDeleted = (what) => html`<p class="note safe">This ${what} was deleted.</p>`;

// Puts a line under the page heading of a finished page, whatever state the page is in.
export const underHeader = (page, line) => (line ? { ...page, body: mapHtml(page.body, (s) => s.replace('</header>', () => `</header>${line.__html}`)) } : page);
