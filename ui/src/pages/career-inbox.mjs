// Inbox page: the Pending lines of the career pipeline, with tabs, filters, sorting and paging. Read only.
import { plural } from '../text.mjs';
import { app, html, raw, section, tabs, sortHeader, pager, empty, tooBigNote } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader, initialsBadge } from '../components.mjs';
import { buildQuery, parseListQuery, matchesText, sortRows, paginate } from '../list.mjs';
import { csrfInput } from '../http.mjs';
import { readInbox, canAct, SENIORITY } from '../data/inbox.mjs';
import { readShortlist } from '../data/shortlist.mjs';
import { shortlistPanel, shortlistAddForm } from './career-inbox-shortlist.mjs';

const PATH = '/career/inbox';
const SORTS = ['company', 'role', 'location', 'age', 'source', 'note'];
const TABS = ['open', 'blocked', 'skipped', 'all'];
const FRESH = ['1', '3', '7', '14', '30'];
const TAB_LABELS = { open: 'Open', blocked: 'Needs your help', skipped: 'Skipped', all: 'All' };
const MAX_LOC = 100;

// Items still waiting for the founder: open plus needs-your-help. One definition for the Inbox page and the Pipeline.
export const waitingCount = (items) => items.filter((i) => !i.skipped).length;

const kind = (i) => (i.skipped ? 'skipped' : i.blocked ? 'blocked' : 'open');
const sourceOf = (i) => i.source ?? 'other';
const clean = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const option = (value, label, selected) => html`<option value="${value}"${selected ? raw(' selected') : ''}>${label}</option>`;

// Reads the page's own filters from the query. Unknown values are ignored with a short note.
export function readFilters(query, sources, notes) {
  const get = (n) => clean(query.get(n));
  let tab = get('tab');
  if (tab && !TABS.includes(tab)) { notes.push('That tab is not known, so Open is shown.'); tab = ''; }
  let fresh = get('fresh');
  if (fresh && fresh !== 'any' && !FRESH.includes(fresh)) { notes.push('That freshness choice is not known, so any age is shown.'); fresh = ''; }
  if (fresh === 'any') fresh = '';
  let source = get('source');
  if (source && !sources.includes(source)) { notes.push(app('That source is not in the inbox, so all sources are shown.')); source = ''; }
  let seniority = get('seniority');
  if (seniority && !SENIORITY.includes(seniority)) { notes.push('That seniority is not known, so all are shown.'); seniority = ''; }
  let loc = get('loc');
  if (loc.length > MAX_LOC) { loc = loc.slice(0, MAX_LOC); notes.push(`The location was cut to ${MAX_LOC} characters.`); }
  return { tab: tab || 'open', fresh, source, seniority, loc };
}

export function apply(items, f, q) {
  return items.filter((i) => {
    if (f.tab !== 'all' && kind(i) !== f.tab) return false;
    if (f.fresh && !(i.age !== null && i.age <= Number(f.fresh))) return false;
    if (f.source && sourceOf(i) !== f.source) return false;
    if (f.seniority && i.seniority !== f.seniority) return false;
    if (f.loc && !matchesText(f.loc, [i.location])) return false;
    return matchesText(q, [i.company, i.tag, i.role, i.url]);
  });
}

export const SORT_VALUE = {
  company: (i) => i.company, role: (i) => i.role, location: (i) => i.location,
  age: (i) => i.age, source: (i) => i.source ?? '', note: (i) => i.note,
};

export function form(query, f, parsed, sources) {
  const keep = ['sort', 'dir', 'size'].filter((n) => query.get(n)).map((n) => html`<input type="hidden" name="${n}" value="${query.get(n)}">`);
  return html`<form method="get" action="${PATH}" class="toolbar">
<input type="hidden" name="tab" value="${f.tab}">${keep}
<span class="pair"><label for="q">Search</label><input type="search" id="q" name="q" value="${parsed.q}" maxlength="100"></span>
<span class="pair"><label for="fresh">Freshness</label><select id="fresh" name="fresh" class="select-sm">${option('', 'Any age', !f.fresh)}${FRESH.map((d) => option(d, `Last ${plural(Number(d), 'day')}`, f.fresh === d))}</select></span>
<span class="pair"><label for="source">Source</label><select id="source" name="source" class="select-sm">${option('', 'All sources', !f.source)}${sources.map((s) => option(s, s, f.source === s))}</select></span>
<span class="pair"><label for="seniority">Seniority</label><select id="seniority" name="seniority" class="select-sm">${option('', 'Any', !f.seniority)}${SENIORITY.map((s) => option(s, s, f.seniority === s))}</select></span>
<span class="pair"><label for="loc">Location</label><input type="search" id="loc" name="loc" value="${f.loc}" maxlength="${MAX_LOC}"></span>
<button type="submit" class="btn btn-sm btn-secondary">Show</button>
</form>`;
}

export function ageText(i) {
  if (!i.date) return '';
  const when = i.age === null ? '' : i.age === 0 ? 'today' : `${plural(i.age, 'day')} ago`;
  return `${when ? `${when}, ` : ''}${i.posted ? 'posted' : 'first seen'} ${i.date}`;
}

