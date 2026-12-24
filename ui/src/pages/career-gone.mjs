// A prep sheet, message or offer notes of a job that was removed from the tracker: what was written stays readable.
// Read only, so no buttons.
import { html } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { readPrepResult, prepMarkdown } from './career-prep.mjs';
import { readMessageResult } from './career-message.mjs';
import { readOfferResult } from './career-offer.mjs';

const TITLE = { prep: 'Interview prep', message: 'Message draft', offer: 'Offer notes' };

function written(page, runs, id) {
  if (page === 'message') {
    const m = readMessageResult(runs, id);
    return m && html`${m.subject ? html`<p><strong>${m.subject}</strong></p>` : ''}<p class="prep-summary">${m.message}</p>`;
  }
  if (page === 'offer') {
    const o = readOfferResult(runs, id);
    return o && html`${o.summary ? html`<p class="prep-summary">${o.summary}</p>` : ''}<ul>${o.numbers.map((x) => html`<li>${x.what}: ${x.offer}</li>`)}${o.ask.map((a) => html`<li>${a}</li>`)}</ul>${o.message ? html`<p>${o.message}</p>` : ''}`;
  }
  const p = readPrepResult(runs, id);
  if (!p) return null;
  const all = (list) => new Set((list ?? []).map((_, i) => String(i)));
  return html`<div class="md">${renderMarkdown(prepMarkdown(p, { q: all(p.questions), s: all(p.stories), a: all(p.ask), f: all(p.flags) }) || p.summary, { headingOffset: 2 })}</div>`;
}

export function renderGoneJob(ctx, page, run) {
  const body = written(page, ctx.runs, run.id);
  return { title: TITLE[page], body: html`${pageHeader({ title: TITLE[page], back: ['/career/applications', 'Pipeline'] })}<p class="note">This job is no longer in your Pipeline.</p>${body ? html`<section class="card prep-card private">${body}</section>` : html`<p class="empty">Claude did not finish this one, so there is nothing to show.</p>`}` };
}
