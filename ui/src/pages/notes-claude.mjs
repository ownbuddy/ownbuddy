// Claude's result pages for one Notes topic, and the done points page. GET /notes/<topic>/answer/<run id> (an answer, with
// its sources and the buttons Add open point, Save as a note, Close), GET /notes/<topic>/summary/<run id> (the summary card to
// check and Save or Cancel) and GET /notes/<topic>/done (done points with Undo). While Claude works the page reloads itself;
// when the run failed or was stopped the page says that nothing changed and offers Try again. Every button is a POST form.
import { wasDeleted } from './you-asked.mjs';
import { failedBox } from './codex-failed.mjs';
import { join } from 'node:path';
import { html, raw, empty } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { renderMarkdown } from '../md.mjs';
import { longDate } from '../dates.mjs';
import { readTopic } from '../data/notes.mjs';
import { readPoints } from '../data/notes-points.mjs';
import { createDecisions, stateOf } from '../tasks/tasks.mjs';
import { answerOf, aiOfRun, writtenBy } from '../ai-words.mjs';
import { retryParts } from './named-ai.mjs';

const REFRESH = raw('<meta http-equiv="refresh" content="4">');
const day = (d) => { try { return longDate(d); } catch { return d; } };
const json = (runs, id, name) => { try { const v = JSON.parse(runs?.readFile?.(id, name) ?? 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
const notFound = (what) => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: `${what} not found`, back: ['/notes', 'Notes'] })}<p class="empty">This is not known. It may be older than the kept history.</p>` });

// { answer, sources, point } of a finished notes-ask run, or null.
export function readAsk(runs, id) {
  const answer = runs?.readFile?.(id, 'answer.md');
  if (!answer || !answer.trim()) return null;
  const extra = json(runs, id, 'ask.json') ?? {};
  return { answer: answer.trim(), sources: Array.isArray(extra.sources) ? extra.sources.map(String) : [], point: typeof extra.point === 'string' ? extra.point : '' };
}

// { stands, decisions, open: [{ text, new }] } of a finished notes-sum run, or null.
export function readSummaryResult(runs, id) {
  const v = json(runs, id, 'summary.json');
  if (!v || typeof v.stands !== 'string') return null;
  const list = (a) => (Array.isArray(a) ? a : []);
  return { stands: v.stands, decisions: list(v.decisions).map(String), open: list(v.open).filter((o) => o && typeof o.text === 'string').map((o) => ({ text: o.text, new: o.new === true })) };
}

// The run and its topic for a result page, or a not found page.
function runOf(ctx, kind) {
  const { topic, runId } = ctx.params;
  const run = ctx.runs?.get?.(runId);
  const mine = run && run.kind === kind && run.params?.topic === topic;
  // A topic that was deleted since: the answer is still the person's, so it opens with a line saying so.
  const t = mine ? readTopic(ctx.dataDir, topic) ?? { folder: topic, name: 'Notes', timeline: [], gone: true } : null;
  return t ? { ctx, run, t, c: csrfInput(ctx.csrf), self: `/notes/${topic}/${kind === 'notes-ask' ? 'answer' : 'summary'}/${runId}` } : null;
}
const homeOf = (t) => (t.gone ? ['/notes', 'Notes'] : [`/notes/${t.folder}`, t.name]);
const button = (c, action, label, cls = 'btn-secondary', field = '') => html`<form method="post" action="${action}">${c}${field}<button type="submit" class="btn ${cls}">${label}</button></form>`;

function working({ run, t, c, self }, title, what) {
  return {
    title: `${aiOfRun(run).Name} is working`,
    body: html`${REFRESH}${pageHeader({ title, back: [`/notes/${t.folder}`, t.name] })}<section class="card" role="status">
