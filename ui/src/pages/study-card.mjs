// Study notes, one card at a time: GET /learn/review (due questions, Show answer, Again / Hard / Good / Easy, done and
// nothing-due screens), /learn/<topic>/<q> (question, answer, next review, history), its edit and delete pages, and the
// forms /learn/new (Add a question, with the Ask box that fills it), /learn/new-topic and /learn/<topic>/name.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { plural } from '../text.mjs';
import { daysBetween } from '../dates.mjs';
import { findTopic, findQuestion, nextGap, shortAnswer, RATINGS } from '../data/study.mjs';
import { studyOf, short, dueBadge, answerHtml, fillButton, BACK } from './study.mjs';
import { fillBox, fillState, filledClass, filledMark, speakControls } from './speak.mjs';
import { aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';
import { sayHere } from '../phone/words.mjs';

const LABEL = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };
const when = (n) => (n === 1 ? 'tomorrow' : `in ${plural(n, 'day')}`);
const err = (e, id) => (e ? html`<div class="notice notice-danger" role="alert" id="${id}">${e}</div>` : '');
const notFound = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: BACK })}<p class="empty">This question is not there any more.</p>` });

// The review queue: { queue, done (ratings today), topic }. mode: '' due only, 'all' everything not reviewed today, 'again'.
// 'quiz': every question of the topic once, also the ones reviewed today; from is how many reviews there were when it began.
export function reviewQueue(st, today, { topic = '', mode = '', from = 0 } = {}) {
  const todays = st.log.filter((r) => r.date === today && (!topic || r.topic === topic)).slice(mode === 'quiz' ? from : 0);
  const lastToday = new Map(todays.map((r) => [`${r.topic}/${r.id}`, r.rating]));
  const all = st.topics.filter((t) => !topic || t.slug === topic).flatMap((t) => t.questions.map((q) => ({ ...q, topic: t.slug, topicName: t.name })));
  const pick = mode === 'again' ? (q) => lastToday.get(`${q.topic}/${q.id}`) === 'again'
    : mode === 'all' || mode === 'quiz' ? (q) => !lastToday.has(`${q.topic}/${q.id}`) : (q) => q.due;
  const queue = all.filter(pick).sort((a, b) => (a.next || '').localeCompare(b.next || '') || a.topic.localeCompare(b.topic));
  const later = all.filter((q) => q.next > today).map((q) => q.next).sort();
  return { queue, done: todays, next: later[0] ?? '', nextCount: later.filter((d) => d === later[0]).length };
}

// GET /learn/review?topic=&mode=
export function renderReview(ctx) {
  const st = studyOf(ctx);
  const topic = findTopic(st, ctx.query?.get('topic') ?? '')?.slug ?? '';
  const mode = ['all', 'again', 'quiz'].includes(ctx.query?.get('mode')) ? ctx.query.get('mode') : '';
  const asked = ctx.query?.get('from') ?? '';
  const from = /^\d{1,5}$/.test(asked) ? Number(asked) : st.log.filter((r) => r.date === ctx.today && (!topic || r.topic === topic)).length;
  const { queue, done, next, nextCount } = reviewQueue(st, ctx.today, { topic, mode, from });
  const nextText = next ? `${daysBetween(ctx.today, next) === 1 ? 'tomorrow' : short(next)}, ${plural(nextCount, 'question')}` : 'nothing planned yet';
  const back = topic ? [`/learn/${topic}`, findTopic(st, topic).name] : BACK;
  if (!queue.length && !done.length) {
    return { title: 'Nothing due today', body: html`${pageHeader({ title: 'Nothing due today', sub: `You are up to date. Next review: ${nextText}.`, back })}
