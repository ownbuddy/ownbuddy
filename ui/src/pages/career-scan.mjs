// Find jobs page: tabs Free scan, AI search, Fresh and Scheduled. A scan or a search is a run (the Runs page shows it live);
// its results are listed here with a filter, a sort and a mark for roles already in the pipeline. Roles are added only by a button.
import { appLine } from '../look/words.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { signInBox } from './sign-in-box.mjs';
import { plural } from '../text.mjs';
import { app, html, raw, tabs, empty, pager, sortHeader, mapHtml } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { waitingStep } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { parseListQuery, matchesText, sortRows, paginate } from '../list.mjs';

import { readRunResults, knownKeys } from '../data/scan-data.mjs';
import { offerKey } from '../data/explore.mjs';
import { freshMatches as freshMatchesData } from '../data/fresh-matches.mjs';
import { scanFields } from './career-scan-fields.mjs';
import { needsPortals, portalsStartCard } from './portals-start.mjs';
import { speakControls } from './speak.mjs';
import { renderScheduled } from './career-scan-scheduled.mjs';
import { companiesTab } from './career-scan-companies.mjs';
import { join } from 'node:path';
import { here } from '../phone/words.mjs';

// For the Today page: freshMatches(dataDir, { days, limit }) -> { state, offers, count } (also in data/fresh-matches.mjs).
export const freshMatches = freshMatchesData;

const PATH = '/career/scan';
// The free tab holds two free searches: the companies on the person's list, and many public job boards.
const FREE = ['scan-companies', 'scan-free'];
const TABS = [['free', app('Free scan')], ['ai', 'AI search'], ['companies', 'Companies'], ['fresh', 'Fresh'], ['scheduled', 'Scheduled']];
// The new look: Automatic searches is a tab of Find jobs already, and "Fresh" must not sound like "Fresh for you".
const ROUTE_TABS = [...TABS.slice(0, 3), ['fresh', 'Earlier finds']];
// The new look on a phone: a found role is a card, so each cell says what it is. The classic table stays as it was.
const cell = (ctx, label) => (ctx.look === 'route' ? html` data-label="${label}"` : '');
const cards = (ctx, t) => (ctx.look === 'route' ? mapHtml(t, (s) => s.replaceAll('<table>', '<table class="stack scan-found">')) : t);
const SORTS = ['company', 'title', 'location', 'posted', 'source'];
const KINDS_OF = { free: FREE, ai: ['ai-search'] };
const STATUS_WORD = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' };

const opt = (value, label, on) => html`<option value="${value}"${on ? raw(' selected') : ''}>${label}</option>`;

function startForm(csrf, kind, fields, button, note, look = 'btn-primary') {
  return html`<form method="post" action="/career/do/run-start" class="scan-form">${csrfInput(csrf)}<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="back" value="${PATH}">
${fields}
<div class="scan-wide scan-actions"><button type="submit" class="btn ${look}">${button}</button><span class="note">${note}</span></div></form>`;
}

function recentRuns(ctx, kind, tab, current) {
  const runs = (ctx.runs?.list() ?? []).filter((r) => [kind].flat().includes(r.kind)).slice(0, 8);
  if (runs.length === 0) return html`<p class="empty">No runs yet.</p>`;
  return html`<h3>Recent runs</h3><ul>${runs.map((r) => html`<li><a href="${PATH}?tab=${tab}&amp;run=${r.id}#results"${r.id === current ? raw(' aria-current="page"') : ''}>${appLine(r.label || r.kind)}</a> <span class="badge badge-neutral">${STATUS_WORD[r.status] ?? r.status}</span> <a href="/career/runs/${r.id}">Run page</a></li>`)}</ul>`;
}

const SORT_VALUE = {
  company: (o) => o.company, title: (o) => o.title, location: (o) => o.location, posted: (o) => o.postedAt || '', source: (o) => o.ats,
};