<p><span class="tag tag-info">${run.status === 'queued' ? 'Waiting' : 'Working'}</span> ${what}</p>
<p class="note">This page checks again every few seconds. You can leave it: the result waits under Earlier questions on the topic page, and under Tasks.</p>
<div class="row-actions row-actions-start">${button(c, `${self}/stop`, 'Stop', 'btn-sm btn-quiet')}</div></section>`,
  };
}

function failed({ ctx, run, t, c, self }, title) {
  const head = `${aiOfRun(run).Name} could not finish`;
  const retry = retryParts(ctx, run);
  return {
    title: head,
    body: html`${pageHeader({ title: head, sub: title, back: homeOf(t) })}${t.gone ? wasDeleted('topic') : ''}
${failedBox(ctx, run, html`<div class="notice notice-danger" role="alert">${run.status === 'cancelled' ? 'The run was stopped before a result was ready.' : run.error || 'The run stopped before a result was ready.'} Nothing was changed.</div>`, { noAgain: t.gone })}
${t.gone ? '' : html`<section class="card"><div class="row-actions row-actions-start">${button(c, `${self}/retry`, 'Try again', 'btn-primary', retry.field)}<a class="btn btn-secondary" href="/notes/${t.folder}">Back to the topic</a></div>${retry.note}</section>`}`,
  };
}

// GET /notes/<topic>/answer/<run id>
export function renderAnswer(ctx) {
  const r = runOf(ctx, 'notes-ask');
  if (!r) return notFound('Answer');
  const { run, t, c, self } = r;
  const question = String(run.params?.question ?? '').slice(0, 1000);
  if (run.status === 'queued' || run.status === 'running') return working(r, question || 'Your question', `${aiOfRun(run).Name} is reading this topic's notes and calls and writing the answer.`);
  if (run.status !== 'done') return failed(r, question);
  const a = readAsk(ctx.runs, run.id);
  if (!a) return failed({ ...r, run: { ...run, error: 'The answer could not be read.' } }, question);
  const done = createDecisions(join(ctx.dataDir, 'ui-state')).all();
  const byId = new Map(t.timeline.filter((e) => e.id).map((e) => [e.id, e]));
  const links = a.sources.filter((s) => !t.gone && (s === 'notes' || byId.has(s))).map((s) => (s === 'notes' ? html`<a href="/notes/${t.folder}">The topic notes</a>` : html`<a href="/notes/${t.folder}/${s}">${byId.get(s).title}, ${day(byId.get(s).date)}</a>`));
  const point = a.point && !done[`${run.id}:point`] ? button(c, `${self}/point`, `Add “${a.point}” as an open point`, 'btn-primary') : '';
  const ai = aiOfRun(run);
  const save = done[`${run.id}:save`] ? html`<span class="tag tag-success">Saved as a note</span>` : button(c, `${self}/save`, 'Save answer as a note');
  return {
    title: answerOf(ai),
    body: html`${pageHeader({ title: question || 'Your question', back: homeOf(t) })}${writtenBy(ai)}${t.gone ? wasDeleted('topic') : ''}<section class="card"><h2>${answerOf(ai)}</h2>
<div class="md">${renderMarkdown(a.answer, { headingOffset: 2 })}</div>
<p class="note private">${links.length ? html`Sources: ${links.map((l, i) => html`${i ? ', ' : ''}${l}`)}` : `${ai.Name} named no source for this answer.`}</p>
${t.gone ? '' : html`<p class="note">Nothing in the topic has changed. It changes only when you press a button below.</p>
<div class="row-actions row-actions-start">${point}${save}${button(c, `${self}/close`, 'Close', 'btn-quiet')}</div>`}</section>`,
  };
}

