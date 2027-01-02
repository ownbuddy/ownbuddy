// The Notes topic page's Claude and open point actions. Plain POST forms, so everything works without JavaScript.
// POST /notes/<topic>/ask starts a question (notes-ask); POST /notes/<topic>/summarise starts a summary (notes-sum);
// POST /notes/<topic>/point/<done|undo> moves one open point; POST /notes/<topic>/<answer|summary>/<run id>/<verb> acts on
// Claude's result. Nothing in the topic changes until one of those buttons is pressed. notes-wiring.mjs checks the origin
// and the CSRF token before act() is called. Messages after a change come from a fixed list (DID), never from the URL.
import { join } from 'node:path';
import { HttpError, one } from './http.mjs';
import { RUN_ID } from './routes.mjs';
import { TOPIC, readTopic } from './data/notes.mjs';
import { POINT_ID, markPointDone, undoPoint, pointLine, appendToOpen, readPoints } from './data/notes-points.mjs';
import { changeNotes, addNote, saveSummary } from './data/notes-write.mjs';
import { createDecisions, needsYou } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { MAX_QUESTION } from './run/run-kinds/notes-ask.mjs';
import { renderAnswer, renderSummary, renderDone, readAsk, readSummaryResult } from './pages/notes-claude.mjs';
import { aiOfRun } from './ai-words.mjs';
import { checkNamed } from './pages/named-ai.mjs';
import { logWords } from './phone/request.mjs';

const T = '[a-z0-9][a-z0-9-]{0,60}';
export const NOTE_TOPIC_POST = new RegExp(`^/notes/(${T})/(?:(ask|summarise)|point/(done|undo)|(answer|summary)/(${RUN_ID})/(point|save|close|cancel|retry|stop))$`);
const GET_RUN = new RegExp(`^/notes/(${T})/(answer|summary)/(${RUN_ID})$`);
const GET_DONE = new RegExp(`^/notes/(${T})/done$`);
const KIND = { answer: 'notes-ask', summary: 'notes-sum' };

