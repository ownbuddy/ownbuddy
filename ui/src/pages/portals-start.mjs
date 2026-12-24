// Shown wherever the job boards list is needed and does not exist yet: one button makes it from the target roles.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { careerFile } from '../files.mjs';

export const needsPortals = (dataDir) => !careerFile(dataDir, 'portals.yml');

export function portalsStartCard(ctx, back) {
  return html`<section class="card"><h2>First, make your job boards list</h2>
<p class="empty">There is no job boards list yet.</p>
<p>Ownbuddy looks for jobs at a list of companies. It can make a first list for you from your target roles and your place. You can change it any time.</p>
<form method="post" action="/career/do/portals-start" class="action-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${back}"><button type="submit" class="btn btn-primary">Make my list</button></form>
<p class="note">No target roles yet? <a href="/getting-ready">Add them in Getting ready</a> first.</p></section>`;
}