export function actionForm(i, csrf) {
  if (!canAct(i)) return ''; // only a line that is exactly an address, listed once; the script finds lines by address
  const name = i.skipped ? 'inbox-restore' : 'inbox-skip';
  return html`<form method="post" action="/career/do/${name}" class="row-form">${csrfInput(csrf)}<input type="hidden" name="line" value="${i.line}"><input type="hidden" name="back" value="${PATH}"><button type="submit" class="btn btn-sm btn-secondary">${app(i.skipped ? 'Restore' : 'Skip')}</button></form>`;
}

function row(i, csrf, listed) {
  const name = i.company || 'No company';
  const link = i.link ? html`<a class="btn btn-sm btn-quiet" href="${i.link}" target="_blank" rel="noopener noreferrer">Open posting</a>` : '';
  const status = i.skipped ? html` <span class="badge badge-neutral">Skipped</span>` : i.blocked ? html` <span class="badge badge-warn">Needs your help</span>` : '';
  return [
    html`${initialsBadge(name)} ${name}${i.tag ? html` <span class="badge badge-neutral">${i.tag}</span>` : ''}${status}`,
    i.role, i.location, ageText(i), i.source ?? '', link, i.note, html`${actionForm(i, csrf)}${shortlistAddForm(i, csrf, listed.has(i.url))}`,
  ];
}

const NOWRAP = new Set(['Age', 'Source', 'Link']);

function listTable(cols, rows) {
  const head = cols.map(([label]) => html`<th>${label}</th>`);
  const labels = cols.map(([, l]) => l);
  return html`<div class="table-wrap list-card"><table class="stack">
<thead><tr>${head}</tr></thead>
<tbody>${rows.map((r) => html`<tr>${r.map((c, n) => html`<td data-label="${labels[n]}"${NOWRAP.has(labels[n]) ? raw(' class="nw"') : ''}>${c}</td>`)}</tr>`)}</tbody>
</table></div>`;
}

export async function render(ctx) {
  const query = ctx.query ?? new URLSearchParams();
  const inbox = readInbox(ctx.dataDir, ctx.today);
  const listed = new Set(readShortlist(ctx.state).map((x) => x.url));
  const waitingJobs = section('Waiting jobs', () => {
    if (inbox.state === 'too-big') return tooBigNote('pipeline.md');
    if (inbox.state === 'missing') return empty(html`Your inbox is empty. Jobs you add in <a href="/career/scan">Find jobs</a> wait here.`);
    const items = inbox.items;
    const sources = [...new Set(items.map(sourceOf))].sort();
    const notes = [];
    const parsed = parseListQuery(query, { sorts: SORTS, defaultSort: 'age', defaultDir: 'asc' });
    notes.push(...parsed.notes);
    const f = readFilters(query, sources, notes);
    const counts = { open: 0, blocked: 0, skipped: 0, all: items.length };
    for (const i of items) counts[kind(i)]++;
    const tabItems = TABS.map((t) => [t, TAB_LABELS[t], counts[t], `${PATH}${buildQuery(query, { tab: t === 'open' ? null : t, page: null })}`]);
    const found = apply(items, f, parsed.q);
    const sorted = sortRows(found, SORT_VALUE[parsed.sort], parsed.dir);
    const pg = paginate(sorted, parsed.page, parsed.size);
    const state = { sort: parsed.sort, dir: parsed.dir };
    const cols = [['Company', 'Company', 'company'], ['Role', 'Role', 'role'], ['Location', 'Location', 'location'],
      ['Age', 'Age or first seen', 'age'], ['Source', 'Source', 'source'], ['Link', 'Link', null], ['Note', 'Note', 'note'], ['Action', 'Action', null]]
      .map(([label, , key]) => [key ? sortHeader(label, key, state, query, PATH) : label, label]);
    const hidden = f.tab === 'all' || f.tab === 'skipped' ? 0 : counts.skipped;
    const counter = html`<p class="note">${hidden > 0 ? `${plural(hidden, 'skipped line')} hidden. See the Skipped tab.` : 'No skipped lines are hidden.'} ${found.length} of ${plural(items.length, 'line')} match.</p>`;
    const summary = inbox.summaries > 0 ? html`<p class="note">${plural(inbox.summaries, 'summary line')} in the file ${inbox.summaries === 1 ? 'was' : 'were'} skipped, because ${inbox.summaries === 1 ? 'it is' : 'they are'} not a job.</p>` : '';
    const history = inbox.historyTooBig ? html`<p class="note">The scan history file is too big to show (over 5 MB), so first seen dates are missing.</p>` : '';
    const emptyMsg = items.length === 0 ? app('The inbox is empty. New jobs from the scanner will show up here.') : 'No lines match. Try another tab or clear the filters.';
    const table = pg.total === 0 ? empty(emptyMsg) : listTable(cols, pg.items.map((i) => row(i, ctx.csrf, listed)));
    return html`${tabs(tabItems, f.tab)}${form(query, f, parsed, sources)}${notes.map((n) => html`<p class="note">${n}</p>`)}${counter}${summary}${history}${table}${pager(pg, query, PATH)}`;
  });
  const sub = inbox.state === 'ok' ? `${plural(waitingCount(inbox.items), 'job')} waiting` : '';
  const body = html`${waitingJobs}${shortlistPanel(ctx)}`;
  return careerPage(PATH, { next: trackerStep(ctx), title: app('Inbox'), header: pageHeader({ title: app('Inbox'), sub }), body });
}
