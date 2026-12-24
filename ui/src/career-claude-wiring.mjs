// The Job hunt tab's Claude helpers on one application. Plain POST forms, so everything works without JavaScript.
// POST /career/applications/<n>/claude/<helper> starts the helper's run; POST /career/applications/<n>/<page>/<run id>/<verb>
// acts on its result (save, cancel, retry, stop). Nothing in the person's files changes until Save. Same guards as the other
// write routes: origin check, the form content type and the double submit CSRF token, before anything is read or started.
// Helpers: prep (interview prep with red flags), message (one outreach draft to copy: never sent, nothing saved),
// offer (notes on a pasted offer and a reply draft to copy: never sent, nothing saved).
import { renderGoneJob } from './pages/career-gone.mjs';
import { underHeader, youAsked } from './pages/you-asked.mjs';
import { join } from 'node:path';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one } from './http.mjs';
import { RUN_ID } from './routes.mjs';
import { readTracker } from './data/tracker.mjs';
import { savePrep } from './data/career-write.mjs';
import { createDecisions, needsYou } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { MAX_NOTE } from './run/run-kinds/app-row.mjs';
import { CAREER_PAGES, activeRun } from './pages/career-claude-card.mjs';
import { renderPrep, readPrepResult, prepMarkdown } from './pages/career-prep.mjs';
import { renderMessage, readMessageResult } from './pages/career-message.mjs';
import { messageParams } from './run/run-kinds/outreach-draft.mjs';
import { renderOffer, readOfferResult } from './pages/career-offer.mjs';
import { offerParams } from './run/run-kinds/offer-help.mjs';

const PAGES = Object.keys(CAREER_PAGES).join('|');
export const CAREER_CLAUDE_POST = new RegExp(`^/career/applications/(\\d{1,6})/(?:claude/(${PAGES})|(${PAGES})/(${RUN_ID})/(save|cancel|retry|stop))$`);
const GET_RUN = new RegExp(`^/career/applications/(\\d{1,6})/(${PAGES})/(${RUN_ID})$`);
const RENDER = { prep: renderPrep, message: renderMessage, offer: renderOffer };
const READ = { prep: readPrepResult, message: readMessageResult, offer: readOfferResult }; // each helper's result, or null when it cannot be read
const DRAFTS = new Set(['message', 'offer']); // helpers whose result is only copied: Done saves nothing, another version any time

