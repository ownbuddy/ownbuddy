// GET /learn/ask/<run id>: what Claude made of the Study notes Ask box. Working (refreshes by itself), could not finish
// (Try again keeps the question), a question back, a quiz, or an answer to save as a note with review questions.
// Nothing is written until Save (study-wiring.mjs).
import { youAsked } from './you-asked.mjs';
import { failedBox } from './codex-failed.mjs';
import { html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { plural } from '../text.mjs';
import { renderMarkdown } from '../md.mjs';
import { findTopic } from '../data/study.mjs';
import { askBack } from './ask-back.mjs';
import { studyOf, BACK } from './study.mjs';
import { answerOf, aiOfRun, writtenBy } from '../ai-words.mjs';
import { retryParts, aiField } from './named-ai.mjs';
import { here } from '../phone/words.mjs';

export const readResult = (runs, id) => { try { return JSON.parse(runs.readFile(id, 'result.json') || 'null'); } catch { return null; } };

const checks = (qs) => html`<fieldset class="check-list"><legend>Save as review questions?</legend>${qs.map((x, i) => html`<label class="check"><input type="checkbox" name="pick" value="${i}" checked> <span>${x.q} <span class="note private">(${x.a.length > 80 ? `${x.a.slice(0, 80)}…` : x.a})</span></span></label>`)}</fieldset>`;

const hidden = (o) => Object.entries(o).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v ?? ''}">`);

// Claude's side of a question that was saved or cancelled: the words stay, the buttons are gone.
function answered(r, ai) {
  if (!r) return '';
  if (r.ask) return html`<section class="card private"><p>${ai.Name} asked: ${r.ask}</p></section>`;
  const cards = (list) => html`<ul>${(list ?? []).map((x) => html`<li><strong>${x.q}</strong> ${x.a}</li>`)}</ul>`;
  if (r.quiz) return html`<section class="card private"><p>${r.quiz.intro}</p>${cards(r.quiz.questions)}</section>`;
  if (!r.answer) return '';
  return html`<section class="card private"><div class="report">${renderMarkdown(r.answer.answer)}</div>${r.answer.questions?.length ? cards(r.answer.questions) : ''}${r.answer.sources ? html`<p>Sources: ${r.answer.sources}</p>` : ''}</section>`;
}

export function renderAsk(ctx, { decided }) {
  const id = ctx.params.runId;
  const run = ctx.runs.get(id);
  if (!run || run.kind !== 'learn-ask') return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: BACK })}<p class="empty">This answer is not known.</p>` };
  const one = run.params?.one;
  const words = one?.q ?? String(run.params?.text ?? '').split('\n')[0];
  const c = csrfInput(ctx.csrf);
  const ai = aiOfRun(run);
  const back = findTopic(studyOf(ctx), run.params?.topic ?? '') ? [`/learn/${run.params.topic}`, 'Back'] : BACK;
  if (run.status === 'queued' || run.status === 'running') {
    return { title: `${ai.Name} is working on it`, body: html`${raw('<meta http-equiv="refresh" content="2">')}${pageHeader({ title: `${ai.Name} is working on it`, back })}
<section class="card" role="status"><p>“${words}”</p><p class="note">This page updates by itself. You can leave it: the result waits under Tasks.</p>
<form method="post" action="/tasks/cancel/${id}">${c}<button type="submit" class="btn btn-quiet">Stop</button></form></section>` };
  }
  if (run.status !== 'done') {
    const retry = retryParts(ctx, run);
    return { title: `${ai.Name} could not finish`, body: html`${pageHeader({ title: `${ai.Name} could not finish`, back })}<section class="card"><p>“${words}”</p>${failedBox(ctx, run, notice(html`${here(run.error) || `${ai.Name} stopped before it finished.`} Nothing was saved.`, 'danger'))}
