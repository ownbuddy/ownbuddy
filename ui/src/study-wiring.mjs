// The Study notes tab's write path and pages. Plain forms, so everything works without JavaScript.
// POST /learn/new adds a question; /learn/new-topic makes a topic; /learn/rate/<topic>/<q> rates a review card;
// /learn/<edit|delete>/<topic>/<q> changes one; /learn/name/<topic>; /learn/ask starts Claude on the Ask box;
// /learn/<save|skip|answer>/<run id> keeps, drops or answers Claude's result.
// Same guards as the other write routes: origin check, double submit CSRF token, form body only.
import { underHeader, wasDeleted } from './pages/you-asked.mjs';
import { join } from 'node:path';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one, askText } from './http.mjs';
import { RUN_ID } from './routes.mjs';
import { isOn } from './modules.mjs';
import { TOPIC_ID, Q_ID, RATINGS, loadStudy, findTopic, rate, addQuestion, fillAnswer, shortAnswer, findQuestion, editQuestion, deleteQuestion, createTopic, retitleTopic, deleteTopic, addNote } from './data/study.mjs';
import { nameSlug } from './data/name-slug.mjs';
import { cellText } from './data/table-write.mjs';
import { addFillForm } from './data/fill-forms.mjs';
import { createDecisions } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { withAnswer } from './pages/ask-back.mjs';
import { offPage } from './pages/module-off.mjs';
import { html } from './html.mjs';
import { notice } from './components.mjs';
import { render as renderList, renderTopic } from './pages/study.mjs';
import { renderReview, renderQuestion, renderDelete, renderEdit, renderNew, renderNewTopic, renderRetitle } from './pages/study-card.mjs';
import { renderAsk, readResult } from './pages/study-claude.mjs';
import { aiOfRun } from './ai-words.mjs';
import { AiChanged, checkNamed, changedPage } from './pages/named-ai.mjs';
import { logWords } from './phone/request.mjs';

addFillForm('learn-add', {
  module: 'learn', thing: 'a study question with its answer', href: () => '/learn/new',
  fields: {
    topic: { label: 'topic name, short, like German B1', max: 60 },
    question: { label: 'the question', max: 300 },
    answer: { label: 'the answer, in plain words; when they gave none, write a correct one yourself in one or two short sentences', max: 8000, multiline: true },
    source: { label: 'where it comes from, if said', max: 200 },
  },
});

export const LEARN_POST = new RegExp(`^/learn/(?:new|new-topic|ask|(rate|edit|delete|fill)/(${TOPIC_ID})/(${Q_ID})|name/(${TOPIC_ID})|(save|skip|answer)/(${RUN_ID})|drop/(${TOPIC_ID}))$`);
const GET_RUN = new RegExp(`^/learn/ask/(${RUN_ID})$`);
const GET_ONE = new RegExp(`^/learn/(${TOPIC_ID})(?:/(name)|/(${Q_ID})(?:/(edit|delete))?)?$`);
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
class FormError extends Error {}

