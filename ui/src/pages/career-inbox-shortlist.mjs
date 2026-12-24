// The shortlist part of the Inbox page. The Inbox page calls shortlistPanel(ctx) once (a slot below its filters)
// and shortlistAddForm(item, csrf) for the button in each open row. Both return safe HTML.
import { html, section, empty } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { plural } from '../text.mjs';
import { readInbox } from '../data/inbox.mjs';
import { readShortlist, scoreBatch, pendingInbox, MAX_SCORE } from '../data/shortlist.mjs';

const PATH = '/career/inbox';

const draftForm = (csrf, fields, label, cls = 'btn btn-sm btn-secondary') => html`<form method="post" action="/career/draft/shortlist" class="row-form">${csrfInput(csrf)}${fields.map(([n, v]) => html`<input type="hidden" name="${n}" value="${v}">`)}<button type="submit" class="${cls}">${label}</button></form>`;

// The "Add to shortlist" button of one inbox row (empty when the row has no web address).
export function shortlistAddForm(item, csrf, shortlisted = false) {
  if (!item?.url || !/^https?:\/\//i.test(item.url) || item.skipped || item.blocked) return '';
  if (shortlisted) return html`<span class="badge badge-neutral">On the shortlist</span>`;
  return draftForm(csrf, [['op', 'add'], ['line', String(item.line)]], 'Shortlist');
}

export function shortlistPanel(ctx) {
  const list = readShortlist(ctx.state);
  const inbox = readInbox(ctx.dataDir, ctx.today);
  const items = inbox.state === 'ok' ? inbox.items : [];
  const waiting = new Set(pendingInbox(items).map((i) => i.url));
  const batch = scoreBatch(list, items);
  return section('Shortlist', () => {
    if (list.length === 0) return empty('Nothing is shortlisted. Use Shortlist on a waiting job to pick it for scoring.');
    const rows = list.map((i) => html`<li class="shortlist-row"><span>${i.company || 'No company'}, ${i.role || 'No role'}${waiting.has(i.url) ? '' : html` <span class="badge badge-neutral">No longer waiting</span>`}</span>${draftForm(ctx.csrf, [['op', 'remove'], ['url', i.url]], 'Remove', 'btn btn-sm btn-quiet')}</li>`);
    const score = batch.length === 0 ? html`<p class="note">None of these jobs is waiting any more, so there is nothing to score.</p>`
      : html`<form method="post" action="/career/do/shortlist-score" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${PATH}"><button type="submit" class="btn btn-primary">Score ${batch.length}</button></form>${list.length > MAX_SCORE ? html`<p class="note">At most ${MAX_SCORE} are scored at a time.</p>` : ''}`;
    return html`<p class="note">${plural(list.length, 'job')} on the shortlist.</p><ul class="shortlist">${rows}</ul><div class="shortlist-actions">${score}${draftForm(ctx.csrf, [['op', 'clear']], 'Clear the shortlist', 'btn btn-sm btn-quiet')}</div>`;
  });
}
