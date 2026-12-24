// Pipeline page (route /career/applications): status tabs, search, score filter, sort, paging.
// Filters and Compare are GET forms. Each row has a small POST form (outside the table, linked by the form
// attribute) that goes to the confirmation page. No JavaScript. The posting link comes from the tracker row when it has
// one, else from the report, and only for the rows on the current page.
import { html, name, raw, icon, empty, tabs, sortHeader, pager } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, initialsBadge, scoreBadge, statusDot } from '../components.mjs';
import { attempt } from '../files.mjs';
import { plural } from '../text.mjs';
import { paginate, buildQuery } from '../list.mjs';
import { warningNotes } from './career.mjs';
import { readTracker, statusList, numberWarnings, STATUS_ORDER } from '../data/tracker.mjs';
import { readInbox } from '../data/inbox.mjs';
import { waitingCount } from './career-inbox.mjs';
import { postingUrl } from '../data/posting-url.mjs';
import { hasAnyPdf } from '../data/pdfs.mjs';
import { csrfInput } from '../http.mjs';
import { nextStepCard, bestUnapplied } from '../next-step.mjs';
import { quickEvaluateForm } from './career-ai-forms.mjs';
import { readPipelineQuery, pipelineRows, defaultDir } from '../data/csv-export.mjs';

const PATH = '/career/applications';
const MIN_CHOICES = ['3.0', '3.5', '4.0', '4.5'];
const TAB_STATUSES = STATUS_ORDER.filter((s) => s !== 'Speculative');

function option(value, label, selected) {
  return html`<option value="${value}"${selected ? raw(' selected') : ''}>${label}</option>`;
}

function hidden(f, skip = []) {
  return ['status', 'sort', 'dir', 'size'].concat(['q', 'min']).filter((k) => !skip.includes(k))
    .map((k) => html`<input type="hidden" name="${k}" value="${f[k]}">`);
}

// Search sits in the page header; the score filter sits in the toolbar. Each form keeps the other's value.
function searchForm(f) {
  return html`<form method="get" action="${PATH}" class="search" role="search"><label for="q" class="visually-hidden">Search</label>${icon('search')}<input type="search" id="q" name="q" value="${f.q}" maxlength="100" placeholder="Search company or role">${hidden(f, ['q'])}</form>`;
}

function filterForm(f) {
  return html`<form method="get" action="${PATH}" class="filters toolbar"><label for="min">Score</label>
<select id="min" name="min">${option('', 'Any score', !f.min)}${MIN_CHOICES.map((m) => option(m, `${m} or more`, m === f.min))}</select>
${hidden(f, ['min'])}<button type="submit" class="btn btn-secondary btn-sm">Show</button></form>`;
}

const canChange = (r) => r.num !== null && !r.dup;

function rowForm(r) {
  if (!canChange(r)) return '';
  const id = `st-${r.num}`;
  return html`<select name="status" form="${id}" aria-label="New status for application ${r.num}">${STATUS_ORDER.map((s) => option(s, s, s === r.status))}</select> <button type="submit" form="${id}" class="btn btn-secondary btn-sm">Change</button>`;
}

// One small POST form per row, kept outside the Compare form (forms cannot be nested).
function rowForms(items, csrf) {
  return items.filter(canChange).map((r) => html`<form id="st-${r.num}" method="post" action="/career/do/status" class="row-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${r.num}"><input type="hidden" name="back" value="${PATH}"></form>`);
}

