// Compare page (/career/compare?n=1&n=2): 2 or 3 applications side by side. Read only.
import { app, html, name, empty } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, initialsBadge, scoreBadge, statusDot, buttonLink } from '../components.mjs';
import { readTracker } from '../data/tracker.mjs';
import { findReport } from '../data/reports.mjs';
import { parseReport } from '../data/report-sections.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { postingUrl } from '../data/posting-url.mjs';
import { pdfsForRow } from '../data/pdfs.mjs';

const head = (body) => careerPage('/career/applications', { title: 'Compare', header: pageHeader({ title: 'Compare', back: ['/career/applications', app('Pipeline')] }), body });
const back = html`<p>${buttonLink('/career/applications', app('Back to the Pipeline'), { kind: 'quiet' })}</p>`;

function numbers(query) {
  const out = [];
  for (const v of query?.getAll?.('n') ?? []) {
    const t = String(v).trim();
    if (/^\d{1,6}$/.test(t) && !out.includes(Number(t))) out.push(Number(t));
  }
  return out;
}

const blank = (value) => value === null || value === undefined || value === '';
const field = (label, value) => html`<tr><th scope="row">${label}</th><td data-label="${label}">${blank(value) ? 'Not given' : value}</td></tr>`;

function card(dataDir, row, all) {
  const rep = findReport(dataDir, row);
  const r = rep.state === 'ok' ? parseReport(plainFiles(rep.text)) : null;
  const link = postingUrl(dataDir, row);
  const url = link ? html`<a href="${link}" target="_blank" rel="noopener noreferrer">${link}</a>` : 'No link saved';
  const pdf = pdfsForRow(dataDir, row, all);
  const pdfs = [pdf.cv && html`<a href="/career/applications/${row.num}/pdf/cv">CV</a>`, pdf.cover && html`<a href="/career/applications/${row.num}/pdf/cover">Cover letter</a>`].filter(Boolean);
  const fields = [['Number', row.num], ['Role', name(row.role)], ['Score', row.scoreText ? scoreBadge(row.scoreText) : ''], ['Status', row.status ? statusDot(row.status) : ''], ['Date', row.date],
    ['Is the job real', r?.legitimacy], ['Kind of role', r?.archetype], ['Decision', r?.decision], ['Verdict', r?.verdictLine],
    ['Posting link', url], ['PDF', pdfs.length ? pdfs.map((p, i) => html`${i ? ' ' : ''}${p}`) : '']];
  // `skip` holds the labels no compared job has a value for (new look only)
  return { fields, draw: (skip) => html`<section class="card"><h2>${initialsBadge(row.company || 'Unnamed')} <a href="/career/applications/${row.num}">${row.company || 'Unnamed'}</a></h2>
<table><tbody>
${fields.filter(([label]) => !skip.has(label)).map(([label, value]) => field(label, value))}
</tbody></table>
${rep.state === 'ok' ? '' : html`<p class="note">No report could be read for this application.</p>`}</section>` };
}

export async function render(ctx) {
  const nums = numbers(ctx.query);
  if (nums.length < 2) return head(html`${empty(app('Choose at least 2 applications to compare. Tick the boxes on the Pipeline and press Compare selected.'))}${back}`);
  if (nums.length > 3) return head(html`${empty(`You chose ${nums.length}. Compare shows at most 3 at a time, so please choose fewer.`)}${back}`);
  const tracker = readTracker(ctx.dataDir) ?? [];
  const rows = []; const unknown = [];
  for (const n of nums) {
    const row = tracker.find((r) => r.num === n && !r.dup);
    if (row) rows.push(row); else unknown.push(n);
  }
  const note = unknown.length ? html`<p class="note">Not found in the tracker: ${unknown.join(', ')}.</p>` : '';
  if (rows.length < 2) return head(html`${note}${empty('Fewer than 2 of those applications exist, so there is nothing to compare.')}${back}`);
  const cards = rows.map((r) => card(ctx.dataDir, r, tracker));
  const skip = new Set(ctx.look === 'route' ? cards[0].fields.map(([label]) => label).filter((label, i) => cards.every((c) => blank(c.fields[i][1]))) : []);
  return head(html`${note}<div class="compare compare-grid">${cards.map((c) => c.draw(skip))}</div>${back}`);
}
