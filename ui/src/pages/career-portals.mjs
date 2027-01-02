// Portals page: the companies and filter lists of portals.yml, the health check run, find a board run, and two
// confirmed changes (filters, one company's address). The page only reads (through the career script ui-read portals);
// every change goes through the confirmation page. No AI run here has a write tool.
import { portalsStartCard } from './portals-start.mjs';
import { routeSites } from './route/job-sites.mjs';
import { app, html, details, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

const PATH = '/career/portals';
const MAX_NAME = 80; // the longest company name the list takes (actions/portals.mjs)
const LABELS = [['positive', 'Title words to keep'], ['negative', 'Title words to skip'], ['allow', 'Places to allow'], ['block', 'Places to skip'], ['alwaysAllow', 'Places always allowed'], ['blockHard', 'Places never allowed']];
const STATUS_TEXT = { live: 'Answers', empty: 'Answers, no open roles', broken: 'Does not answer', skipped: 'Not checked' };
const STATUS_TAG = { live: 'tag-success', empty: 'tag-warning', broken: 'tag-danger', skipped: 'tag-neutral' };

async function readPortals(ctx) {
  const r = await readScript({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, key: 'uiRead', args: ['portals', '--json'] });
  if (!r.ok) return { error: 'The portal list could not be read right now.' };
  try {
    const j = JSON.parse(r.stdout);
    return j && j.ok !== false && Array.isArray(j.companies) ? j : { error: j?.error || 'The portal list could not be read.' };
  } catch { return { error: 'The portal list could not be read.' }; }
}

// The newest finished health check: { runId, at, byName } or null.
function lastHealth(ctx) {
  const run = (ctx.runs?.list?.() ?? []).find((r) => r.kind === 'portal-check' && r.status === 'done');
  if (!run) return null;
  const text = ctx.runs.readFile?.(run.id, 'health.json');
  if (!text) return null;
  try {
    const j = JSON.parse(text);
    return { runId: run.id, at: run.endedAt || run.createdAt, byName: new Map((j.companies ?? []).map((c) => [c.name, c])) };
  } catch { return null; }
}

const startForm = (ctx, kind, label, extra = '', cls = 'btn btn-secondary btn-sm') =>
  html`<form method="post" action="/career/do/run-start" class="row-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="back" value="/career/runs">${extra}<button type="submit" class="${cls}">${label}</button></form>`;

function companyRow(ctx, c, health, i) {
  const h = health?.byName.get(c.name);
  const status = h ? html`<span class="tag ${STATUS_TAG[h.status] ?? 'tag-neutral'}">${STATUS_TEXT[h.status] ?? h.status}</span> <span class="muted">${h.detail}</span>` : html`<span class="muted">${health ? 'Not in the last check' : 'Not checked yet'}</span>`;
  const find = startForm(ctx, 'portal-find', 'Find a board', html`<input type="hidden" name="name" value="${c.name}">`);
  const set = details('Set the address', html`<form method="post" action="/career/do/portals-set-url" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="name" value="${c.name}"><input type="hidden" name="back" value="${PATH}">
<label for="url-${i}">New careers address (https)</label><input type="url" id="url-${i}" name="url" required maxlength="500" value="${c.url}" autocomplete="off"><button type="submit" class="btn btn-secondary btn-sm">Review the change</button></form>`);
  return html`<tr><td data-label="Company">${c.name}${c.enabled ? '' : html` <span class="tag tag-neutral">off</span>`}</td><td data-label="Address">${c.host || html`<span class="muted">none</span>`}</td><td data-label="Health">${status}</td><td data-label="Fix">${find}${set}</td></tr>`;
}

function filtersForm(ctx, filters) {
  return html`<form method="post" action="/career/do/portals-filters" class="stack-form portal-filters">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${PATH}">
<p class="note">One entry per line. These decide which job titles and places the scan keeps. You see the before and after before anything is saved.</p>
<div class="filter-grid">${LABELS.map(([k, label]) => html`<div><label for="f-${k}">${label}</label><textarea id="f-${k}" name="${k}" rows="6" maxlength="6000">${(filters?.[k] ?? []).join('\n')}</textarea></div>`)}</div>
<button type="submit" class="btn btn-primary">Review the change</button></form>`;
}

const healthText = (health) => html`<p class="note">Asks each company's job board whether it answers. A board that stops answering is silently dropped from every scan.${health ? ` Last check: ${String(health.at).slice(0, 16).replace('T', ' ')}. ` : ' No check has run yet. '}${health ? html`<a href="/career/runs/${health.runId}">See the run</a>` : ''}</p>`;

const addForm = (ctx) => html`<form method="post" action="/career/do/portals-add-url" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${PATH}">
      <label for="add-name">Company name</label><input type="text" id="add-name" name="name" required maxlength="${ctx.look === 'route' ? 200 : 80}" autocomplete="off">${ctx.look === 'route' ? html`<p class="note">At most ${MAX_NAME} characters. A longer name is not cut: you are told, and nothing is added.</p>` : ''}
      <label for="add-url">Careers page address (starts with https)</label><input type="url" id="add-url" name="url" required maxlength="500" autocomplete="off"><button type="submit" class="btn btn-secondary">Review the change</button></form>`;

export async function render(ctx) {
  const data = await readPortals(ctx);
  const head = pageHeader({ title: app('Portals'), sub: app('The companies and filters the job scan uses') });
  if (data.error) return careerPage(PATH, { title: app('Portals'), next: trackerStep(ctx), header: head, body: html`<p class="warning">${app(data.error)}</p>${empty(app('No portals are shown, because the list is not available.'))}` });
  if (!data.configured) return careerPage(PATH, { title: app('Portals'), next: trackerStep(ctx), header: head, body: portalsStartCard(ctx, PATH) });
  const health = lastHealth(ctx);
  if (ctx.look === 'route') return careerPage(PATH, { title: app('Portals'), next: trackerStep(ctx), header: head, body: routeSites(ctx, data, health, { companyRow, startForm, addForm, filtersForm, healthText }) });
  const rows = data.companies.map((c, i) => companyRow(ctx, c, health, i));
  const body = html`
    <section class="section"><h2>Health check</h2>
      ${healthText(health)}
      ${startForm(ctx, 'portal-check', 'Check all job boards', '', 'btn btn-primary')}</section>
    <section class="section"><h2>Companies (${data.companies.length})</h2>
      ${rows.length ? html`<div class="table-wrap"><table class="stack"><thead><tr><th>Company</th><th>Address</th><th>Health</th><th>Fix</th></tr></thead><tbody>${rows}</tbody></table></div>` : html`<p class="empty">No company is listed in portals.yml yet.</p>`}</section>
    <section class="section"><h2>Add a company</h2>
      ${addForm(ctx)}</section>
    <section class="section"><h2>Filters</h2>${filtersForm(ctx, data.filters)}</section>`;
  return careerPage(PATH, { title: app('Portals'), next: trackerStep(ctx), header: head, body });
}
