// The Study notes tab: GET /learn (tiles, Start review, the Ask Claude box, topic cards), GET /learn/<topic> (notes,
// questions with their answers, Review this topic, Ask Claude) and the Home card. Plain links and forms, so it works
// without JavaScript. Question, review and the forms are in study-card.mjs; the write path is study-wiring.mjs.
import { askedCard } from './asked-card.mjs';
import { html, badge, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { pageNotice } from '../preview.mjs';
import { plural } from '../text.mjs';
import { daysBetween } from '../dates.mjs';
import { renderMarkdown } from '../md.mjs';
import { FileTooBigError } from '../files.mjs';
import { loadStudy, findTopic, shortAnswer } from '../data/study.mjs';
import { speakControls, askButton } from './speak.mjs';
import { aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const short = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const ASK_NOTES = { empty: 'Please say or type something first.', claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>` };
export const SAID = /^(?:Saved|Added|Deleted|Created|Changed|Nothing was saved)[^<>]{0,300}$/;
export const BACK = ['/learn', 'Study notes'];

// The study data, or { tooBig } when a file is over 5 MB.
export function studyOf(ctx) {
  try { return loadStudy(ctx.dataDir, ctx.today); } catch (err) {
    if (err instanceof FileTooBigError) return { tooBig: err.file, topics: [], log: [], due: 0, count: 0, streak: 0 };
    throw err;
  }
}

// "Studied yesterday", "Studied 5 days ago", "Not studied yet".
export function studiedText(today, last) {
  if (!last) return 'Not studied yet';
  const d = daysBetween(last, today);
  if (d <= 0) return 'Studied today';
  if (d === 1) return 'Studied yesterday';
  if (d < 14) return `Studied ${d} days ago`;
  if (d < 60) return `Studied ${plural(Math.floor(d / 7), 'week')} ago`;
  return `Studied ${plural(Math.floor(d / 30), 'month')} ago`;
}
// "Due", "Tomorrow", "In 6 days".
export function dueBadge(today, q) {
  if (q.due) return badge('Due', 'warn');
  const d = daysBetween(today, q.next);
  return badge(d === 1 ? 'Tomorrow' : `In ${plural(d, 'day')}`, 'neutral');
}

// The Ask Claude box of the tab. topic: the slug of the topic page it sits on.
export function studyAsk(ctx, { topic = '', chips = [] } = {}) {
  const said = ctx.query?.get?.('ask');
  const ai = aiOfTask(ctx, 'learn-ask');
  return html`<section class="card ask-box" id="ask" aria-labelledby="ask-h"><h2 id="ask-h">Ask ${ai.name}${betaBadge(ai)}</h2>
<p class="note">Say it or type it. ${ai.Name} does the work and shows you what it will save. Nothing is saved until you press Save.${goesTo(ai)}</p>
${said && Object.hasOwn(ASK_NOTES, said) ? notice(ASK_NOTES[said], 'info') : ''}
<form method="post" action="/learn/ask" class="stack-form ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}${topic ? html`<input type="hidden" name="topic" value="${topic}">` : ''}
<label for="learn-ask" class="sr-only">Message to ${ai.name}</label><textarea id="learn-ask" name="text" rows="2" maxlength="1000" placeholder="Say it or type it.${chips[0] ? ` For example: ${chips[0]}` : ''}"></textarea>
${speakControls('learn-ask', { submit: askButton(undefined, ai), ai })}
${chips.length ? html`<div class="chip-row">${chips.map((c) => html`<button type="submit" name="text" value="${c}" class="chip">${c}</button>`)}</div>` : ''}</form></section>${askedCard(ctx, 'learn', topic)}`;
}

// The answer of a question as HTML, and the button that asks Claude for a missing one.
export const answerHtml = (q) => (q.body ? renderMarkdown(q.body) : html`<p>No answer saved yet.</p>`);
export const fillButton = (ctx, topic, id) => html`<form method="post" action="/learn/fill/${topic}/${id}">${csrfInput(ctx.csrf)}${aiField(aiOfTask(ctx, 'learn-ask'))}<button type="submit" class="btn btn-sm btn-primary">Ask ${aiOfTask(ctx, 'learn-ask').name} for the answer${betaBadge(aiOfTask(ctx, 'learn-ask'))}</button>${goesTo(aiOfTask(ctx, 'learn-ask'))}</form>`;

const saidNote = (ctx) => { const s = ctx.query?.get('said') ?? ''; return SAID.test(s) ? notice(s, 'success') : ''; };

export function render(ctx) {
  const head = pageHeader({ title: 'Study notes', sub: 'Keep what you learn, and review it before you forget.' });
  const st = studyOf(ctx);
  const top = html`${pageNotice(ctx.map, 'learn') ?? ''}${head}${saidNote(ctx)}`;
  if (st.tooBig) return { title: 'Study notes', body: html`${top}${tooBigNote(st.tooBig)}` };
  const adds = html`<a class="btn btn-secondary" href="/learn/new">+ Add a question</a><a class="btn btn-secondary" href="/learn/new-topic">+ New topic</a>`;
  if (!st.topics.length) {
    return { title: 'Study notes', body: html`${top}<section class="card empty-state"><h2>Nothing to study yet.</h2><p class="empty">Ask ${aiOfTask(ctx, 'learn-ask').name} anything you are learning. It answers, files it under a topic, and makes review questions for you.</p>
<div class="row-actions">${adds}</div></section>${studyAsk(ctx, { chips: ['Explain compound interest simply'] })}` };
  }
  const tile = (label, v, cls = '') => html`<div class="stat${cls}"><span class="stat-label">${label}</span><span class="stat-value">${v}</span></div>`;
  const tiles = html`<div class="stat-grid">${tile('Due today', st.due, st.due ? ' rem-hot' : '')}${tile('Topics', st.topics.length)}${tile('Questions saved', st.count)}${tile('Streak', plural(st.streak, 'day'))}</div>`;
  const buttons = html`<div class="row-actions doc-buttons"><a class="btn btn-primary" href="/learn/review">Start review${st.due ? ` (${st.due})` : ''}</a>${adds}</div>`;
  const first = st.topics[0]?.name ?? 'German';
  const chips = [`Explain a hard part of ${first}`, `Quiz me on ${first}`, `Summarise my ${st.topics.at(-1).name} notes`];
  const cards = html`<h2>Topics</h2><ul class="topic-grid">${st.topics.map((t) => html`<li class="card topic-card"><a class="doc-title" href="/learn/${t.slug}">${t.name}</a>
<span class="doc-meta">${plural(t.notes, 'note')} · ${plural(t.questions.length, 'question')}</span><span class="doc-meta">${studiedText(ctx.today, t.last)}</span>
${t.questions.length ? html`<a class="topic-answers" href="/learn/${t.slug}#questions">${t.questions.length === 1 ? 'See the question and answer' : `See ${t.questions.length} questions and answers`}</a>` : ''}
<span>${t.due ? badge(`${t.due} due`, 'warn') : badge('Nothing due', 'neutral')}</span></li>`)}</ul>`;
  return { title: 'Study notes', body: html`${top}${tiles}${buttons}${studyAsk(ctx, { chips })}${cards}` };
}

// GET /learn/<topic>: each question with its short answer (the full one folded), then the notes.
export function renderTopic(ctx) {
  const st = studyOf(ctx);
  const t = findTopic(st, ctx.params.topic);
  if (!t) return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: BACK })}<p class="empty">This topic is not there any more.</p>` };
  const sub = `${plural(t.notes, 'note')} · ${plural(t.questions.length, 'question')} · ${t.due} due today`;
  const notesText = (/^## Notes\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(t.text)?.[1] ?? t.text.replace(/^#[^\n]*\n/, '')).trim();
  const notes = html`<section class="card"><h2>Notes</h2>${notesText ? html`<div class="report">${renderMarkdown(notesText, { headingOffset: 0 })}</div>` : html`<p class="note">No notes yet. Ask ${aiOfTask(ctx, 'learn-ask').name} below and save the answer here.</p>`}</section>`;
  const item = (q) => {
    const { short, more, empty } = shortAnswer(q.body);
    const link = html`<a href="/learn/${t.slug}/${q.id}">Open this question</a>`;
    return html`<li class="doc-item q-item"><div class="q-head"><h3 class="doc-title">${q.q}</h3><span class="doc-badges">${dueBadge(ctx.today, q)}</span></div>
<p class="q-short">${short ? html`<strong>Short answer:</strong> ${short}` : empty ? 'No answer saved yet.' : 'No short answer. Open the full answer.'}</p>${empty ? fillButton(ctx, t.slug, q.id) : ''}
${more && !empty ? html`<details class="q-fold"><summary><span class="q-show">Show full answer</span><span class="q-hide">Hide full answer</span></summary><div class="report">${renderMarkdown(q.body)}</div><p>${link}</p></details>` : html`<p>${link}</p>`}</li>`;
  };
  const qs = html`<section class="card" id="questions"><h2>Questions and answers</h2>${t.questions.length ? html`<ul class="doc-list">${t.questions.map(item)}</ul>` : html`<p class="note">No questions yet.</p>`}</section>`;
  return {
    title: t.name,
    body: html`${pageHeader({ title: t.name, sub, back: BACK })}${saidNote(ctx)}
<div class="row-actions doc-buttons"><a class="btn btn-primary" href="/learn/review?topic=${t.slug}">Review this topic${t.due ? ` (${t.due})` : ''}</a><a class="btn btn-secondary" href="/learn/new?topic=${t.slug}">+ Add a question</a><a class="btn btn-quiet" href="/learn/${t.slug}/name">Change name or delete</a></div>
${qs}${notes}${studyAsk(ctx, { topic: t.slug, chips: [`Explain the next thing I should learn in ${t.name}`, 'Quiz me on this topic'] })}`,
  };
}

// The Home card: reviews due today, linked to the review.
export function homeCard(ctx) {
  const st = studyOf(ctx);
  if (st.tooBig || !st.due) return '';
  return html`<section class="card doc-home"><h2>Study notes</h2><p>${plural(st.due, 'question')} to review today.${st.streak ? ` Streak: ${plural(st.streak, 'day')}.` : ''}</p>
<a class="btn btn-sm btn-primary" href="/learn/review">Start review</a></section>`;
}