<p>Your question is kept. Try again later, or add a question by hand.</p>
<div class="row-actions"><form method="post" action="/learn/${one?.id ? `fill/${one.topic}/${one.id}` : one ? 'new' : 'ask'}">${c}<input type="hidden" name="after" value="${id}">${retry.field}${one ? hidden({ question: one.q, topic: one.topic || '__new', newTopic: one.newTopic, source: one.source }) : ''}<input type="hidden" name="text" value="${String(run.params?.text ?? '').slice(0, 1000)}">${!one && run.params?.topic ? html`<input type="hidden" name="topic" value="${run.params.topic}">` : ''}<button type="submit" class="btn btn-primary">Try again</button></form>
<a class="btn btn-secondary" href="/learn/new${run.params?.topic ? `?topic=${run.params.topic}` : ''}">Add by hand</a></div>${retry.note}</section>` };
  }
  const r = readResult(ctx.runs, id);
  if (!r || decided) return { title: 'Done', body: html`${pageHeader({ title: 'Nothing waiting', back })}${youAsked(words)}<p class="empty">This answer was saved or cancelled already.</p>${answered(r, ai)}` };
  const cancel = (label) => html`<form method="post" action="/learn/skip/${id}">${c}<button type="submit" class="btn btn-quiet">${label}</button></form>`;
  if (r.ask) return { title: `${ai.Name} asks`, body: html`${pageHeader({ title: `${ai.Name} asks`, back })}${askBack(ctx, { ...r, ai, plain: true, action: `/learn/answer/${id}`, said: words, cancel: [`/learn/skip/${id}`, 'Cancel'] })}` };
  const st = studyOf(ctx);
  if (r.quiz) {
    const t = findTopic(st, r.quiz.topic);
    if (!t) return { title: 'Quiz', body: html`${pageHeader({ title: 'Quiz', back })}<p class="empty">This topic is not there any more.</p>` };
    return { title: `Quiz: ${t.name}`, body: html`${pageHeader({ title: `Quiz: ${t.name}`, sub: r.quiz.intro, back })}${writtenBy(ai)}${youAsked(words)}<section class="card">
<dl class="doc-facts"><dt>Questions</dt><dd>${plural(t.questions.length, 'question')} from your notes${t.due ? `, ${t.due} due` : ''}</dd><dt>Counts as review</dt><dd>Yes, your ratings set the next dates</dd></dl>
<div class="row-actions">${t.questions.length ? html`<a class="btn btn-primary" href="/learn/review?mode=quiz&topic=${t.slug}">Start quiz</a>` : ''}${cancel('Cancel')}</div></section>
${r.quiz.questions.length ? html`<section class="card"><h2>New questions from ${ai.name}</h2><form method="post" action="/learn/save/${id}" class="stack-form">${c}<input type="hidden" name="topic" value="${t.slug}"><input type="hidden" name="what" value="questions">${checks(r.quiz.questions)}
<div class="row-actions"><button type="submit" class="btn btn-secondary">Add ${plural(r.quiz.questions.length, 'new question')}</button></div></form></section>` : ''}` };
  }
  const a = r.answer;
  if (one) {
    const name = findTopic(st, one.topic ?? '')?.name ?? one.newTopic;
    const s = a.questions[0]?.a;
    return { title: one.q, body: html`${pageHeader({ title: one.q, sub: `${answerOf(ai)}. It goes under ${name} when you save.`, back })}${writtenBy(ai)}${youAsked(words)}
<section class="card">${s ? html`<p><strong>Short answer:</strong> ${s}</p>` : ''}<div class="report">${renderMarkdown(a.answer)}</div>${a.sources ? html`<p class="note">Sources: <span class="private">${a.sources}</span></p>` : ''}</section>
<div class="row-actions"><form method="post" action="/learn/save/${id}">${c}<button type="submit" name="what" value="one" class="btn btn-primary">Save</button></form>${cancel('Don’t save')}</div>` };
  }
  const pickTopic = a.topic || '__new';
  const into = a.topic ? findTopic(st, a.topic)?.name ?? a.newTopic : a.newTopic;
  return {
    title: a.title,
    body: html`${pageHeader({ title: a.title, sub: `${answerOf(ai)}. It goes under ${into} when you save.`, back })}${writtenBy(ai)}${youAsked(words)}
<section class="card"><div class="report">${renderMarkdown(a.answer)}</div>${a.sources ? html`<p class="note">Sources: <span class="private">${a.sources}</span></p>` : ''}</section>
<form method="post" action="/learn/save/${id}" class="card stack-form" id="save">${c}${a.questions.length ? checks(a.questions) : ''}
<label for="s-topic">Topic</label><select id="s-topic" name="topic">${st.topics.map((t) => html`<option value="${t.slug}"${t.slug === pickTopic ? html` selected` : ''}>${t.name}</option>`)}<option value="__new"${pickTopic === '__new' ? html` selected` : ''}>New topic…</option></select>
<label for="s-new">New topic name (when “New topic” is picked)</label><input id="s-new" name="newTopic" value="${a.topic ? '' : a.newTopic}">
<div class="row-actions"><button type="submit" name="what" value="all" class="btn btn-primary">Save</button><button type="submit" name="what" value="note" class="btn btn-secondary">Save the note only</button></div></form>
<div class="row-actions">${cancel('Don’t save')}<a class="btn btn-quiet" href="${back[0]}#ask">Ask a follow-up</a></div>`,
  };
}
