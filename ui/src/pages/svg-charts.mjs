// Charts made on the server as lists with bars or inline SVG: classes only (the colours are in static/analytics.css), never a style attribute.
// Every chart is drawn with a title and a description for screen readers, and chartBlock() adds the table version.
import { html, table } from '../html.mjs';

const W = 640;

const fmtPct = (n) => `${Math.round(n)}%`;

// rows: [{ label, count, pct? }]. Horizontal bars; the bar length is count over the biggest count. A list, not a picture:
// a long name wraps and is never cut off, and the text keeps its size on a phone. After max rows one line says how many
// more the table has.
export function barChart(rows, { title, unit = '', max = 12 } = {}) {
  const list = rows.filter((r) => r && Number.isFinite(r.count));
  if (list.length === 0) return '';
  const top = Math.max(...list.map((r) => r.count), 1);
  const shown = list.length > max + 1 ? list.slice(0, max) : list;
  return html`<ul class="chart-list" aria-label="${title}">${shown.map((r) => html`<li><span class="cl-name">${r.label}</span><meter min="0" max="${top}" value="${Math.max(0, r.count)}" aria-hidden="true"></meter><b>${r.count}${unit}${Number.isFinite(r.pct) ? ` (${fmtPct(r.pct)})` : ''}</b></li>`)}</ul>${shown.length < list.length ? html`<p class="note">And ${list.length - shown.length} more in the table below.</p>` : ''}`;
}

// Vertical bars, one per week: rows [{ label, count }].
export function columnChart(rows, { title } = {}) {
  const list = rows.filter((r) => r && Number.isFinite(r.count));
  if (list.length === 0) return '';
  const top = Math.max(...list.map((r) => r.count), 1);
  const H = 160;
  const step = Math.min(70, Math.floor((W - 20) / list.length));
  const every = Math.max(1, Math.ceil(46 / step)); // names never touch each other, also in the bigger letters of a phone
  const pad = Math.min(6, Math.floor(step / 5));
  const cols = list.map((r, i) => {
    const h = r.count > 0 ? Math.max(2, Math.round((r.count / top) * (H - 40))) : 0;
    const x = 10 + i * step;
    return html`<rect class="chart-bar" x="${x + pad}" y="${H - 20 - h}" width="${step - 2 * pad}" height="${h}" rx="3"></rect>${i % every ? '' : html`<text class="chart-value" x="${x + step / 2}" y="${H - 24 - h}" text-anchor="middle">${r.count}</text><text class="chart-label" x="${x + step / 2}" y="${H - 5}" text-anchor="middle">${r.label}</text>`}`;
  });
  return html`<svg class="chart chart-columns" viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">${cols}</svg>`;
}

// layout: the answer of layoutSankey. Ribbons first, then the boxes and their names.
export function sankeyChart(layout, { title } = {}) {
  if (!layout || layout.nodes.length === 0) return '';
  const ribbons = layout.links.map((l) => html`<path class="sk-link sk-to-${l.target}" d="${l.d}"><title>${l.source} to ${l.target}: ${l.value}</title></path>`);
  const boxes = layout.nodes.map((n) => {
    const left = n.rank === 0;
    return html`<rect class="sk-node sk-${n.tone}" x="${n.x}" y="${n.y}" width="${n.width}" height="${Math.max(n.height, 1)}" rx="2"></rect><text class="chart-label" x="${left ? n.x - 6 : n.x + n.width + 6}" y="${n.y + n.height / 2 + 4}" text-anchor="${left ? 'end' : 'start'}">${n.label} ${n.value}</text>`;
  });
  return html`<svg class="chart chart-sankey" viewBox="0 0 ${layout.width} ${layout.height}" role="img" aria-label="${title}">${ribbons}${boxes}</svg>`;
}

// The chart and its table version, one under the other. The table is the way to read exact numbers and works with a screen reader.
// blur: the chart shows money, so mask mode blurs it as one block (its text is SVG and cannot be marked).
export function chartBlock(heading, svg, headers, rows, emptyText = 'Nothing to show yet.', { blur = false } = {}) {
  if (!svg) return html`<section class="chart-block"><h3>${heading}</h3><p class="empty">${emptyText}</p></section>`;
  return html`<section class="chart-block"><h3>${heading}</h3>${blur ? html`<div class="sens-block">${svg}</div>` : svg}<details class="fold chart-table"><summary>Show as a table</summary>${table(headers, rows, emptyText)}</details></section>`;
}