<div class="row-actions">${st.count ? html`<a class="btn btn-primary" href="/learn/review?mode=quiz${topic ? `&topic=${topic}` : ''}">Quiz me anyway</a>` : ''}<a class="btn btn-quiet" href="${back[0]}">Back</a></div>` };
  }
  if (!queue.length) {
    const n = Object.fromEntries(RATINGS.map((r) => [r, done.filter((x) => x.rating === r).length]));
    const again = new Set(done.filter((x) => x.rating === 'again').map((x) => `${x.topic}/${x.id}`));
    const stillAgain = [...again].filter((k) => done.filter((x) => `${x.topic}/${x.id}` === k).at(-1).rating === 'again').length;
    return { title: 'Done for today', body: html`${pageHeader({ title: 'Done for today', back })}<section class="card"><p class="stat-value">${plural(done.length, 'review')}</p>
<p>${RATINGS.map((r) => `${LABEL[r]} ${n[r]}`).join(' · ')}. Streak: ${plural(st.streak, 'day')}.</p><p>Next review: ${nextText}.</p>
<div class="row-actions"><a class="btn btn-primary" href="${back[0]}">Back to ${back[1]}</a>${stillAgain && mode !== 'again' ? html`<a class="btn btn-secondary" href="/learn/review?mode=again${topic ? `&topic=${topic}` : ''}">Review the ${plural(stillAgain, '“Again” card')} now</a>` : ''}</div></section>` };
  }
  const q = queue[0];
  const c = csrfInput(ctx.csrf);
  const keep = html`${topic ? html`<input type="hidden" name="back_topic" value="${topic}">` : ''}${mode ? html`<input type="hidden" name="mode" value="${mode}">` : ''}${mode === 'quiz' ? html`<input type="hidden" name="from" value="${from}">` : ''}`;
  return {
    title: 'Review',
    body: html`${pageHeader({ title: 'Review', sub: `Card ${done.length + 1} of ${done.length + queue.length} · ${q.topicName}`, back })}
<section class="card review-card"><h2 class="review-q">${q.q}</h2>
<details class="review-answer"><summary class="btn btn-primary">Show answer</summary><div class="report">${answerHtml(q)}</div>
<form method="post" action="/learn/rate/${q.topic}/${q.id}" class="rate-form">${c}${keep}<fieldset><legend>How well did you remember it?</legend><div class="rate-row">
${RATINGS.map((r) => html`<button type="submit" name="rating" value="${r}" class="btn rate-${r}"><strong>${LABEL[r]}</strong><span>${when(nextGap(r, q.gap))}</span></button>`)}</div></fieldset></form></details></section>
<p class="note"><a href="${back[0]}">Stop for now.</a> Progress is kept.</p>`,
  };
}

// GET /learn/<topic>/<q>
export function renderQuestion(ctx) {
  const st = studyOf(ctx);
  const t = findTopic(st, ctx.params.topic);
  const q = findQuestion(t, ctx.params.q);
  if (!q) return notFound();
  const hist = st.log.filter((r) => r.topic === t.slug && r.id === q.id).reverse().slice(0, 30);
  return {
    title: q.q,
    body: html`${pageHeader({ title: q.q, back: [`/learn/${t.slug}`, t.name] })}<div class="doc-two"><section class="card"><h2>Answer</h2>
<div class="report">${answerHtml(q)}</div>${shortAnswer(q.body).empty ? fillButton(ctx, t.slug, q.id) : ''}</section>
<aside class="card doc-side"><dl class="doc-facts"><dt>Source</dt><dd>${q.source || 'Not noted'}</dd>
<dt>Next review</dt><dd>${q.next ? (q.due ? 'Today' : short(q.next)) : 'Today'} ${dueBadge(ctx.today, q)}</dd><dt>Gap now</dt><dd>${q.gap ? plural(q.gap, 'day') : 'New'}</dd></dl>
<h3>History</h3>${hist.length ? html`<ul class="plain-list">${hist.map((h) => html`<li><strong>${LABEL[h.rating]}</strong> ${short(h.date)} ${h.date.slice(0, 4)}</li>`)}</ul>` : html`<p class="note">Not reviewed yet.</p>`}
<div class="row-actions"><a class="btn btn-sm btn-secondary" href="/learn/${t.slug}/${q.id}/edit">Edit</a><a class="btn btn-sm btn-quiet" href="/learn/${t.slug}/${q.id}/delete">Delete</a></div></aside></div>`,
  };
}

export function renderDelete(ctx) {
  const st = studyOf(ctx);
  const t = findTopic(st, ctx.params.topic);
  const q = findQuestion(t, ctx.params.q);
  if (!q) return notFound();
  return { title: 'Delete this question?', body: html`${pageHeader({ title: 'Delete this question?', back: [`/learn/${t.slug}/${q.id}`, 'Question'] })}<section class="card confirm">
