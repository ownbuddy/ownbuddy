// CV Studio: compare the tailored CV with cv.md, choose wordings, hide and order blocks, rewrite one bullet with Claude,
// then save for apply. ctx.params.num is the application number. Every edit is a draft POST (state folder only).
// The preview is built from the parsed blocks here, never the raw CV HTML, so nothing in the CV file can run.
import { signInBox } from './sign-in-box.mjs';
import { join } from 'node:path';
import { html, name } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { generateCvForm } from './career-ai-forms.mjs';
import { readText } from '../files.mjs';
import { readTracker } from '../data/tracker.mjs';
import { arrange } from '../data/cv-html.mjs';
import { bulletShown, hiddenSet, resolveStudio } from '../data/cv-studio.mjs';
import { loadStudio } from '../data/cv-studio-load.mjs';
import { wordDiff } from '../data/cv-diff.mjs';
import { MAX_INSTRUCTION } from '../run/run-kinds/cv-rewrite.mjs';

const PATH = '/career/applications';
const SOURCE_LABEL = { same: 'Same as your CV', edited: 'Rewritten for this job', new: 'Not in your CV' };
const SHOWN_LABEL = { tailored: null, base: 'Using the wording of your CV', custom: 'Your own wording' };

const REASONS = {
  'no-report': 'This application has no evaluation report yet. Evaluate it first, then make the tailored CV.',
  'no-tailored-cv': 'There is no tailored CV for this job yet. Let Claude make one from your CV first, then come back here to review it.',
  'unreadable-layout': 'The tailored CV has a layout this page cannot read, so it cannot be reviewed here.',
};

// The ** marks that make words bold in the PDF are not for reading.
const noBold = (t) => String(t ?? '').replace(/\*\*/g, '');

const chips = (list, cls) => (list.length ? html`<span class="tags">${list.map((k) => html`<span class="tag ${cls}">${k}</span>`)}</span>` : '');

function Ctl({ n, h, csrf }) {
  const form = (fields, label, { cls = 'btn btn-sm btn-quiet', id = '' } = {}) => html`<form method="post" action="/career/draft/cv-studio" class="studio-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${n}"><input type="hidden" name="h" value="${h}">${id ? html`<input type="hidden" name="id" value="${id}">` : ''}${fields.map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="${cls}">${label}</button></form>`;
  return { form };
}

function moveHide(c, id, hidden, label) {
  return html`${c.form([['op', 'move'], ['by', 'up']], 'Up', { id })}${c.form([['op', 'move'], ['by', 'down']], 'Down', { id })}${c.form([['op', 'toggle']], hidden ? `Show ${label}` : `Hide ${label}`, { id })}`;
}

function bulletRow(c, b, edits, hidden, ctx, n) {
  const shown = bulletShown(b, edits);
  const gone = hidden.has(b.id);
  const label = SHOWN_LABEL[shown.source];
  const change = SOURCE_LABEL[b.change];
  const diff = b.change === 'edited' && b.base
    ? html`<p class="studio-diff" aria-label="Changes from your CV">${wordDiff(noBold(b.base), noBold(b.tailored)).map((p) => (p.op === 'ins' ? html`<ins>${p.text}</ins>` : p.op === 'del' ? html`<del>${p.text}</del>` : p.text))}</p>` : '';
  const choose = b.base !== null && b.change !== 'same'
    ? html`${shown.source !== 'base' ? c.form([['op', 'use'], ['which', 'base']], 'Use the wording of my CV', { id: b.id }) : ''}${shown.source !== 'tailored' ? c.form([['op', 'use'], ['which', 'tailored']], 'Use the tailored wording', { id: b.id }) : ''}` : '';
  const hand = html`<details class="studio-edit"><summary>Edit by hand</summary><form method="post" action="/career/draft/cv-studio" class="studio-form studio-stack">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${n}"><input type="hidden" name="h" value="${c.h}"><input type="hidden" name="id" value="${b.id}"><input type="hidden" name="op" value="use"><input type="hidden" name="which" value="custom"><label for="t-${b.id}" class="eyebrow">Your wording</label><textarea id="t-${b.id}" name="text" rows="3" maxlength="600" required>${shown.text}</textarea><button type="submit" class="btn btn-sm btn-secondary">Save my wording</button></form></details>`;
  const rewrite = html`<details class="studio-edit"><summary>Rewrite with Claude</summary><form method="post" action="/career/do/run-start" class="studio-form studio-stack">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="cv-rewrite"><input type="hidden" name="n" value="${n}"><input type="hidden" name="bulletId" value="${b.id}"><input type="hidden" name="back" value="${PATH}/${n}/cv-studio"><label for="r-${b.id}" class="eyebrow">What should change?</label><input id="r-${b.id}" type="text" name="instruction" maxlength="${MAX_INSTRUCTION}" required placeholder="Say it or type it. For example: make it shorter"><p class="note">Claude only proposes a sentence. It never adds a claim your CV does not support, and nothing changes until you accept.</p>${speakControls(`r-${b.id}`, { submit: html`<button type="submit" class="btn btn-sm btn-secondary">Ask Claude</button>` })}</form></details>`;
  return html`<li class="studio-bullet${gone ? ' is-hidden' : ''}" id="b-${b.id}"><p class="studio-text">${noBold(shown.text)}</p>
<p class="studio-meta"><span class="tag tag-neutral">${change}</span>${label ? html` <span class="tag tag-info">${label}</span>` : ''}${gone ? html` <span class="tag tag-warning">Hidden</span>` : ''}${chips(shown.keywords, 'tag-success')}</p>${diff}
<div class="studio-actions">${choose}${moveHide(c, b.id, gone, 'bullet')}</div>${hand}${rewrite}</li>`;
}