export function createNotesClaude({ dataDir, getRuns, today, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(join(dataDir, 'ui-state'));
  const to = (topic, did, extra = '', hash = '') => `/notes/${topic}?did=${did}${extra}${hash}`;
  const known = (topic) => {
    if (!TOPIC.test(topic) || !readTopic(dataDir, topic)) throw new HttpError(404, 'This topic is not known.');
  };
  // A second click while the same question or summary still runs opens that run instead of starting another.
  const start = (kind, params, from) => {
    const same = getRuns().list?.().find((r) => r.kind === kind && ['queued', 'running'].includes(r.status) && r.params?.topic === params.topic && (r.params?.question ?? '') === (params.question ?? ''));
    if (same) return same.id;
    const s = getRuns().start(kind, params, from);
    if (!s.ok) throw new HttpError(400, s.error);
    return s.run.id;
  };
  const write = (fn) => {
    try { return fn(); } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error(`ownbuddy ui: notes error: ${logWords(err)}`);
      throw new HttpError(409, 'This could not be saved: the topic changed. Please reload the page and try again.');
    }
  };

  function points(topic, verb, fields) {
    const id = one(fields, 'point') ?? '';
    if (!POINT_ID.test(id)) throw new HttpError(400, 'This point is not known.');
    let moved = null;
    write(() => changeNotes(dataDir, topic, (text) => { moved = verb === 'done' ? markPointDone(text, id, today()) : undoPoint(text, id); return moved?.text ?? null; }));
    if (!moved) throw new HttpError(409, 'This point is not there any more. Please reload the page.');
    if (verb === 'done') return to(topic, 'done', `&point=${moved.id}`, '#open-points');
    return one(fields, 'back') === 'done' ? `/notes/${topic}/done?did=undo` : to(topic, 'undo', '', '#open-points');
  }

  function onResult(topic, page, runId, verb, fields) {
    const runs = getRuns();
    const run = runs.get(runId);
    if (!run || run.kind !== KIND[page] || run.params?.topic !== topic) throw new HttpError(404, 'This result is not known.');
    const self = `/notes/${topic}/${page}/${runId}`;
    if (verb === 'stop') { runs.cancel(runId); return `${self}`; }
    if (verb === 'retry') {
      if (!['failed', 'interrupted', 'cancelled'].includes(run.status)) throw new HttpError(409, 'This task is not finished yet.');
      checkNamed(runs, fields, run.kind, run.params, { from: { after: runId }, back: self });
      if (!ready(run.kind, run.params, { after: runId })) return `/notes/${topic}?ask=claude`;
      return `/notes/${topic}/${page}/${start(run.kind, run.params, { after: runId })}`;
    }
    if (verb === 'close') return `/notes/${topic}`;
    if (verb === 'cancel') {
      if (page === 'summary' && !decisions.all()[runId]) decisions.set(runId, 'skipped');
      return to(topic, 'nothing');
    }
    if (run.status !== 'done') throw new HttpError(409, 'This result is not ready.');
    if (page === 'answer') {
      const r = readAsk(runs, runId);
      if (!r) throw new HttpError(409, 'This answer could not be read. Please try again.');
      const key = `${runId}:${verb}`;
      if (decisions.all()[key]) throw new HttpError(409, verb === 'point' ? 'This open point was added already.' : 'This answer was saved already.');
      if (verb === 'point') {
        if (!r.point) throw new HttpError(409, `${aiOfRun(run).Name} suggested no open point.`);
        decisions.set(key, 'applied'); // first, so a second click cannot add it twice
        let added = null;
        try { write(() => changeNotes(dataDir, topic, (text) => (added = addPoint(text, r.point, today())))); } catch (err) { decisions.set(key, ''); throw err; }
        return to(topic, added ? 'point-added' : 'point-open', `&run=${runId}`, '#open-points');
      }
      decisions.set(key, 'applied');
      const question = String(run.params?.question ?? '').slice(0, 100);
      try { write(() => addNote(dataDir, topic, { date: today(), title: `${aiOfRun(run).name}'s answer: ${question}`, text: r.answer })); } catch (err) { decisions.set(key, ''); throw err; }
      return to(topic, 'answer-saved', `&run=${runId}`);
    }
    if (!needsYou(run, decisions.all())) throw new HttpError(409, 'This summary was saved or cancelled already.');
    const s = readSummaryResult(runs, runId);
    if (!s) throw new HttpError(409, 'This summary could not be read. Please try again.');
    const stands = (one(fields, 'stands') ?? '').trim().slice(0, 3000) || s.stands;
    const ticked = new Set(fields.getAll('new'));
    const add = s.open.filter((o, i) => o.new && ticked.has(String(i))).map((o) => o.text);
    const replace = one(fields, 'replace') === '1';
    decisions.set(runId, 'applied');
    try { write(() => saveSummary(dataDir, topic, today(), { by: aiOfRun(run).name, stands, decisions: s.decisions.filter((d, i) => fields.getAll('decision').includes(String(i))), open: s.open.filter((o) => !o.new || add.includes(o.text)).map((o) => o.text), add }, { replace })); } catch (err) { decisions.set(runId, ''); throw err; }
    return to(topic, replace ? 'summary-stands' : 'summary-saved');
  }

  // act(path, fields) -> the address to go to next. Throws HttpError.
  function act(path, fields) {
    const [, topic, ask, pointVerb, page, runId, verb] = NOTE_TOPIC_POST.exec(path);
    known(topic);
    if (pointVerb) return points(topic, pointVerb, fields);
    if (page) return onResult(topic, page, runId, verb, fields);
    if (ask === 'ask') {
      const question = (one(fields, 'question') ?? '').replace(/\u0000/g, '').trim().slice(0, MAX_QUESTION);
      if (!question) return `/notes/${topic}?ask=empty#ask`;
      checkNamed(getRuns(), fields, 'notes-ask', { topic, question }, { back: `/notes/${topic}` });
      if (!ready('notes-ask', { topic, question })) return `/notes/${topic}?ask=claude#ask`;
      return `/notes/${topic}/answer/${start('notes-ask', { topic, question })}`;
    }
    checkNamed(getRuns(), fields, 'notes-sum', { topic }, { back: `/notes/${topic}` });
    if (!ready('notes-sum', { topic })) return `/notes/${topic}?ask=claude#ask`;
    return `/notes/${topic}/summary/${start('notes-sum', { topic })}`;
  }

  function route(path) {
    const r = GET_RUN.exec(path);
    if (r) return { render: r[2] === 'answer' ? renderAnswer : renderSummary, params: { topic: r[1], runId: r[3] } };
    const d = GET_DONE.exec(path);
    return d ? { render: renderDone, params: { topic: d[1] } } : null;
  }
  return { act, route };
}

// A new open point at the end of Open points (the section is made when missing). Null when the same point is open already.
function addPoint(text, point, date) {
  const want = point.replace(/\s+/g, ' ').trim().toLowerCase();
  return readPoints(text).open.some((p) => p.text.toLowerCase() === want) ? null : appendToOpen(text, [pointLine(point, date)]);
}
