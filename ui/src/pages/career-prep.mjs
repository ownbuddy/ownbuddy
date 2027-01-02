// Claude's interview prep for one application: GET /career/applications/<n>/prep/<run id>. While Claude works the page
// reloads itself (Stop); when the run failed or was stopped it says nothing was saved (Try again); when it is done it shows
// the prep sheet to check, each question, story and red flag with a tick box, and Save or Cancel. Nothing is written
// until Save (career-claude-wiring.mjs). prepMarkdown() makes the saved section from the ticked parts only.
import { renderMarkdown } from '../md.mjs';
import { signInBox } from './sign-in-box.mjs';
import { join } from 'node:path';
import { app, html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { readTracker } from '../data/tracker.mjs';
import { here } from '../phone/words.mjs';

const REFRESH = raw('<meta http-equiv="refresh" content="4">');
const STEPS = ['Read the job and your report', 'Match your CV stories to likely questions', 'Check for red flags', 'Ask you before saving'];
const button = (c, action, label, cls = 'btn-secondary') => html`<form method="post" action="${action}">${c}<button type="submit" class="btn ${cls}">${label}</button></form>`;

// The parsed prep of a finished run, or null.
export function readPrepResult(runs, id) {
  try {
    const v = JSON.parse(runs?.readFile?.(id, 'prep.json') ?? 'null');
    return v && Array.isArray(v.questions) ? { summary: String(v.summary ?? ''), questions: v.questions, stories: v.stories ?? [], ask: v.ask ?? [], flags: v.flags ?? [] } : null;
  } catch { return null; }
}

// The Markdown saved for the ticked parts. pick: { q: Set, s: Set, a: Set, f: Set } of index strings.
export function prepMarkdown(p, pick) {
  const on = (set, i) => set.has(String(i));
  const t = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const out = [];
  if (t(p.summary)) out.push(t(p.summary), '');
  const qs = p.questions.filter((_, i) => on(pick.q, i));
  if (qs.length) out.push('### Likely questions', '', ...qs.map((q, i) => `${i + 1}. **${t(q.q)}**${q.why ? ` Why they may ask: ${t(q.why)}` : ''}${q.hint ? ` How to answer: ${t(q.hint)}` : ''}`), '');
  const ss = p.stories.filter((_, i) => on(pick.s, i));
  if (ss.length) {
    out.push('### Your best stories', '');
    for (const s of ss) out.push(`**${t(s.title)}**${s.fits ? ` (fits: ${t(s.fits)})` : ''}`, '', ...[['Situation', s.situation], ['Task', s.task], ['Action', s.action], ['Result', s.result]].filter(([, v]) => t(v)).map(([k, v]) => `- ${k}: ${t(v)}`), '');
  }
  const as = p.ask.filter((_, i) => on(pick.a, i));
  if (as.length) out.push('### Questions to ask them', '', ...as.map((a) => `- ${t(a)}`), '');
  const fs = p.flags.filter((_, i) => on(pick.f, i));
  if (fs.length) out.push('### Red flags to check', '', ...fs.map((f) => `- **${t(f.flag)}**${f.why ? `: ${t(f.why)}` : ''}${f.probe ? ` ${/^ask\b/i.test(t(f.probe)) ? t(f.probe) : `Ask: ${t(f.probe)}`}` : ''}`), '');
  if (!qs.length && !ss.length && !as.length && !fs.length) return ''; // only the summary: nothing was ticked
  return out.join('\n').trim();
}

function frame(ctx) {
  const { num, runId } = ctx.params;
  const run = ctx.runs?.get?.(runId);
  const row = run && run.kind === 'interview-prep' && String(run.params?.n) === String(num) ? (readTracker(ctx.dataDir) ?? []).find((r) => r.num === num) : null;
  if (!row) return null;
  const app = `/career/applications/${num}`;
  return { run, row, app, self: `${app}/prep/${runId}`, c: csrfInput(ctx.csrf), back: [app, row.company] };
}
const notFound = { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Interview prep not found', back: ['/career/applications', app('Pipeline')] })}<p class="empty">This is not known. It may be older than the kept history.</p>` };

const check = (name, i, body) => html`<li><label class="prep-pick"><input type="checkbox" name="${name}" value="${i}" checked><span>${body}</span></label></li>`;

// The whole sheet, to read, after Save or Cancel.
function closedPrep(p) {
  const all = (list) => new Set((list ?? []).map((_, i) => String(i)));
  const text = prepMarkdown(p, { q: all(p.questions), s: all(p.stories), a: all(p.ask), f: all(p.flags) });
  return text ? html`<section class="card private"><div class="md">${renderMarkdown(text, { headingOffset: 2 })}</div></section>` : '';
}

// GET /career/applications/<n>/prep/<run id>
export function renderPrep(ctx) {
  const f = frame(ctx);
  if (!f) return notFound;
  const { run, row, app, self, c, back } = f;
  const sub = `${row.company} · ${row.role}`;
  if (run.status === 'queued' || run.status === 'running') {
    return {
      title: 'Claude is working',
      body: html`${REFRESH}${pageHeader({ title: 'Prepare for interview', sub, back })}<section class="card" role="status">
<p><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> Claude is preparing you for this interview.</p>
<ol class="task-steps">${STEPS.map((s) => html`<li>${s}</li>`)}</ol>
<p class="note">This page checks again every few seconds. You can leave it: the result waits under Earlier questions on this job’s page, and under Tasks.</p>
<div class="row-actions row-actions-start">${button(c, `${self}/stop`, 'Stop', 'btn-sm btn-quiet')}</div></section>`,
    };
  }
  const p = run.status === 'done' ? readPrepResult(ctx.runs, run.id) : null;
  if (!p) {
    const why = run.status === 'cancelled' ? 'The run was stopped before a result was ready.' : run.status === 'done' ? 'The prep sheet could not be read.' : run.error || 'The run stopped before a result was ready.';
    return {
      title: 'Claude could not finish',
      body: html`${pageHeader({ title: 'Claude could not finish', sub: `Prepare for interview · ${row.company}`, back })}
${signInBox(ctx, run, html`<div class="notice notice-danger" role="alert">${here(why).replace(/\s*Nothing was (saved|changed)\.\s*$/, '')} Nothing was saved.</div>`)}
<section class="card"><div class="row-actions row-actions-start">${button(c, `${self}/retry`, 'Try again', 'btn-primary')}<a class="btn btn-secondary" href="${app}">Back to the application</a></div></section>`,
    };
  }
  const decision = createDecisions(join(ctx.dataDir, 'ui-state')).all()[run.id];
  if (stateOf(run, decision ? { [run.id]: decision } : {}) !== 'needs-you') {
    return { title: 'Already handled', body: html`${pageHeader({ title: decision === 'applied' ? 'This prep sheet is saved' : 'This prep sheet was not saved', sub, back })}<p><a href="${app}${decision === 'applied' ? '#saved-prep' : ''}">Back to the application</a></p>${closedPrep(p)}` };
  }
  const flags = p.flags.length ? html`<ul class="prep-list">${p.flags.map((x, i) => check('f', i, html`<strong>${x.flag}</strong>${x.why ? html`<span class="note">${x.why}</span>` : ''}${x.probe ? html`<span class="prep-hint">${/^ask\b/i.test(x.probe) ? x.probe : `Ask: ${x.probe}`}</span>` : ''}`))}</ul>`
    : html`<p class="note">No red flags found in the report.</p>`;
  return {
    title: 'Check the interview prep',
    body: html`${pageHeader({ title: 'Prepare for interview', sub, back })}
<section class="card prep-card"><form method="post" action="${self}/save" class="stack-form">${c}
<p class="eyebrow">Ready to check</p>${p.summary ? html`<p class="prep-summary">${p.summary}</p>` : ''}
<p class="note">Untick anything you do not want. Nothing is saved until you press Save.</p>
<h2>Likely questions</h2><ul class="prep-list">${p.questions.map((x, i) => check('q', i, html`<strong>${x.q}</strong>${x.why ? html`<span class="note">Why they may ask: ${x.why}</span>` : ''}${x.hint ? html`<span class="prep-hint">How to answer: ${x.hint}</span>` : ''}`))}</ul>
<h2>Your best stories</h2>${p.stories.length ? html`<ul class="prep-list">${p.stories.map((s, i) => check('s', i, html`<strong>${s.title}</strong>${s.fits ? html`<span class="note">Fits: ${s.fits}</span>` : ''}<span class="prep-star">${[['Situation', s.situation], ['Task', s.task], ['Action', s.action], ['Result', s.result]].filter(([, v]) => v).map(([k, v]) => html`<span><b>${k}:</b> ${v}</span>`)}</span>`))}</ul>` : html`<p class="note">No stories found in your CV for this job.</p>`}
<h2>Questions to ask them</h2>${p.ask.length ? html`<ul class="prep-list">${p.ask.map((a, i) => check('a', i, a))}</ul>` : html`<p class="note">None suggested.</p>`}
<h2>Red flags to check</h2>${flags}
<p class="note">Save adds a dated section to this application's prep file. You can read it on the application page.</p>
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">Save prep sheet</button><button type="submit" formaction="${self}/cancel" class="btn btn-quiet">Cancel, save nothing</button></div></form></section>`,
  };
}
