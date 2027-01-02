// Find jobs > Companies: "Find more companies like my best matches". Claude searches the web (the company-ideas run kind)
// with only the names and roles of the best scored applications. Each idea has an "Add to my company list" button: the
// confirmed action portals-add looks for the company's public job board and adds only that address to portals.yml.
// Nothing is added before the person confirms one company on the confirmation page.
import { signInBox } from './sign-in-box.mjs';
import { html, empty } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { readTracker } from '../data/tracker.mjs';
import { readPortalCompanies } from '../data/portals-read.mjs';
import { bestMatches, MIN_SCORE, ADDABLE } from '../run/run-kinds/company-ideas.mjs';
import { here } from '../phone/words.mjs';

const PATH = '/career/scan';

// The ideas of a finished run, or null.
export function readIdeasResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'ideas.json') ?? 'null');
    return Array.isArray(v?.ideas) ? v.ideas.filter((i) => i && typeof i.name === 'string' && i.name) : null;
  } catch { return null; }
}

function ideasList(ctx, runId) {
  const run = ctx.runs?.get?.(runId);
  if (!run || run.kind !== 'company-ideas') return empty('That run is not known.');
  if (run.status === 'queued' || run.status === 'running') {
    return html`<p role="status"><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> Claude is looking for companies. It takes a few minutes. You can follow it on the <a href="/career/runs/${run.id}">run page</a> or under Tasks.</p>`;
  }
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This search ended without a result. ${here(run.error || '')} Nothing was changed.</p>`);
  const ideas = readIdeasResult(ctx.runs, runId);
  if (!ideas?.length) return empty('The ideas of this search could not be read.');
  const inList = new Set(readPortalCompanies(ctx.dataDir).map((c) => String(c.name).toLowerCase()));
  const c = csrfInput(ctx.csrf);
  return html`<p class="note"><strong>Not verified.</strong> These companies come from an AI web search. Open each website and check before you add it.</p>
<h2 class="prep-h">Ideas from this search</h2>
<ul class="idea-list">${ideas.map((i) => html`<li class="card idea-card"><div class="card-head"><h3>${i.website ? html`<a href="${i.website}" target="_blank" rel="noopener noreferrer">${i.name}</a>` : i.name}</h3>${i.like ? html`<span class="tag">Like ${i.like}</span>` : ''}</div>
${i.why ? html`<p>${i.why}</p>` : ''}
${inList.has(i.name.toLowerCase()) ? html`<p class="note"><span class="badge badge-good">In your list</span></p>`
    : !ADDABLE.test(i.name) ? html`<p class="note">This name has letters the Add button cannot take yet. Add it by hand on the <a href="/career/portals">Portals page</a>.</p>`
    : html`<form method="post" action="/career/do/portals-add">${c}<input type="hidden" name="name" value="${i.name}"><input type="hidden" name="back" value="${PATH}?tab=companies&amp;run=${runId}"><button type="submit" class="btn btn-sm btn-secondary">Add to my company list<span class="sr-only">: ${i.name}</span></button></form>`}</li>`)}</ul>
<p class="note">Add looks for the company's public job board first and shows you what it found. You confirm on the next page.</p>`;
}

// companiesTab(ctx, query, { startForm, recentRuns }) -> the tab's body.
export function companiesTab(ctx, query, { startForm, recentRuns }) {
  const run = query.get('run');
  const best = bestMatches(readTracker(ctx.dataDir));
  const intro = html`<p>Claude searches the web for companies like your best matches and suggests up to 10 to watch. It uses your Claude plan, so it has a cost. It gets only the names and roles of your best matches, never your files.</p>`;
  const start = best.length
    ? html`<p class="note">Your best matches: <span class="private">${best.map((b) => b.company).join(', ')}</span>.</p>
${startForm(ctx.csrf, 'company-ideas', html`<div class="scan-wide"><label for="where">Where? (optional: a city, a country or remote)</label><input type="text" id="where" name="where" maxlength="100" placeholder="Say it or type it. For example: Berlin">${speakControls('where', { auto: false })}</div>`, 'Find more companies', 'You see the cost estimate and exactly what is sent on the next page.')}`
    : empty(`No best matches yet. An application needs a score of ${MIN_SCORE} or more first.`);
  return html`${intro}${start}
<p class="note">Love a company that has no open job for you? <a href="/career/pitch">Pitch yourself for a role it has not posted</a>.</p>
${recentRuns(ctx, 'company-ideas', 'companies', run)}
${run && RUN_ID_RE.test(run) ? ideasList(ctx, run) : ''}`;
}