// GET /notes/<topic>/summary/<run id>
export function renderSummary(ctx) {
  const r = runOf(ctx, 'notes-sum');
  if (!r) return notFound('Summary');
  const { run, t, c, self } = r;
  if (run.status === 'queued' || run.status === 'running') return working(r, `${aiOfRun(run).Name} is summarising this topic`, `Reading the notes and calls, then writing where it stands, the decisions and the open points.`);
  if (run.status !== 'done') return failed(r, `Summary of ${t.name}`);
  const decision = createDecisions(join(ctx.dataDir, 'ui-state')).all()[run.id];
  if (t.gone || stateOf(run, decision ? { [run.id]: decision } : {}) !== 'needs-you') {
    const was = readSummaryResult(ctx.runs, run.id);
    const list = (title, items) => (items.length ? html`<p><strong>${title}</strong></p><ul>${items.map((x) => html`<li>${x}</li>`)}</ul>` : '');
    return { title: 'Already handled', body: html`${pageHeader({ title: decision === 'applied' ? 'This summary is saved' : 'This summary was not saved', back: homeOf(t) })}${t.gone ? wasDeleted('topic') : html`<p><a href="/notes/${t.folder}">Back to the topic</a></p>`}${was ? html`<section class="card private"><p>${was.stands}</p>${list('Decisions', was.decisions)}${list('Open points', was.open.map((o) => o.text))}</section>` : ''}` };
  }
  const s = readSummaryResult(ctx.runs, run.id);
  if (!s) return failed({ ...r, run: { ...run, error: 'The summary could not be read.' } }, `Summary of ${t.name}`);
  const ai = aiOfRun(run);
  const open = s.open.length ? html`<ul class="sum-points">${s.open.map((o, i) => (o.new
    ? html`<li><label><input type="checkbox" name="new" value="${i}" checked> <span class="tag tag-info">New</span> ${o.text}</label></li>`
    : html`<li>${o.text}</li>`))}</ul>` : html`<p class="note">No open points.</p>`;
  return {
    title: 'Check the summary',
    body: html`${pageHeader({ title: `Summary of ${t.name}`, sub: 'Check it, change anything that is not right, then save.', back: [`/notes/${t.folder}`, t.name] })}
<section class="card"><form method="post" action="${self}/save" class="stack-form sum-form">${c}
<label for="sum-stands"><strong>Where it stands</strong></label><textarea id="sum-stands" name="stands" rows="4" maxlength="3000">${s.stands}</textarea>
<h2>Decisions</h2>${s.decisions.length ? html`<ul class="sum-points">${s.decisions.map((d, i) => html`<li><label><input type="checkbox" name="decision" value="${i}" checked> ${d}</label></li>`)}</ul>` : html`<p class="note">No decisions found.</p>`}
<h2>Open points</h2>${open}
<label><input type="checkbox" name="replace" value="1" checked> Replace “Where it stands” on the topic page</label>
<p class="note">Save adds a dated note “Summary by ${ai.name}” with the ticked decisions to this topic, adds the ticked new open points and, if ticked, replaces Where it stands.</p>
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">Save</button><button type="submit" formaction="${self}/cancel" class="btn btn-quiet">Cancel, save nothing</button></div></form>${writtenBy(ai)}</section>`,
  };
}

// GET /notes/<topic>/done
export function renderDone(ctx) {
  const t = readTopic(ctx.dataDir, ctx.params.topic);
  if (!t) return notFound('Topic');
  const { done } = readPoints(t.text);
  const c = csrfInput(ctx.csrf);
  const said = ctx.query?.get?.('did') === 'undo' ? notice('Moved back to the open points.', 'success') : '';
  const list = done.length ? html`<ul class="point-list">${done.map((p) => html`<li class="point-row"><div class="point-text"><strong>${p.text}</strong><span class="note">Done ${day(p.done)}</span></div>
<form method="post" action="/notes/${t.folder}/point/undo">${c}<input type="hidden" name="point" value="${p.id}"><input type="hidden" name="back" value="done"><button type="submit" class="btn btn-sm btn-secondary" aria-label="Undo: ${p.text}">Undo</button></form></li>`)}</ul>`
    : empty('No done points yet. Press Done next to an open point on the topic page.');
  return {
    title: `Done points · ${t.name}`,
    body: html`${pageHeader({ title: 'Done points', sub: 'Newest first. Undo puts a point back on the open list.', back: [`/notes/${t.folder}`, t.name] })}${said}<section class="section">${list}</section>`,
  };
}