function results(ctx, tab, runId, query) {
  const run = ctx.runs?.get(runId);
  if (!run || !KINDS_OF[tab].includes(run.kind)) return empty('That run is not known.');
  if (run.status === 'queued' || run.status === 'running') {
    return html`<p>This ${run.status === 'queued' ? 'run is waiting' : 'run is working'}. Its progress is on the <a href="/career/runs/${run.id}">run page</a>. Come back here when it is done.</p>`;
  }
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This run ended without a result (${STATUS_WORD[run.status] ?? run.status}). ${plainFiles(here(run.error ?? ''))} See the <a href="/career/runs/${run.id}">run page</a>.</p>`);
  const res = readRunResults(join(ctx.dataDir, 'ui-state'), runId);
  if (!res) return empty('The results of this run could not be read.');
  const known = knownKeys(ctx.dataDir);
  const parsed = parseListQuery(query, { sorts: SORTS, defaultSort: 'company', defaultDir: 'asc' });
  const onlyNew = query.get('new') === '1';
  const rows = res.offers.map((o) => ({ ...o, inPipeline: known.has(offerKey(o.url)) }));
  const found = rows.filter((o) => (!onlyNew || !o.inPipeline) && matchesText(parsed.q, [o.company, o.title, o.location, o.url]));
  const pg = paginate(sortRows(found, SORT_VALUE[parsed.sort], parsed.dir), parsed.page, parsed.size);
  const state = { sort: parsed.sort, dir: parsed.dir };
  const s = res.summary ?? {};
  const companies = run.kind === 'scan-companies';
  const facts = companies
    ? html`<p class="note">${plural(rows.length, 'job')} found at the ${plural(s.companies ?? 0, 'company', 'companies')} on your list.${s.total ? ` There were ${s.total} in all, so only a part is shown. Add title words to your list to see fewer and better ones.` : ''}${s.unreachable ? ` ${plural(s.unreachable, 'company', 'companies')} could not be reached.` : ''}${s.skipped ? ` ${plural(s.skipped, 'company', 'companies')} on your list ${s.skipped === 1 ? 'has' : 'have'} no job page this search can read.` : ''} Jobs already seen or already in your lists are left out.</p>`
    : tab === 'free'
    ? html`<p class="note">${plural(s.found ?? rows.length, 'role')} found${s.companiesScanned != null ? ` in ${plural(s.companiesScanned, 'company', 'companies')}` : ''}${s.unreachable ? `, ${plural(s.unreachable, 'job board')} could not be reached` : ''}.${s.capHit ? ' The limit per job board was reached, so some roles may be missing.' : ''}</p>`
    : html`<p class="note"><strong>Not verified.</strong> These roles come from an AI web search. Claude cannot confirm a posting is still open. Open each one and check before you apply.</p>`;
  const filter = html`<form method="get" action="${PATH}" class="toolbar"><input type="hidden" name="tab" value="${tab}"><input type="hidden" name="run" value="${runId}">
<label for="q">Filter</label><input type="search" id="q" name="q" value="${parsed.q}" maxlength="100">
<label><input type="checkbox" name="new" value="1"${onlyNew ? raw(' checked') : ''}> Hide roles already in the pipeline</label>
<button type="submit" class="btn btn-sm btn-secondary">Show</button><span class="toolbar-count">${found.length} of ${rows.length}</span></form>`;
  if (rows.length === 0 && s.words) return html`${facts}${empty(html`No jobs found. Title words used: ${s.words.join(', ') || 'none, every title counts'}. Places used: ${s.places?.join(', ') || 'any place'}. <a href="/career/portals">Change the words or places</a>${companies ? '' : ', or try more days or more job boards'}.`)}`;
  if (rows.length === 0) return html`${facts}${empty('No roles matched. Try more days, more job boards or fewer title words.')}`;
  const head = [['Company', 'company'], ['Role', 'title'], ['Place', 'location'], ['Posted', 'posted'], ['Source', 'source']];
  const body = pg.items.map((o) => html`<tr>
<td class="scan-pick"${o.inPipeline ? '' : cell(ctx, 'Choose')}>${o.inPipeline ? '' : html`<input type="checkbox" name="url" value="${o.url}" aria-label="Choose ${o.company}, ${o.title}">`}</td>
<td${cell(ctx, 'Company')}>${o.company}</td>
<td${cell(ctx, 'Role')}><a href="${o.url}" target="_blank" rel="noopener noreferrer">${o.title}</a>${o.verification ? html` <span class="badge badge-warn">Unverified</span>` : ''}${o.inPipeline ? html` <span class="badge badge-good">In pipeline</span>` : ''}${o.why ? html`<br><span class="note">${o.why}</span>` : ''}</td>
<td${cell(ctx, 'Place')}>${o.location}</td><td${cell(ctx, 'Posted')}>${o.postedAt || o.postedHint || ''}</td><td${cell(ctx, 'Source')}>${o.ats}</td>
<td>${o.inPipeline ? '' : html`<button type="submit" name="one" value="${o.url}" class="btn btn-sm btn-secondary">Add</button>`}</td></tr>`);
  // On a phone the table head is hidden, so the same sort links stand above the cards.
  const sorts = ctx.look === 'route' ? html`<p class="ci-sort scan-sort"><span>Sort by</span>${head.map(([l, k]) => sortHeader(l, k, state, query, PATH))}</p>` : '';
  return cards(ctx, html`${facts}${filter}${sorts}
<form method="post" action="/career/do/scan-inbox-add">${csrfInput(ctx.csrf)}<input type="hidden" name="runId" value="${runId}"><input type="hidden" name="back" value="${PATH}">
<div class="scan-actions"><button type="submit" class="btn btn-primary">Add chosen to the Inbox</button><button type="submit" name="all" value="1" class="btn btn-secondary">Add all that are not in the pipeline</button></div>
<div class="table-wrap list-card"><table><thead><tr><th><span class="sr-only">Choose</span></th>${head.map(([l, k]) => html`<th>${sortHeader(l, k, state, query, PATH)}</th>`)}<th><span class="sr-only">Add</span></th></tr></thead><tbody>${body}</tbody></table></div></form>
${pager(pg, query, PATH)}`);
}

// The jobs of one run, with a name to land on: on a phone they are far below the search forms.
const resultsOf = (run, draw) => (run && RUN_ID_RE.test(run) ? html`<div id="results" class="scan-results">${draw()}</div>` : '');

function freeTab(ctx, query) {
  const run = query.get('run');
  if (needsPortals(ctx.dataDir)) return html`${portalsStartCard(ctx, PATH)}${recentRuns(ctx, FREE, 'free', run)}${resultsOf(run, () => results(ctx, 'free', run, query))}`;
  return html`<section class="card"><h2>Search your companies</h2><p>Looks for jobs at the companies on your list. It is free: no AI and no tokens. It writes nothing until you press an Add button.</p>
${startForm(ctx.csrf, 'scan-companies', '', 'Search these companies', 'You confirm on the next page. This takes about a minute.')}</section>
<h2>Search more job boards</h2><p>Looks at the public job boards of many more companies. It is also free and uses no AI.</p>
${startForm(ctx.csrf, 'scan-free', scanFields(), app('Search more job boards'), 'You confirm on the next page. This can take a few minutes.', 'btn-secondary')}
${recentRuns(ctx, FREE, 'free', run)}
${resultsOf(run, () => results(ctx, 'free', run, query))}`;
}

function aiTab(ctx, query) {
  const run = query.get('run');
  const field = html`<div class="scan-wide"><label for="intent">What should Claude look for?</label><textarea id="intent" name="intent" rows="3" maxlength="1000" required placeholder="Say it or type it. For example: senior Python backend roles in Berlin or remote"></textarea>
${speakControls('intent')}</div>`;
  return html`<p>Claude Code searches the web for roles that fit your words. It uses your Claude plan, so it has a cost. It gets only the words you type here and none of your files. Every result is unverified.</p>
${startForm(ctx.csrf, 'ai-search', field, 'Start an AI search', 'You see the cost estimate and the exact command on the next page.')}
${recentRuns(ctx, 'ai-search', 'ai', run)}
${resultsOf(run, () => results(ctx, 'ai', run, query))}`;
}

function freshTab(ctx, query) {
  const days = [1, 3, 7, 14, 30].includes(Number(query.get('days'))) ? Number(query.get('days')) : 7;
  const r = freshMatchesData(ctx.dataDir, { days, limit: 200 });
  const picker = html`<form method="get" action="${PATH}" class="toolbar"><input type="hidden" name="tab" value="fresh"><label for="days">Found in the last</label><select id="days" name="days" class="select-sm">${[1, 3, 7, 14, 30].map((d) => opt(String(d), plural(d, 'day'), d === days))}</select><button type="submit" class="btn btn-sm btn-secondary">Show</button></form>`;
  if (r.state === 'too-big') return html`${picker}${empty('The scan history file is too big to read (over 5 MB).')}`;
  if (r.state === 'missing' || r.count === 0) return html`${picker}${empty(app('No fresh matches. Run a free scan, or wait for a scheduled scan.'))}`;
  const list = html`<p>Roles that earlier scans found and that you have not evaluated yet. Nothing is scanned here, so this costs nothing.</p>${picker}
<p class="note">${plural(r.count, 'role')}${r.count > r.offers.length ? `, the newest ${r.offers.length} shown` : ''}.</p>
<div class="table-wrap list-card"><table><thead><tr><th>Company</th><th>Role</th><th>Place</th><th>First seen</th></tr></thead><tbody>${r.offers.map((o) => html`<tr><td${cell(ctx, 'Company')}>${o.company}</td><td${cell(ctx, 'Role')}><a href="${o.url}" target="_blank" rel="noopener noreferrer">${o.title}</a></td><td${cell(ctx, 'Place')}>${o.location}</td><td${cell(ctx, 'First seen')}>${o.postedAt}</td></tr>`)}</tbody></table></div>`;
  return cards(ctx, list);
}

export async function render(ctx) {
  const query = ctx.query ?? new URLSearchParams();
  const tab = TABS.some(([k]) => k === query.get('tab')) ? query.get('tab') : 'free';
  const route = ctx.look === 'route';
  const nav = route && tab === 'scheduled' ? '' : tabs((route ? ROUTE_TABS : TABS).map(([k, l]) => [k, l, undefined, `${PATH}?tab=${k}`]), tab);
  let inner;
  if (tab === 'free') inner = freeTab(ctx, query);
  else if (tab === 'ai') inner = aiTab(ctx, query);
  else if (tab === 'companies' && needsPortals(ctx.dataDir)) inner = portalsStartCard(ctx, `${PATH}?tab=companies`);
  else if (tab === 'companies') inner = companiesTab(ctx, query, { startForm, recentRuns });
  else if (tab === 'fresh') inner = freshTab(ctx, query);
  else inner = await renderScheduled(ctx, query);
  return careerPage(PATH, { next: waitingStep(ctx), title: 'Find jobs', header: pageHeader({ title: 'Find jobs', sub: app('Look for new roles. Nothing is added to your Inbox until you press Add.') }), body: html`${nav}${inner}` });
}
