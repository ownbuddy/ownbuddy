// Job sites (new look): adding your own company is at the top, and the long list of companies is searched and shown a
// page at a time. The same parts and forms as the classic page. Read only: every change goes to the confirmation page.
import { plural } from '../../text.mjs';
import { html, details, empty, pager } from '../../html.mjs';
import { parseListQuery, paginate, PAGE_SIZES } from '../../list.mjs';

const PATH = '/career/portals';

export function routeSites(ctx, data, health, { companyRow, startForm, addForm, filtersForm, healthText }) {
  const query = ctx.query ?? new URLSearchParams();
  const { q, page, size, notes } = parseListQuery(query);
  const want = q.toLowerCase();
  // The number stays the place in the whole list, so two pages never give two boxes the same id.
  const all = data.companies.map((c, i) => [c, i]);
  const found = all.filter(([c]) => !want || `${c.name} ${c.host ?? ''}`.toLowerCase().includes(want));
  const pg = paginate(found, page, query.get('size') ? size : PAGE_SIZES[0]);
  const rows = pg.items.map(([c, i]) => companyRow(ctx, c, health, i));
  const search = html`<form method="get" action="${PATH}" class="toolbar sites-find" role="search"><label for="sites-q">Find a company</label><input type="search" id="sites-q" name="q" value="${q}" maxlength="100"><button type="submit" class="btn btn-sm btn-secondary">Show</button>${q ? html`<a class="btn btn-sm btn-quiet" href="${PATH}#companies">Show all</a>` : ''}</form>`;
  const table = html`<div class="table-wrap sites"><table class="stack"><thead><tr><th>Company</th><th>Address</th><th>Health</th><th>Fix</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const list = data.companies.length === 0 ? html`<p class="empty">No company is listed in your file.</p>`
    : html`${search}${notes.map((n) => html`<p class="note">${n}</p>`)}${q ? html`<p class="note">${plural(found.length, 'company', 'companies')} found.</p>` : ''}${pg.total === 0 ? empty('No company matches.') : html`${table}${pager(pg, query, PATH)}`}`;
  return html`<div class="sites-add">${details('Add a company', addForm(ctx), { open: query.get('add') === '1' })}</div>
<section class="section" id="companies"><h2>Companies (${data.companies.length})</h2>${list}</section>
<section class="section"><h2>Health check</h2>${healthText(health)}${startForm(ctx, 'portal-check', 'Check all job boards', '', 'btn btn-primary')}</section>
<section class="section"><h2>Filters</h2>${filtersForm(ctx, data.filters)}</section>`;
}