export function createStudyWiring({ dataDir, getRuns, today, modules, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(join(dataDir, 'ui-state'));
  const guard = (fn) => {
    try { return fn(); } catch (err) {
      if (err.message === 'not found') throw new HttpError(404, 'This question is not there any more. Please reload the page.');
      if (err.message === 'too big') throw new HttpError(409, 'This study file is too big to change here (over 5 MB).');
      if (err.message === 'twice') throw new FormError('This is there already.');
      if (err.message === 'empty') throw new FormError('Add the question and its answer.');
      throw err;
    }
  };
  // The topic slug a form picked: an existing one, or a new topic made from its name.
  // A long name is refused, with the text kept on the page. It is never cut without saying.
  const checkName = (name) => {
    const n = String(name ?? '').trim();
    if (n.length > 60) throw new FormError(`A topic name can have 60 characters. This one has ${n.length}, so nothing was saved: ${n}`);
  };
  const topicFor = (pick, name) => {
    const st = loadStudy(dataDir, today());
    const n = String(name ?? '').trim(); // a typed new name wins over the list, which always shows something
    checkName(n);
    if (!n && pick !== '__new' && findTopic(st, pick)) return pick;
    if (!n) throw new FormError('Pick a topic, or type the new topic name.');
    const same = st.topics.find((t) => t.name.toLowerCase() === n.toLowerCase() || t.slug === nameSlug(n, 40));
    return same ? same.slug : guard(() => createTopic(dataDir, n));
  };
  const startAsk = (fields, params, from, close) => { // close() ends the older task, only once the new run is there. from: { after: id } for an answer or "Try again"
    checkNamed(getRuns(), fields, 'learn-ask', params, { from, back: params.topic ? `/learn/${params.topic}` : '/learn' });
    if (!ready('learn-ask', params, from)) return `${params.topic ? `/learn/${params.topic}` : '/learn'}?ask=claude#ask`;
    const st = loadStudy(dataDir, today());
    const words = String(params.text).toLowerCase();
    const about = findTopic(st, params.topic ?? '') ?? st.topics.find((t) => words.includes(t.name.toLowerCase()));
    const notes = about ? `${about.text}\n\nSaved questions:\n${about.questions.map((q) => `- ${q.q}`).join('\n')}`.slice(0, 8000) : '';
    const s = getRuns().start('learn-ask', { ...params, topics: st.topics.map((t) => ({ slug: t.slug, name: t.name })), ...(notes ? { notes } : {}) }, from);
    if (!s.ok) throw new HttpError(400, s.error);
    close?.();
    return `/learn/ask/${s.run.id}`;
  };
  // Claude answers one question: a new one, or a saved one without an answer (id).
  const askOne = (fields, x, from) => startAsk(fields, { text: `Answer this study question so I can keep it: ${x.q}${x.newTopic ? ` (topic: ${x.newTopic})` : ''}`, ...(x.topic ? { topic: x.topic } : {}), one: x }, from);
  const claimRun = (id) => {
    const run = getRuns().get(id);
    if (!run || run.kind !== 'learn-ask' || run.status !== 'done') throw new HttpError(404, 'This answer is not known.');
    if (decisions.all()[id]) throw new HttpError(409, 'This answer was saved or cancelled already.');
    const r = readResult(getRuns(), id);
    if (!r) throw new HttpError(409, 'This answer could not be read. Please ask again.');
    return { run, r };
  };

  async function act(req, path, csrf) {
    checkOrigin(req);
    checkContentType(req.headers);
    const f = await readForm(req);
    checkToken(req, f, csrf);
    req.lastForm = f;
    const now = today();
    const again = String(one(f, 'after') ?? ''); // "Try again" names the run that failed; only a study run that did not finish counts
    const old = again ? getRuns().get(again) : null;
    const from = old?.kind === 'learn-ask' && ['failed', 'interrupted', 'cancelled'].includes(old.status) ? { after: again } : undefined;
    if (path === '/learn/new') {
      const q = String(one(f, 'question') ?? '').trim(); const a = String(one(f, 'answer') ?? '').trim();
      if (q && !a) checkNamed(getRuns(), f, 'learn-ask', {}, { back: '/learn/new' }); // the page said which AI writes the answer
      if (q && !a && ready.quietly('learn-ask', {})) { // no answer: Claude writes it, and it is saved after a look
        const st = loadStudy(dataDir, now);
        checkName(one(f, 'newTopic'));
        const name = cellText(one(f, 'newTopic') ?? '', 60);
        const topic = (name ? st.topics.find((t) => t.name.toLowerCase() === name.toLowerCase()) : findTopic(st, one(f, 'topic') ?? ''))?.slug ?? '';
        if (!topic && !name) throw new FormError('Pick a topic, or type the new topic name.');
        const same = findTopic(st, topic)?.questions.find((x) => x.q.toLowerCase() === cellText(q, 300).toLowerCase());
        if (same && !shortAnswer(same.body).empty) throw new FormError('This is there already.');
        return askOne(f, { q: cellText(q, 300), topic, newTopic: topic ? '' : name, source: cellText(one(f, 'source') ?? '', 200) }, from);
      }
      if (!q || !a) throw new FormError('Add the question and its answer.');
      const slug = topicFor(one(f, 'topic'), one(f, 'newTopic'));
      const id = guard(() => addQuestion(dataDir, slug, { q, a, source: one(f, 'source') ?? '' }, now));
      return said(`/learn/${slug}/${id}`, 'Saved. First review tomorrow.');
    }
    if (path === '/learn/new-topic') {
      checkName(one(f, 'name'));
      if (!String(one(f, 'name') ?? '').trim()) throw new FormError('Type a name for the topic.');
      if (one(f, 'starter') === '1') checkNamed(getRuns(), f, 'learn-ask', {}, { back: '/learn/new-topic' }); // before the topic is made
      const slug = guard(() => createTopic(dataDir, one(f, 'name') ?? '', one(f, 'goal') ?? ''));
      if (one(f, 'starter') === '1') {
        const name = String(one(f, 'name')).trim();
        return startAsk(f, { text: `Write 5 starter questions for my new topic ${name}.${one(f, 'goal') ? ` What I want to learn: ${String(one(f, 'goal')).slice(0, 400)}` : ''}`, topic: slug });
      }
      return said(`/learn/${slug}`, 'Created the topic.');
    }
    if (path === '/learn/ask') {
      const text = askText(f).slice(0, 1000);
      const topic = new RegExp(`^${TOPIC_ID}$`).test(one(f, 'topic') ?? '') ? one(f, 'topic') : '';
      if (!text) return `${topic ? `/learn/${topic}` : '/learn'}?ask=empty#ask`;
      return startAsk(f, { text, ...(topic ? { topic } : {}) }, from);
    }
    const [, verb, slug, qid, nameSlug, rverb, rid, dropSlug] = LEARN_POST.exec(path);
    if (verb === 'rate') {
      const rating = one(f, 'rating');
      if (!RATINGS.includes(rating)) throw new HttpError(400, 'Pick Again, Hard, Good or Easy.');
      guard(() => rate(dataDir, slug, qid, rating, now));
      const q = new URLSearchParams();
      if (new RegExp(`^${TOPIC_ID}$`).test(one(f, 'back_topic') ?? '')) q.set('topic', one(f, 'back_topic'));
      if (['all', 'again', 'quiz'].includes(one(f, 'mode'))) q.set('mode', one(f, 'mode'));
      if (one(f, 'mode') === 'quiz' && /^\d{1,5}$/.test(one(f, 'from') ?? '')) q.set('from', one(f, 'from'));
      return `/learn/review${q.size ? `?${q}` : ''}`;
    }
    if (verb === 'fill') {
      const q = findQuestion(findTopic(loadStudy(dataDir, now), slug), qid);
      if (!q) throw new HttpError(404, 'This question is not there any more. Please reload the page.');
      return askOne(f, { q: q.q, topic: slug, id: qid }, from);
    }
    if (verb === 'edit') {
      const id = guard(() => editQuestion(dataDir, slug, qid, { q: one(f, 'q'), body: one(f, 'body'), source: one(f, 'source') ?? '' }));
      return said(`/learn/${slug}/${id}`, 'Saved.');
    }
    if (verb === 'delete') { guard(() => deleteQuestion(dataDir, slug, qid)); return said(`/learn/${slug}`, 'Deleted the question.'); }
    if (dropSlug) {
      const t = findTopic(loadStudy(dataDir, now), dropSlug);
      if (!t) throw new HttpError(404, 'This topic is not there any more.');
      if (one(f, 'sure') !== '1') throw new HttpError(400, 'Tick the box first, so nothing is deleted by mistake.');
      guard(() => deleteTopic(dataDir, dropSlug));
      return said('/learn', `Deleted the topic ${t.name}.`);
    }
    if (nameSlug) {
      if (!findTopic(loadStudy(dataDir, now), nameSlug)) throw new HttpError(404, 'This topic is not there any more.');
      checkName(one(f, 'name'));
      guard(() => retitleTopic(dataDir, nameSlug, one(f, 'name')));
      return said(`/learn/${nameSlug}`, 'Changed the topic name.');
    }
    // Claude's result
    if (rverb === 'skip') { claimRun(rid); decisions.set(rid, 'skipped'); return said('/learn', 'Nothing was saved.'); }
    const { run, r } = claimRun(rid);
    if (rverb === 'answer') {
      if (!r.ask) throw new HttpError(409, 'There is no question to answer.');
      const answer = String(one(f, 'answer') ?? '').trim();
      if (!answer) return `/learn/ask/${rid}`;
      if ((run.params?.asked ?? 0) >= 3) throw new HttpError(409, `${aiOfRun(run).Name} asked three times already. Please add it by hand.`);
      return startAsk(f, { text: withAnswer(run.params?.text, r.ask, answer), ...(run.params?.topic ? { topic: run.params.topic } : {}), ...(run.params?.one ? { one: run.params.one } : {}), asked: (run.params?.asked ?? 0) + 1 }, { after: rid }, () => decisions.set(rid, 'answered'));
    }
    const x1 = run.params?.one;
    if (x1) {
      if (!r.answer) throw new HttpError(409, 'There is nothing to save.');
      const text = { a: r.answer.answer, short: r.answer.questions[0]?.a ?? '' };
      const slug1 = x1.id ? x1.topic : topicFor(x1.topic || '__new', x1.newTopic);
      const qid1 = guard(() => (x1.id ? fillAnswer(dataDir, slug1, x1.id, text) : addQuestion(dataDir, slug1, { ...text, q: x1.q, source: x1.source || `${aiOfRun(run).name} answer, ${now}` }, now)));
      decisions.set(rid, 'applied');
      return said(`/learn/${slug1}/${qid1}`, `Saved the answer.${x1.id ? '' : ' First review tomorrow.'}`);
    }
    const qs = r.answer?.questions ?? r.quiz?.questions ?? [];
    const picked = f.getAll('pick').map(Number).filter((n) => Number.isInteger(n) && qs[n]).map((n) => qs[n]);
    const what = one(f, 'what');
    if (!r.answer && !(r.quiz && what === 'questions')) throw new HttpError(409, 'There is nothing to save.');
    const target = topicFor(one(f, 'topic'), one(f, 'newTopic'));
    decisions.set(rid, 'applied'); // first, so a second click cannot save it twice
    let added = 0;
    try {
      if (r.answer && what !== 'questions') addNote(dataDir, target, r.answer.title, r.answer.answer, r.answer.sources);
      if (what !== 'note') for (const x of picked) { try { addQuestion(dataDir, target, { q: x.q, a: x.a, source: `${aiOfRun(run).name} answer, ${now}` }, now); added += 1; } catch (err) { if (err.message !== 'twice') throw err; } }
    } catch (err) { decisions.set(rid, ''); throw err; }
    const name = findTopic(loadStudy(dataDir, now), target)?.name ?? target;
    const bits = [r.answer && what !== 'questions' ? `the note in ${name}` : '', added ? `${added} review question${added === 1 ? '' : 's'}` : ''].filter(Boolean);
    return said(`/learn/${target}`, `Saved ${bits.join(' and ') || 'nothing new'}.${added ? ' First review tomorrow.' : ''}`);
  }

  async function handle(req, res, path, { csrf, headers, send, page }) {
    if (req.method !== 'POST' || !LEARN_POST.test(path)) return false;
    if (!isOn(modules(), 'learn')) { page(200, offPage('learn')); return true; }
    let f = null;
    try {
      return redirect303(res, await act(req, path, csrf), headers) ?? true;
    } catch (err) {
      if (err instanceof AiChanged) { page(409, changedPage(csrf, path, err)); return true; }
      if (err instanceof FormError) { f = err.message; } else if (err instanceof HttpError) { send(err.status, 'text/plain; charset=utf-8', err.message); return true; } else {
        console.error(`ownbuddy ui: study error: ${logWords(err)}`);
        send(500, 'text/plain; charset=utf-8', 'Server error');
        return true;
      }
    }
    const m = LEARN_POST.exec(path);
    const lf = req.lastForm;
    const ctx = { dataDir, today: today(), csrf, query: new URLSearchParams(), params: { topic: m?.[2] ?? m?.[4] ?? '', q: m?.[3] ?? '' }, runs: getRuns() };
    const v = (k) => lf?.get(k) ?? '';
    page(400, path === '/learn/new' ? renderNew(ctx, { v: { topic: v('topic'), newTopic: v('newTopic'), question: v('question'), answer: v('answer'), source: v('source') }, error: f })
      : path === '/learn/new-topic' ? renderNewTopic(ctx, { v: { name: v('name'), goal: v('goal'), starter: v('starter') === '1' }, error: f })
        : m?.[1] === 'edit' ? renderEdit(ctx, { v: { q: v('q'), body: v('body'), source: v('source') }, error: f })
          : m?.[4] ? renderRetitle(ctx, { error: f, name: v('name') })
            : { status: 400, title: 'Please check', body: html`${notice(f, 'danger')}<p><a href="${m?.[6] ? `/learn/ask/${m[6]}` : '/learn'}">Go back</a></p>` });
    return true;
  }

  function route(path) {
    if (path === '/learn') return { render: renderList, params: {} };
    if (path === '/learn/new') return { render: renderNew, params: {} };
    if (path === '/learn/new-topic') return { render: renderNewTopic, params: {} };
    if (path === '/learn/review') return { render: renderReview, params: {} };
    const r = GET_RUN.exec(path);
    if (r) return { render: (ctx) => {
      const p = getRuns().get(r[1])?.params ?? {};
      const slug = p.one?.topic || p.topic || '';
      const gone = slug && slug !== '__new' && !findTopic(loadStudy(dataDir, today()), slug);
      return underHeader(renderAsk(ctx, { decided: !!decisions.all()[r[1]] }), gone ? wasDeleted('topic') : '');
    }, params: { runId: r[1] } };
    const o = GET_ONE.exec(path);
    if (!o || ['new', 'ask', 'review', 'rate', 'save', 'skip', 'answer', 'edit', 'delete', 'fill'].includes(o[1])) return null;
    if (o[2]) return { render: renderRetitle, params: { topic: o[1] } };
    if (!o[3]) return { render: renderTopic, params: { topic: o[1] } };
    return { render: o[4] === 'edit' ? renderEdit : o[4] === 'delete' ? renderDelete : renderQuestion, params: { topic: o[1], q: o[3] } };
  }

  return { handle, route, decisions };
}
