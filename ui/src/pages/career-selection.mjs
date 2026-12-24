// Selection page (GET /career/selection?n=1&n=2): the rows ticked on the Pipeline, with one form to set their status.
// Reading only. The form posts to /career/do/status, which leads to the confirmation page.
import { app, html, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink, initialsBadge, statusDot } from '../components.mjs';
import { appStatus } from '../look/words.mjs';
import { csrfInput } from '../http.mjs';
import { readTracker, STATUS_ORDER } from '../data/tracker.mjs';
import { BULK_CAP } from '../actions/status.mjs';

export async function render(ctx) {
  const rows = readTracker(ctx.dataDir) || [];
  const nums = [...new Set((ctx.query?.getAll('n') ?? []).filter((n) => /^\d{1,6}$/.test(n)).map(Number))];
  const picked = nums.map((n) => rows.find((r) => r.num === n && !r.dup)).filter(Boolean);
  const header = pageHeader({ title: 'Change status of selected', back: ['/career/applications', app('Pipeline')] });
  const page = (body) => careerPage('/career/applications', { title: 'Selection', header, body });
  const backLink = html`<p>${buttonLink('/career/applications', app('Back to Pipeline'), { kind: 'quiet' })}</p>`;
  if (nums.length > BULK_CAP) return page(html`${empty(`Too many rows. Choose at most ${BULK_CAP}.`)}${backLink}`);
  if (picked.length === 0) return page(html`${empty(app('No rows are selected. Tick rows on the Pipeline first.'))}${backLink}`);
  const form = html`<ul class="change-list">${picked.map((r) => html`<li>${initialsBadge(r.company)}<span>Row ${r.num}, ${r.company}, ${r.role} (now ${statusDot(r.status)})</span></li>`)}</ul>
<form method="post" action="/career/do/status" class="action-form">${csrfInput(ctx.csrf)}
${picked.map((r) => html`<input type="hidden" name="n" value="${r.num}">`)}<input type="hidden" name="back" value="/career/applications">
<label for="status">New status</label>
<select id="status" name="status">${STATUS_ORDER.map((s) => html`<option value="${s}">${appStatus(s)}</option>`)}</select>
<label for="note">Note (optional)</label>
<input type="text" id="note" name="note" maxlength="500">
<button type="submit" class="btn btn-primary">Review the change</button>
</form>
<p class="note">You will see a confirmation page before anything changes.</p>`;
  return page(ctx.look === 'route' ? html`<section class="card rp-change">${form}</section>` : form);
}