export function createCareerClaude({ dataDir, getRuns, today, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(join(dataDir, 'ui-state'));
  const rowOf = (num) => {
    const row = (readTracker(dataDir) ?? []).find((r) => r.num === num);
    if (!row) throw new HttpError(404, 'This application is not known.');
    return row;
  };
  const start = (kind, params, from) => { // from: { after: id } for "Try again" and another version
    const s = getRuns().start(kind, params, from);
    if (!s.ok) throw new HttpError(400, s.error);
    return s.run.id;
  };

  // The params of a helper's run from its start form.
  const PARAMS = {
    prep: (row, fields) => ({ n: String(row.num), note: (one(fields, 'note') ?? '').replace(/\u0000/g, '').trim().slice(0, MAX_NOTE) }),
    message: (row, fields) => messageParams(row.num, { who: one(fields, 'who'), where: one(fields, 'where'), name: one(fields, 'name'), note: one(fields, 'note') }),
    offer: (row, fields) => {
      if (row.status !== 'Offer') throw new HttpError(409, 'Offer help opens when this application has the status Offer.');
      const p = offerParams(row.num, { offer: one(fields, 'offer'), note: one(fields, 'note') });
      if (!p.offer) throw new HttpError(400, 'Paste the offer first. Go back and paste the offer letter or email.');
      return p;
    },
  };

  function save(page, row, run, fields) {
    if (!needsYou(run, decisions.all())) throw new HttpError(409, 'This result was saved or cancelled already.');
    if (DRAFTS.has(page)) { decisions.set(run.id, 'applied'); return `/career/applications/${row.num}?did=${page}-done#claude`; } // Done: nothing is saved
    const p = readPrepResult(getRuns(), run.id);
    if (!p) throw new HttpError(409, 'This prep sheet could not be read. Please try again.');
    const pick = Object.fromEntries(['q', 's', 'a', 'f'].map((k) => [k, new Set(fields.getAll(k))]));
    const text = prepMarkdown(p, pick);
    if (!text) throw new HttpError(400, 'Everything was unticked, so there is nothing to save. Tick something or press Cancel.');
    decisions.set(run.id, 'applied'); // first, so a second click cannot save it twice
    try { savePrep(dataDir, row, today(), text); } catch (err) {
      decisions.set(run.id, '');
      console.error(`ownbuddy ui: career prep error: ${err && err.message}`);
      throw new HttpError(409, 'The prep sheet could not be saved. Please try again.');
    }
    return `/career/applications/${row.num}?did=${page}-saved#saved-prep`;
  }

  function onResult(page, row, runId, verb, fields) {
    const runs = getRuns();
    const run = runs.get(runId);
    if (!run || run.kind !== CAREER_PAGES[page] || String(run.params?.n) !== String(row.num)) throw new HttpError(404, 'This result is not known.');
    const self = `/career/applications/${row.num}/${page}/${runId}`;
    if (verb === 'stop') { runs.cancel(runId); return self; }
    if (verb === 'retry') {
      // a finished run with no usable result can be tried again; a draft can always get another version
      const again = run.status === 'done' && (DRAFTS.has(page) || !READ[page](runs, run.id));
      if (!['failed', 'interrupted', 'cancelled'].includes(run.status) && !again) throw new HttpError(409, 'This task is not finished yet.');
      if (page === 'offer' && row.status !== 'Offer') throw new HttpError(409, 'Offer help opens when this application has the status Offer.');
      const running = activeRun(runs, run.kind, row.num); // a double click on Try again opens the run already going
      if (running) return `/career/applications/${row.num}/${page}/${running.id}`;
      if (!ready(run.kind, run.params, { after: run.id })) return `/career/applications/${row.num}?claude=setup#claude`;
      const id = start(run.kind, run.params, { after: run.id }); // the same AI. First: when it cannot start, the older version keeps waiting for the person
      if (run.status === 'done' && needsYou(run, decisions.all())) decisions.set(run.id, 'skipped'); // the older version leaves Needs you
      return `/career/applications/${row.num}/${page}/${id}`;
    }
    if (run.status !== 'done') throw new HttpError(409, 'This result is not ready.');
    if (verb === 'cancel') {
      if (!needsYou(run, decisions.all())) throw new HttpError(409, 'This result was saved or cancelled already.');
      decisions.set(runId, 'skipped');
      return `/career/applications/${row.num}?did=${page}-cancelled#claude`;
    }
    return save(page, row, run, fields);
  }

  // act(path, fields) -> the address to go to next. Throws HttpError.
  function act(path, fields) {
    const [, n, helper, page, runId, verb] = CAREER_CLAUDE_POST.exec(path);
    const row = rowOf(Number(n));
    if (page) return onResult(page, row, runId, verb, fields);
    const kind = CAREER_PAGES[helper];
    const running = activeRun(getRuns(), kind, row.num); // a second click opens the run that is already going
    if (running) return `/career/applications/${row.num}/${helper}/${running.id}`;
    if (!ready(kind, { n: String(row.num) })) return `/career/applications/${row.num}?claude=setup#claude`;
    return `/career/applications/${row.num}/${helper}/${start(kind, PARAMS[helper](row, fields))}`;
  }

  async function post(req, res, path, { csrf, headers, send }) {
    try {
      checkOrigin(req.headers, req.socket.localPort);
      checkContentType(req.headers);
      const fields = await readForm(req);
      checkToken(req.headers, fields, csrf);
      return redirect303(res, act(path, fields), headers);
    } catch (err) {
      if (err instanceof HttpError) return send(err.status, err.message);
      console.error(`ownbuddy ui: career helper error: ${err && err.message}`);
      return send(500, 'Server error');
    }
  }

  function route(path) {
    const r = GET_RUN.exec(path);
    if (!r) return null;
    const [, n, page, runId] = r;
    return { params: { num: Number(n), runId }, render: (ctx) => {
      const run = ctx.runs?.get?.(runId);
      const gone = run?.kind === CAREER_PAGES[page] && String(run.params?.n) === String(Number(n)) && !(readTracker(ctx.dataDir) ?? []).some((x) => x.num === Number(n));
      return underHeader(gone ? renderGoneJob(ctx, page, run) : RENDER[page](ctx), youAsked(String(run?.params?.note ?? '').trim()));
    } };
  }
  return { post, route, act };
}