export async function render(ctx) {
  const rows = readTracker(ctx.dataDir);
  const header = (sub, actions) => pageHeader({ title: 'Pipeline', sub, actions });
  if (rows === null) return careerPage(PATH, { title: 'Pipeline', header: header(''), body: empty('No applications yet. Score a job on the Today tab and save it, and it shows here.') });
  const params = ctx.query ?? new URLSearchParams();
  const query = readPipelineQuery(params, rows);
  const notes = [...query.notes];
  const hasPdf = (r) => hasAnyPdf(ctx.dataDir, r, rows);
  const found = pipelineRows(rows, query, { hasPdf: query.sort === 'pdf' ? hasPdf : undefined });
  const info = paginate(found, query.page, query.size);
  if (info.clamped) notes.push('That page is past the end, so the last page is shown.');
  const status = query.status;
  const min = query.min === null ? '' : query.min.toFixed(1);
  const link = { q: query.q, status, min, sort: query.sort === 'num' ? '' : query.sort, dir: query.dir === defaultDir(query.sort) ? '' : query.dir, size: query.size === 50 ? '' : query.size };
  const state = { sort: query.sort, dir: query.dir };

  const counts = new Map();
  for (const r of rows) counts.set(r.status.toLowerCase(), (counts.get(r.status.toLowerCase()) ?? 0) + 1);
  const tabStatuses = [...TAB_STATUSES, ...statusList(rows).filter((s) => !TAB_STATUSES.includes(s) && s !== 'Speculative')];
  if (counts.has('speculative')) tabStatuses.splice(1, 0, 'Speculative');
  const inbox = attempt(() => readInbox(ctx.dataDir, ctx.today));
  const inboxCount = inbox.error ? null : waitingCount(inbox.value.items);
  const tabItems = [
    ['ALL', 'All', rows.length, `${PATH}${buildQuery(link, { status: null })}`],
    ...tabStatuses.map((s) => [s, s, counts.get(s.toLowerCase()) ?? 0, `${PATH}${buildQuery(link, { status: s })}`]),
    ['INBOX', 'Inbox', inboxCount, '/career/inbox'],
  ];
  const csv = `${PATH}.csv${buildQuery(link, { size: null })}`;
  const f = { q: query.q, min, status, sort: link.sort, dir: link.dir, size: link.size };
  const actions = html`${searchForm(f)}<a class="btn btn-secondary" href="${csv}">${icon('download')} Download CSV</a>`;

  const sort = (label, k) => sortHeader(label, k, state, link, PATH);
  const head = html`<tr><th class="c-check"><span class="visually-hidden">Select</span><input type="checkbox" class="select-all" aria-label="Select all rows on this page" hidden></th>
<th class="c-company">${sort('Company', 'company')} <span class="sort-sep">and</span> ${sort('role', 'role')} <span class="sort-sep">·</span> ${sort('#', 'num')}</th>
<th class="c-status">${sort('Status', 'status')}</th><th class="c-score">${sort('Score', 'score')}</th><th class="c-date">${sort('Added', 'date')}</th>
<th class="c-files">Files ${sort('PDF', 'pdf')} ${sort('Report', 'report')}</th><th class="c-act">Change status</th></tr>`;
  const trs = info.items.map((r) => {
    const url = postingUrl(ctx.dataDir, r);
    const href = r.num === null || r.dup ? null : `/career/applications/${r.num}`;
    const pick = canChange(r) ? html`<input type="checkbox" class="pick" name="n" value="${r.num}" aria-label="Select ${r.company}, application ${r.num}">` : '';
    const inner = html`${initialsBadge(r.company)}<span class="cell2"><strong>${r.num === null ? '' : html`<span class="num pre">#${r.num}</span> `}<span>${name(r.company)}</span></strong><span class="role">${name(r.role)}</span></span>`;
    const company = href ? html`<a class="row-link" href="${href}">${inner}</a>` : html`<span class="row-link">${inner}</span>`;
    const files = html`${hasPdf(r) ? html`<span class="chip">PDF</span>` : ''}${r.reportNum === null || r.reportNum === undefined ? '' : html`<span class="chip">Report ${r.reportNum}</span>`}${url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">Posting</a>` : html`<span class="muted">No link saved</span>`}`;
    return html`<tr>
<td data-label="Select" class="c-check">${pick}</td>
<td data-label="Company and role" class="c-company">${company}</td>
<td data-label="Status" class="c-status nw">${statusDot(r.status)}</td>
<td data-label="Score" class="c-score nw">${scoreBadge(r.scoreText)}</td>
<td data-label="Added" class="c-date nw num">${r.date}</td>
<td data-label="Files" class="c-files">${files}</td>
<td data-label="Change status" class="c-act row-action">${rowForm(r)}</td>
</tr>`;
  });
  const table = info.total === 0
    ? html`<div class="empty-state"><p class="empty-title">No applications match.</p><p class="empty-text">Try another tab, search or score.</p></div>`
    : html`<div class="table-card"><div class="table-wrap"><table class="dt"><thead>${head}</thead><tbody>${trs}</tbody></table></div>
<div class="tray"><span class="sel" id="tray-count" aria-live="polite">Nothing selected yet</span><button type="submit" class="btn btn-primary btn-sm">Compare selected</button><button type="submit" class="btn btn-secondary btn-sm" formaction="/career/selection">Change status of selected</button><span class="note">Compare needs 2 or 3 rows. Changing status takes up to 50.</span></div></div>`;

  const body = html`${warningNotes(numberWarnings(rows))}
${tabs(tabItems, status || 'ALL')}
<div class="filter-row">${filterForm(f)}<p class="toolbar-count">${found.length} of ${plural(rows.length, 'application')}.</p></div>
${notes.map((n) => html`<p class="notice notice-info">${n}</p>`)}
<form method="get" action="/career/compare" class="compare-form">
${table}
</form>
${rowForms(info.items, ctx.csrf)}
${pager(info, link, PATH)}
${quickEvaluateForm({ csrf: ctx.csrf, back: PATH, id: 'pipeline-eval' })}`;
  return careerPage(PATH, { title: 'Pipeline', next: nextStepCard(bestUnapplied(rows)), header: header(`${inboxCount ?? 'Unknown'} in inbox · ${rows.length} tracked`, actions), body });
}