function itemCard(c, item, section, edits, hidden, ctx, n) {
  const gone = hidden.has(item.id);
  const bullets = arrange(item.bullets, edits.order[item.id]);
  const restored = new Set(edits.restored[item.id] ?? []);
  const dropped = item.restorable.map((r, i) => ({ r, i })).filter(({ i }) => item.bullets.length && i >= 0);
  return html`<div class="studio-item${gone ? ' is-hidden' : ''}" id="i-${item.id}"><div class="studio-item-head"><h4>${item.label || 'Entry'}</h4>${section.kind === 'summary' ? '' : moveHide(c, item.id, gone, 'entry')}</div>
${item.kind === 'tag' ? '' : html`<ul class="studio-bullets">${bullets.map((b) => bulletRow(c, b, edits, hidden, ctx, n))}</ul>`}
${dropped.length ? html`<details class="studio-dropped"><summary>In your CV but dropped from this CV (${dropped.length})</summary><ul class="studio-bullets">${dropped.map(({ r, i }) => html`<li class="studio-bullet"><p class="studio-text">${r.text}</p><p class="studio-meta"><span class="tag tag-neutral">Dropped</span>${chips(r.keywords, 'tag-success')}</p><div class="studio-actions">${restored.has(i) ? c.form([['op', 'unrestore'], ['index', String(i)]], 'Take it out again', { id: item.id }) : c.form([['op', 'restore'], ['index', String(i)]], 'Add it back', { id: item.id })}</div></li>`)}</ul></details>` : ''}</div>`;
}

function sectionCard(c, s, edits, hidden, ctx, n) {
  const gone = hidden.has(s.id);
  const items = arrange(s.items, edits.order[s.id]);
  return html`<section class="card studio-section${gone ? ' is-hidden' : ''}" id="s-${s.id}"><div class="card-head"><h3>${s.title || 'Section'}</h3><div class="studio-actions">${moveHide(c, s.id, gone, 'section')}</div></div>${items.length ? items.map((i) => itemCard(c, i, s, edits, hidden, ctx, n)) : html`<p class="empty">Nothing to review here.</p>`}</section>`;
}

// The preview: what the saved CV will say, section by section, from the same resolved view the PDF is made from.
function preview(load, edits) {
  const { view, added } = resolveStudio(load.doc, edits);
  const secs = arrange(load.doc.sections, view.order.root).filter((s) => !view.hidden.has(s.id));
  return html`<div class="studio-preview" aria-label="Preview of the CV">${secs.map((s) => {
    const items = arrange(s.items, view.order[s.id]).filter((i) => !view.hidden.has(i.id));
    if (!items.length) return '';
    return html`<h4>${s.title}</h4>${items.map((i) => {
      const bl = arrange(i.bullets, view.order[i.id]).filter((b) => !view.hidden.has(b.id)).map((b) => view.text[b.id] ?? b.tailored);
      const more = added[i.id] ?? [];
      if (i.kind === 'tag') return html`<span class="studio-pill">${i.label}</span> `;
      return html`<div class="studio-prev-item"><strong>${i.label}</strong><ul>${[...bl, ...more].map((t) => html`<li>${t}</li>`)}</ul></div>`;
    })}`;
  })}</div>`;
}

function coverageCard(res) {
  const { coverage } = res;
  if (coverage.pct === null) return html`<section class="card"><h3>Keyword coverage</h3><p class="note">This report lists no keywords, so there is nothing to measure.</p></section>`;
  return html`<section class="card"><h3>Keyword coverage</h3><p class="meter-value">${coverage.pct}%</p><p class="note">${coverage.present.length} of ${coverage.present.length + coverage.missing.length} job keywords are in the CV as it is now.</p>
<p class="eyebrow">Covered</p>${chips(coverage.present, 'tag-success') || html`<p class="empty">None</p>`}<p class="eyebrow">Missing</p>${chips(coverage.missing, 'tag-warning') || html`<p class="empty">None</p>`}</section>`;
}