<p>“${q.q}” and its review history are removed. You cannot undo it.</p>
<div class="confirm-buttons"><form method="post" action="/learn/delete/${t.slug}/${q.id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-danger">Delete</button></form><a class="btn btn-quiet" href="/learn/${t.slug}/${q.id}">Keep</a></div></section>` };
}

export function renderEdit(ctx, { v, error } = {}) {
  const st = studyOf(ctx);
  const t = findTopic(st, ctx.params.topic);
  const q = findQuestion(t, ctx.params.q);
  if (!q) return notFound();
  const val = v ?? { q: q.q, body: q.body, source: q.source };
  return { status: error ? 400 : 200, title: 'Edit question', body: html`${pageHeader({ title: 'Edit question', back: [`/learn/${t.slug}/${q.id}`, 'Question'] })}${err(error, 'q-err')}
<form method="post" action="/learn/edit/${t.slug}/${q.id}" class="card stack-form">${csrfInput(ctx.csrf)}
<label for="q-q">Question</label><input id="q-q" name="q" value="${val.q}" maxlength="300" required>
<label for="q-body">Answer</label><textarea id="q-body" name="body" rows="10" maxlength="20000">${val.body}</textarea>
<label for="q-src">Source (optional)</label><input id="q-src" name="source" value="${val.source}" maxlength="200">
<div class="row-actions"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/learn/${t.slug}/${q.id}">Cancel</a></div></form>` };
}

// GET /learn/new?topic= (and again with the error after a refused POST). Claude's fill gives a topic name: an existing
// topic of that name is picked, else "New topic" with the name filled in.
export function renderNew(ctx, { v, error } = {}) {
  const st = studyOf(ctx);
  const fs = v || error ? { v: {}, filled: new Set(), note: '' } : fillState(ctx, 'learn-add');
  const val = v ?? { ...fs.v };
  if (!v) {
    const named = fs.v.topic ? st.topics.find((t) => t.name.toLowerCase() === fs.v.topic.toLowerCase()) : null;
    val.topic = named ? named.slug : fs.v.topic ? '__new' : (findTopic(st, ctx.query?.get('topic') ?? '')?.slug ?? st.topics[0]?.slug ?? '__new');
    val.newTopic = named ? '' : fs.v.topic ?? '';
  }
  const f = fs;
  return {
    status: error ? 400 : 200, title: 'Add a question',
    body: html`${pageHeader({ title: 'Add a question', back: BACK })}
${fillBox(ctx, 'learn-add', { placeholder: 'German: what does zwischen mean? Answer: between, and it is a two-way preposition' })}${f.note}${err(error, 'q-err')}
<form method="post" action="/learn/new" class="card doc-form" id="q-form">${csrfInput(ctx.csrf)}${aiField(aiOfTask(ctx, 'learn-ask'))}
<label>Topic${filledMark(f, 'topic')} <select name="topic" class="${filledClass(f, 'topic').trim()}">${st.topics.map((t) => html`<option value="${t.slug}"${t.slug === val.topic ? html` selected` : ''}>${t.name}</option>`)}<option value="__new"${val.topic === '__new' ? html` selected` : ''}>New topic…</option></select></label>
<label>New topic name (when “New topic” is picked) <input name="newTopic" value="${val.newTopic ?? ''}" class="${filledClass(f, 'topic').trim()}"></label>
<label class="wide">Question${filledMark(f, 'question')} <input name="question" value="${val.question ?? ''}" maxlength="300" required class="${filledClass(f, 'question').trim()}"${error ? html` aria-describedby="q-err"` : ''}></label>
<label class="wide">Answer (leave it empty and ${aiOfTask(ctx, 'learn-ask').name} writes it)${betaBadge(aiOfTask(ctx, 'learn-ask'))}${goesTo(aiOfTask(ctx, 'learn-ask'))}${filledMark(f, 'answer')} <textarea name="answer" rows="5" maxlength="8000" class="${filledClass(f, 'answer').trim()}">${val.answer ?? ''}</textarea></label>
<label class="wide">Source (optional)${filledMark(f, 'source')} <input name="source" value="${val.source ?? ''}" maxlength="200" class="${filledClass(f, 'source').trim()}"></label>
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/learn">Cancel</a></div></form>
<p class="note">Or <a href="/learn#ask">ask ${aiOfTask(ctx, 'learn-ask').name} a study question</a> and it is saved here with questions.</p>`,
  };
}

