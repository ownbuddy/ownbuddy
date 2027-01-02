// Speak to Claude, on every tab. POST /speak/record takes a short voice message (speak.js sends it) and starts the
// speak-transcribe run on this Mac; GET /speak/status/<run id> answers with the text once, as JSON, and removes the files.
// POST /speak/fill starts Claude filling an Add form from the words in its Ask box, then goes back to the form, which shows
// the values marked (pages/fill-box.mjs). Same guards as the other write routes: origin check, double submit CSRF token;
// the status read needs the SameSite=Strict cookie, so another site cannot read it.
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one, hasCsrfCookie } from './http.mjs';
import { streamUpload } from './upload-stream.mjs';
import { sweepSpeak, openSpeak, dropSpeak, nameSpeak, takeTranscript, dropBase, SPEAK_EXT, MAX_SPEAK } from './data/speak.mjs';
import { checkFill, fillHref, FILL_FORMS } from './data/fill-forms.mjs';
import { RUN_ID } from './routes.mjs';
import { isOn } from './modules.mjs';
import { CANNOT, NO_DOWNLOAD, voiceState } from './data/voice.mjs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createAiReady } from './run/ai-ready.mjs';
import { held } from './run/hold-state.mjs';
import { AiChanged, checkNamed, changedPage } from './pages/named-ai.mjs';
import { logWords } from './phone/request.mjs';
import { here } from './phone/words.mjs';

export const SPEAK_POST = /^\/speak\/(?:record|fill)$/;
const STATUS = new RegExp(`^/speak/status/(${RUN_ID})$`);
const JSON_TYPE = 'application/json; charset=utf-8';
const FAILED = 'Your voice could not be turned into text. Please try again, or type instead.';

// withQuery('/notes/x#add-note', 'fill', id) -> '/notes/x?fill=id#add-note'
export function withQuery(href, key, value) {
  const [path, hash] = href.split('#');
  return `${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ''}`;
}

export function createSpeakWiring({ dataDir, getRuns, modules, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const texts = new Map(); // run id -> { text, at }: a second read within a minute still answers, then it is forgotten
  if (!held(dataDir)) sweepSpeak(dataDir); // sound left from an earlier server run

  async function record(req, csrf) {
    if (!voiceState().works) throw new HttpError(400, CANNOT);
    const r = await streamUpload(req, {
      open: (name) => openSpeak(dataDir, name), drop: (p) => dropSpeak(dataDir, p), limit: MAX_SPEAK + 8192,
      beforeFile: (f, filename) => {
        checkToken(req, f, csrf);
        if (!SPEAK_EXT.test(filename)) throw new HttpError(400, 'Only webm, m4a, mp4, ogg and wav sound can be sent.');
      },
    });
    if (!r.file) { checkToken(req, r.fields, csrf); throw new HttpError(400, 'No recording arrived. Please try again.'); }
    if (!r.file.size) { dropSpeak(dataDir, r.file.path); throw new HttpError(400, 'The recording was empty. Please try again.'); }
    const base = `speak-${randomBytes(6).toString('hex')}`;
    const file = nameSpeak(dataDir, r.file.path, SPEAK_EXT.exec(r.file.filename)[1], base);
    if (!file) { dropSpeak(dataDir, r.file.path); throw new HttpError(400, 'The recording could not be kept.'); }
    const s = getRuns().start('speak-transcribe', { base, file, ...(one(r.fields, 'timed') === '1' ? { timed: true } : {}) });
    if (!s.ok) { dropBase(dataDir, base); throw new HttpError(400, s.error); }
    return { id: s.run.id };
  }

  async function fill(req, csrf) {
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req, fields, csrf);
    const p = checkFill({ form: one(fields, 'form'), topic: one(fields, 'topic') });
    if (!p) throw new HttpError(400, 'This form is not known.');
    if (!isOn(modules(), FILL_FORMS[p.form].module)) throw new HttpError(403, 'This tab is turned off in Settings.');
    const href = fillHref(p);
    const text = String(one(fields, 'text') ?? '').trim().slice(0, 1000);
    if (!text) return withQuery(href, 'fillsaid', 'empty');
    checkNamed(getRuns(), fields, 'form-fill', { ...p, text }, { back: href });
    if (!ready('form-fill', { ...p, text })) return withQuery(href, 'fillsaid', 'claude');
    const s = getRuns().start('form-fill', { ...p, text });
    if (!s.ok) throw new HttpError(400, s.error);
    return withQuery(href, 'fill', s.run.id);
  }

  // The state of one voice message: waiting, working, done (with the text), empty (nothing heard) or failed.
  function status(runId) {
    for (const [k, v] of texts) if (Date.now() - v.at > 60000) texts.delete(k);
    if (texts.has(runId)) { const t = texts.get(runId).text; return t ? { state: 'done', text: t } : { state: 'empty' }; }
    if (held(dataDir)) return { state: 'waiting' }; // taking the words would remove the files
    const run = getRuns().get(runId);
    if (!run || run.kind !== 'speak-transcribe') return { state: 'failed', message: 'This recording is not known. Please record again.' };
    if (run.status === 'queued') return { state: 'waiting' };
    if (run.status === 'running') return { state: 'working' };
    if (run.status !== 'done') { dropBase(dataDir, run.params?.base); return { state: 'failed', message: [CANNOT, NO_DOWNLOAD].includes(run.error) ? here(run.error) : FAILED }; }
    const text = takeTranscript(dataDir, run.params?.base);
    if (text === null) return { state: 'failed', message: FAILED };
    texts.set(runId, { text, at: Date.now() });
    if (texts.size > 50) texts.delete(texts.keys().next().value);
    return text ? { state: 'done', text } : { state: 'empty' };
  }

  // Answers the request when it is a Speak route; returns false otherwise.
  async function handle(req, res, path, { csrf, headers, send, page }) {
    const statusOf = req.method === 'GET' ? STATUS.exec(path) : null;
    if (statusOf) {
      if (!hasCsrfCookie(req, csrf)) { send(403, 'text/plain; charset=utf-8', 'This page is out of date, please reload'); return true; }
      send(200, JSON_TYPE, JSON.stringify(status(statusOf[1])), { 'Cache-Control': 'no-store' });
      return true;
    }
    if (req.method !== 'POST' || !SPEAK_POST.test(path)) return false;
    try {
      checkOrigin(req);
      if (path === '/speak/record') send(202, JSON_TYPE, JSON.stringify(await record(req, csrf)));
      else redirect303(res, await fill(req, csrf), headers);
    } catch (err) {
      if (err instanceof AiChanged) { page(409, changedPage(csrf, path, err)); return true; }
      const e = err instanceof HttpError ? err : null;
      if (!e) console.error(`ownbuddy ui: speak error: ${logWords(err)}`);
      const msg = e ? e.message : 'Server error';
      if (path === '/speak/record') send(e ? e.status : 500, JSON_TYPE, JSON.stringify({ error: msg }), { Connection: 'close' });
      else send(e ? e.status : 500, 'text/plain; charset=utf-8', msg, { Connection: 'close' });
    }
    return true;
  }
  return { handle, status, texts };
}