function rewriteCard(ctx, c, n, edits) {
  let runs = [];
  try { runs = ctx.runs?.list?.() ?? []; } catch { runs = []; }
  const mine = runs.filter((r) => r.kind === 'cv-rewrite' && String(r.params?.n) === String(n) && !edits.dismissed.includes(r.id)).slice(0, 5);
  if (!mine.length) return '';
  const rows = mine.map((r) => {
    const link = html`<a href="/career/runs/${r.id}">See the run</a>`;
    if (r.status === 'queued' || r.status === 'running') return html`<li><p>Claude is working on a bullet. ${link}</p></li>`;
    if (r.status !== 'done') return html`<li><p>A rewrite did not finish (${r.status}). ${link}</p>${signInBox(ctx, r)}<div class="studio-actions">${c.form([['op', 'rewrite-reject'], ['runId', r.id]], 'Dismiss')}</div></li>`;
    let data = null;
    try { data = JSON.parse(readText(join(ctx.dataDir, 'ui-state', 'runs', r.id, 'rewrite.json'))); } catch { data = null; }
    if (!data || data.ok !== true) return html`<li><p>${data?.message || 'This rewrite has no usable text.'} ${link}</p><div class="studio-actions">${c.form([['op', 'rewrite-reject'], ['runId', r.id]], 'Dismiss')}</div></li>`;
    return html`<li><p class="eyebrow">Claude suggests</p><p class="studio-text">${noBold(data.text)}</p><p class="note">Replaces the bullet ${data.bulletId}. It is checked again when you accept.</p><div class="studio-actions">${c.form([['op', 'rewrite-accept'], ['runId', r.id]], 'Accept', { cls: 'btn btn-sm btn-primary' })}${c.form([['op', 'rewrite-reject'], ['runId', r.id]], 'Reject')}</div></li>`;
  });
  return html`<section class="card"><h3>Rewrites from Claude</h3><ul class="studio-results">${rows}</ul></section>`;
}

export async function render(ctx) {
  const num = ctx.params?.num;
  const row = (readTracker(ctx.dataDir) ?? []).find((r) => r.num === num);
  if (!row) return { title: 'Application not found', body: html`<h1>Application not found</h1><p class="empty">There is no application with that number.</p>` };
  const base = `${PATH}/${row.num}`;
  const header = pageHeader({ title: 'Review and customize your CV', sub: html`#${row.num} ${name(row.company)} · ${name(row.role)}`, back: [base, `#${row.num} ${row.company}`] });
  const load = loadStudio(ctx.dataDir, row);
  if (!load.ok) return careerPage(PATH, { title: `CV Studio: ${row.company}`, header, body: html`<p class="empty">${REASONS[load.reason]}</p>${load.reason === 'no-tailored-cv' ? generateCvForm(row, { csrf: ctx.csrf, back: base }) : ''}`, path: `${base}/cv-studio` });

  const { edits, doc } = load;
  const c = { ...Ctl({ n: row.num, h: doc.sourceHash, csrf: ctx.csrf }), h: doc.sourceHash };
  const hidden = hiddenSet(doc, edits);
  const res = resolveStudio(doc, edits);
  const preset = (key, value, label) => html`<form method="post" action="/career/draft/cv-studio" class="studio-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="h" value="${doc.sourceHash}"><input type="hidden" name="op" value="preset"><input type="hidden" name="${key}" value="${value}"><button type="submit" class="btn btn-sm ${edits.preset[key] === value ? 'btn-primary' : 'btn-secondary'}"${edits.preset[key] === value ? html` aria-pressed="true"` : ''}>${label}</button></form>`;
  const presets = html`<section class="card"><h3>Presets</h3><p class="eyebrow">Length</p><div class="studio-actions">${preset('length', 'full', 'Full length')}${preset('length', 'one-page', 'One page')}</div>
<p class="eyebrow">Tone</p><div class="studio-actions">${preset('tone', 'tailored', 'Tailored to the job')}${preset('tone', 'conservative', 'Stay close to your CV')}</div>
<p class="note">One page hides the lower bullets and extra projects. Switching back brings them back. Stay close to your CV uses your wording where the rewrite changed a lot.</p></section>`;
  const stale = load.stale ? html`<p class="note" role="status">The tailored CV was made again since your last edits, so the old edits were not applied.</p>` : '';
  const noBase = load.hasBase ? '' : html`<p class="note" role="status">No work experience was found in your CV to compare with, so every bullet shows as new.</p>`;
  const save = html`<section class="card"><h3>Save for apply</h3><p class="note">Makes a new PDF from the version in the preview. You see what will change before anything is written.</p>
<form method="post" action="/career/do/cv-studio-save" class="studio-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${base}/cv-studio"><button type="submit" class="btn btn-primary">Save for apply</button></form>
<form method="post" action="/career/draft/cv-studio" class="studio-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="h" value="${doc.sourceHash}"><input type="hidden" name="op" value="reset"><button type="submit" class="btn btn-quiet">Reset all my edits</button></form></section>`;
  const sections = arrange(doc.sections, edits.order.root);
  const body = html`${stale}${noBase}<div class="studio-grid"><div class="studio-main">${sections.map((s) => sectionCard(c, s, edits, hidden, ctx, row.num))}</div>
<aside class="studio-side">${coverageCard(res)}${presets}${rewriteCard(ctx, c, row.num, edits)}<section class="card"><h3>Preview</h3>${preview(load, edits)}</section>${save}</aside></div>`;
  return careerPage(PATH, { title: `CV Studio: ${row.company}`, header, body, path: `${base}/cv-studio` });
}
