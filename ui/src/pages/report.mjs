// Report a problem: three boxes, the technical details, a preview of the exact text, then GitHub's own page.
import { html, raw } from '../html.mjs';
import { pageHeader, buttonLink } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { PARTS } from '../report.mjs';
import { REPOSITORY } from '../../../scripts/update/update.mjs';

const HINT = { what: 'Needed. The first line becomes the title.', expected: 'Optional.', before: 'Optional.' };

const box = (typed, [key, question]) => html`<label for="r-${key}">${question}</label><p class="note" id="r-${key}-hint">${HINT[key]}</p>
<textarea id="r-${key}" name="${key}" rows="${key === 'what' ? '6' : '3'}" aria-describedby="r-${key}-hint"${key === 'what' ? raw(' required') : ''}>
${typed[key] ?? ''}</textarea>`;

const copy = (id, text) => html`<pre id="${id}" class="copy-value private">${text}</pre><p><button type="button" class="btn btn-secondary copy" data-copy="${id}" hidden>Copy the text</button></p>`;

const warning = (found, token) => html`<div class="warning" role="alert"><div><p><strong>Check this before you go on.</strong> Everyone can read it on GitHub. Your text seems to hold:</p>
<ul class="blist">${found.map(([kind, piece]) => html`<li><span>${kind}: <span class="private">${piece}</span></span></li>`)}</ul>
<p>Change it in the boxes above and press Show preview again.</p>
<p><button type="submit" form="report-form" class="btn btn-secondary" name="anyway" value="${token}">Keep it and show the link</button></p></div></div>`;

function preview({ report, found, token }) {
  const shown = html`<section class="card" id="preview"><h2>Preview</h2><p class="row-meta">Title</p><p class="private" id="report-title">${report.title}</p><p class="row-meta">Text</p>`;
  if (found.length) return html`${shown}<pre id="report-body" class="copy-value private">${report.body}</pre>${warning(found, token)}</section>`;
  const next = html`<p>${buttonLink(report.link, 'Open on GitHub', { kind: 'primary', newTab: true })}</p>
<p class="note">GitHub opens in a new tab with this text filled in. Opening the link gives this text to GitHub, and your browser history keeps it. Everyone can read it only after you press Submit there. If you do not want that, use Copy the text. No GitHub account? <a href="${new URL('/signup', REPOSITORY).href}" target="_blank" rel="noopener noreferrer">Create a free one</a>.</p>`;
  if (!report.cut) return html`${shown}${copy('report-body', report.body)}${next}</section>`;
  return html`${shown}<pre id="report-body" class="copy-value private">${report.body}</pre>
<p class="notice notice-info" role="note">Your text is too long for a link, so the link holds a shorter copy. Copy the text below to get all of it.</p>${next}<h2>Your whole text</h2>${copy('report-full', report.full)}</section>`;
}

export function reportPage({ csrf, typed = {}, page, list, include = true, result = null, error = '' }) {
  return {
    title: 'Report a problem',
    body: html`${pageHeader({ title: 'Report a problem', sub: 'Write what went wrong. Ownbuddy prepares the text, and you send it from GitHub yourself.' })}
<div class="notice" role="note"><p>Reports on GitHub can be read by everyone. Leave out names, companies, salaries and letters.</p></div>
${error ? html`<div class="notice notice-danger" role="alert"><p>${error}</p></div>` : ''}
<form method="post" action="/report#preview" id="report-form" class="stack-form">${csrfInput(csrf)}<input type="hidden" name="from" value="${page}"><input type="hidden" name="screen" value="">
${PARTS.map((p) => box(typed, p))}
<h2>Technical details</h2><ul class="blist">${list.map(([k, v]) => html`<li>${k}: ${v.replaceAll('`', '')}</li>`)}</ul>
<label class="pair"><input type="checkbox" name="details" value="1"${include ? raw(' checked') : ''}> Add these technical details</label>
<button type="submit" class="btn btn-primary">Show preview</button></form>
${result ? preview(result) : ''}
<script src="/static/report.js" defer></script>`,
  };
}