export function renderNewTopic(ctx, { v = {}, error = '' } = {}) {
  const ai = aiOfTask(ctx, 'learn-ask');
  return { status: error ? 400 : 200, title: 'New topic', body: html`${pageHeader({ title: 'New topic', back: BACK })}${err(error, 't-err')}
<form method="post" action="/learn/new-topic" class="card stack-form">${csrfInput(ctx.csrf)}${aiField(ai)}
<label for="t-name">Name</label><input id="t-name" name="name" value="${v.name ?? ''}" required placeholder="German B1">
<label for="t-goal">What do you want to learn? (optional, ${ai.name} can start your first notes)</label><textarea id="t-goal" name="goal" rows="3" maxlength="400" placeholder="Say it or type it. For example: speak German at work by summer">${v.goal ?? ''}</textarea>
${speakControls('t-goal', { auto: false, ai })}
<label class="check"><input type="checkbox" name="starter" value="1"${v.starter ? html` checked` : ''}> Ask ${ai.name} to write 5 starter questions${betaBadge(ai)}</label>${ai.id === 'claude' || !ai.receiver ? '' : html`<p class="note">To write them, your words go to ${ai.receiver}.</p>`}
<div class="row-actions"><button type="submit" class="btn btn-primary">Create</button><a class="btn btn-quiet" href="/learn">Cancel</a></div></form>` };
}

export function renderRetitle(ctx, { error = '', name = '' } = {}) {
  const t = findTopic(studyOf(ctx), ctx.params.topic);
  if (!t) return notFound();
  return { status: error ? 400 : 200, title: `Change or delete ${t.name}`, body: html`${pageHeader({ title: `Change or delete ${t.name}`, back: [`/learn/${t.slug}`, t.name] })}${error ? notice(error, 'danger') : ''}
<form method="post" action="/learn/name/${t.slug}" class="card stack-form">${csrfInput(ctx.csrf)}
<label for="t-name">Name</label><input id="t-name" name="name" value="${name || t.name}" required>
<div class="row-actions"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/learn/${t.slug}">Cancel</a></div></form>
<form method="post" action="/learn/drop/${t.slug}" class="card stack-form" id="delete-topic">${csrfInput(ctx.csrf)}<h2>Delete this topic</h2>
<p>The topic, its notes and its ${t.questions.length} ${t.questions.length === 1 ? 'question' : 'questions'} leave the app. The files are kept in the folder data/learning/_deleted on ${sayHere('this Mac')}, until you empty it.</p>
<label class="check"><input type="checkbox" name="sure" value="1" required> Yes, delete ${t.name}</label>
<div class="row-actions"><button type="submit" class="btn btn-danger">Delete the topic</button></div></form>` };
}
