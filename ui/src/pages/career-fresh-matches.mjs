// Fresh matches block on the Today page: roles earlier scans found in the last week that are not evaluated yet.
// Reads the scan history file only. Nothing is scanned here, so it costs nothing. Shows nothing when there are none.
// Each role has Evaluate (the quick evaluate form, confirmed on the next page) and, when a scan run of this app still holds
// the role, Add to pipeline for every one (the scan-inbox-add action: through the scan run that holds the role, or from the scan history).
import { join } from 'node:path';
import { app, html, section } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { plural } from '../text.mjs';
import { freshMatches } from '../data/fresh-matches.mjs';
import { readRunResults, knownKeys } from '../data/scan-data.mjs';
import { offerKey } from '../data/explore.mjs';
import { evaluateButtonForm } from './career-ai-forms.mjs';

const SHOWN = 5;
const SEE_ALL = '/career/scan?tab=fresh';
const BACK = '/career';

// Map of offer key to the id of the newest finished scan run that found it. Read only.
function runsHolding(ctx) {
  const found = new Map();
  const stateDir = join(ctx.dataDir, 'ui-state');
  for (const run of ctx.runs?.list() ?? []) {
    if (run.status !== 'done' || !['scan-free', 'scan-companies', 'ai-search'].includes(run.kind)) continue;
    const res = readRunResults(stateDir, run.id);
    for (const o of res?.offers ?? []) if (o?.url && !found.has(offerKey(o.url))) found.set(offerKey(o.url), run.id);
  }
  return found;
}

function card(o, ctx, held, known) {
  const runId = held.get(offerKey(o.url));
  // A role a scan run still holds is added through that run; every other fresh match is added from the scan history.
  const source = runId ? html`<input type="hidden" name="runId" value="${runId}">` : html`<input type="hidden" name="source" value="history">`;
  const add = known.has(offerKey(o.url)) ? ''
    : html`<form method="post" action="/career/do/scan-inbox-add" class="row-form">${csrfInput(ctx.csrf)}${source}<input type="hidden" name="back" value="${BACK}"><button type="submit" name="one" value="${o.url}" class="btn btn-sm btn-primary">Add to pipeline</button></form>`;
  return html`<li class="list-row"><div class="row-main"><p class="row-title"><a href="${o.url}" target="_blank" rel="noopener noreferrer">${o.title || 'Untitled role'}</a> <span class="muted">${o.company}</span></p><p class="row-meta">${[o.location, o.postedAt].filter(Boolean).join(' · ')}</p></div><div class="row-actions">${add}${evaluateButtonForm({ label: app('Evaluate'), csrf: ctx.csrf, back: BACK, url: o.url })}</div></li>`;
}

export function freshMatchesSection(ctx) {
  const r = freshMatches(ctx.dataDir, { days: 7, limit: SHOWN });
  if (r.state !== 'ok' || r.count === 0) return '';
  const held = runsHolding(ctx);
  const known = knownKeys(ctx.dataDir);
  return section(app('Fresh matches'), () => html`<p class="note">${plural(r.count, 'role')} found by scans in the last 7 days and not evaluated yet.</p>
<ul class="list-card">${r.offers.slice(0, SHOWN).map((o) => card(o, ctx, held, known))}</ul>
<p class="see-all"><a href="${SEE_ALL}">See all in Find jobs</a></p>`);
}
