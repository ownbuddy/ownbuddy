// Report body for the Application page: Match with CV as a table, Gaps as a list,
// every other section folded with a one-line preview. Linear-time line work only.
import { html, table, details, mapHtml } from '../html.mjs';
import { renderMarkdown, clean } from '../md.mjs';

const MAX_ROWS = 200;
const MAX_CELL = 600;

function cellsOf(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => clean(c.length > MAX_CELL ? c.slice(0, MAX_CELL) : c));
}

const isRule = (cells) => cells.every((c) => c === '' || [...c].every((ch) => ch === '-' || ch === ':' || ch === ' '));

// The first markdown table in the text as { head, rows } or null.
export function firstTable(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    if (line.trim().startsWith('|')) out.push(cellsOf(line.length > 4000 ? line.slice(0, 4000) : line));
    else if (out.length) break;
  }
  const body = out.filter((c) => !isRule(c));
  if (body.length < 2) return null;
  return { head: body[0].map((h) => h.toLowerCase()), rows: body.slice(1, MAX_ROWS + 1) };
}

function matchMark(text) {
  const l = text.toLowerCase();
  if (l.includes('strong')) return html`<span class="badge badge-good">Strong</span>`;
  if (l.includes('partial')) return html`<span class="badge badge-warn">Partial</span>`;
  if (l.includes('missing') || l.includes('gap')) return html`<span class="badge badge-bad">Missing</span>`;
  return html`<span class="badge badge-neutral">N/A</span>`;
}

function matchTable(t) {
  const col = (name) => t.head.findIndex((h) => h.includes(name));
  const [req, imp, mat, jd, ev] = ['requirement', 'importance', 'match', 'jd', 'evidence'].map(col);
  if (req < 0 || mat < 0) return null;
  const at = (r, i) => (i < 0 ? '' : r[i] ?? '');
  return table(['Requirement', 'Importance', 'Match', 'What the job says', 'Evidence or gap'],
    t.rows.map((r) => [at(r, req), at(r, imp), matchMark(at(r, mat)), at(r, jd), at(r, ev)]));
}

const lower = (s) => String(s ?? '').toLowerCase();

// Fixed names the reports use for their own parts, in plain words on the page. The file keeps its names, and any other
// text stays as written.
const PARTS = { 'role summary': 'The job in short', 'level and strategy': 'Your level and how to present yourself', 'comp and demand': 'Pay and demand', compensation: 'Pay',
  'posting legitimacy': 'Is the job real', 'customization plan': 'What to change in your CV', 'personalization plan': 'What to change in your CV', 'risk summary': 'Risks', 'score evidence': 'How the score was made', 'keywords extracted': 'Key words of the job' };
const CELLS = { Archetype: 'Kind of role', 'Archetype detected': 'Kind of role', 'TL;DR': 'In short', Domain: 'Field', 'Posting legitimacy': 'Is the job real', 'North Star alignment': 'Fits your goals', Dimension: 'Topic' };
const plainCells = (safe) => mapHtml(safe, (h) => h.replace(/((?:<th[^>]*>|<tr[^>]*>\s*<td[^>]*>)(?:<strong>)?)([^<>]+)(?=(?:<\/strong>)?<\/t[dh]>)/g, (all, start, text) => (Object.hasOwn(CELLS, text.trim()) ? `${start}${CELLS[text.trim()]}` : all)));

export function reportSections(rep) {
  return rep.sections.map((s) => {
    const title = lower(s.title);
    if (s.lead || title.includes('cv match') || title.includes('match with cv')) {
      const t = firstTable(s.content);
      const tbl = t ? matchTable(t) : null;
      if (tbl) return html`<section class="section"><h2>Match with CV</h2>${tbl}</section>`;
    }
    if (title.startsWith('gap') || title.includes(' gaps')) {
      return html`<section class="section"><h2>Gaps</h2><article class="report">${renderMarkdown(s.content, { headingOffset: 2 })}</article></section>`;
    }
    return details(
      html`${Object.hasOwn(PARTS, title) ? PARTS[title] : html`<span class="private">${s.title || s.heading}</span>`}${s.preview ? html` <span class="preview">${s.preview}</span>` : ''}`,
      plainCells(html`<article class="report">${renderMarkdown(s.content, { headingOffset: 3 })}</article>`),
    );
  });
}

export function technicalFold(rep) {
  if (!rep.technical) return '';
  return details('Technical details, for developers', html`${rep.technical.map((t) => html`<h4>${t.heading}</h4><article class="report">${renderMarkdown(t.content, { headingOffset: 4 })}</article>`)}`);
}
