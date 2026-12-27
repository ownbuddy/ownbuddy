// The Documents tab's write path and pages. Plain forms, so everything works without JavaScript.
// POST /letters/new adds one by hand; POST /letters/upload starts Claude on an uploaded or pasted letter;
// POST /letters/<save|discard>/<run id> keeps or drops Claude's result; POST /letters/<done|noaction|reopen|edit|delete|ask>/<id>
// changes one letter or asks about it. Same guards as the other write routes: origin check, double submit CSRF token.
// A letter with a deadline can get a linked reminder (Link = /letters/<id>); Done, No action and Delete close it.
import { readLetters } from './data/letters.mjs';
import { underHeader, wasDeleted } from './pages/you-asked.mjs';
import { createState } from './state.mjs';
import { basename, join } from 'node:path';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one } from './http.mjs';
import { streamUpload } from './upload-stream.mjs';
import { addDays } from './dates.mjs';
import { RUN_ID } from './routes.mjs';
import { ID, change as changeBook, addTo, markDone, undo, loadBook } from './data/reminders-book.mjs';
import { changeRegister, addLetter, editLetter, setStatus, removeLetter, findLetter, checkFields, savedLetterLike, loadRegister } from './data/letters-book.mjs';
import { openLetterUpload, dropLetterUpload, dropRunCopy, undoOriginal, sameOriginal, extOf, keepOriginal, keepPastedOriginal, writeSummary, MAX_UPLOAD } from './data/letters-files.mjs';
import { createDecisions, needsYou } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { MAX_TEXT } from './run/run-kinds/letter-read.mjs';
import { render as renderList, uploadBox } from './pages/letters.mjs';
import { cannotRead, cannotPage, pickAgain } from './pages/codex-failed.mjs';
import { html } from './html.mjs';
import { pageHeader } from './components.mjs';
import { renderDetail, renderEdit, renderDelete, renderNew, letterLink } from './pages/letter-detail.mjs';
import { renderReview, renderAnswer, letterResult } from './pages/letter-review.mjs';
import { aiOfRun } from './ai-words.mjs';
import { AiChanged, checkNamed, changedPage } from './pages/named-ai.mjs';

export const LETTER_POST = new RegExp(`^/letters/(?:new|pick-again|upload|(save|discard)/(${RUN_ID})|(done|noaction|reopen|edit|delete|ask)/(${ID}))$`);
const GET_RUN = new RegExp(`^/letters/(review|answer)/(${RUN_ID})$`);
const GET_ONE = new RegExp(`^/letters/(${ID})(?:/(edit|delete))?$`);
const ERRORS = {
  'bad received': 'Received must be a date, like 2026-12-18.',
  'bad sender': 'Please type who sent it or what it is about.',
  'bad deadline': 'Deadline must be a date, like 2027-01-08.',
};
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
const valuesOf = (fields) => ({
  received: one(fields, 'received') ?? '', sender: one(fields, 'sender') ?? '', subject: one(fields, 'subject') ?? '',
  ref: one(fields, 'ref') ?? '', deadline: one(fields, 'deadline') ?? '', action: one(fields, 'action') ?? '', remind: one(fields, 'remind') === '1',
});
const noAction = (a) => !a || /^(none|no|-|nothing)\.?$/i.test(a);

// A form problem the page can show next to the form (400), or null for any other error.
class FormError extends Error {}

export function createLettersWiring({ dataDir, getRuns, today, claudePath, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady });
  const decisions = createDecisions(join(dataDir, 'ui-state'));
  const runCopy = (runId, ext) => dropRunCopy(dataDir, runId, ext);

  const register = (fn) => {
    try { return changeRegister(dataDir, today(), fn); } catch (err) {
      if (ERRORS[err.message]) throw new FormError(ERRORS[err.message]);
      if (err.message === 'not found') throw new HttpError(404, 'This letter is not there any more. Please reload the page.');
      if (err.message === 'too big') throw new HttpError(409, 'register.md is too big to change here (over 5 MB).');
      if (err.message === 'odd columns') throw new HttpError(409, 'register.md has columns or rows the app does not know, so it is not changed here. Ask Claude with the letters skill instead.');
      throw err;
    }
  };
  // The same letter a second time would be a second entry with a second reminder: said once, saved anyway when asked.
  function refuseTwice(fields, v, isSame) {
    if (one(fields, 'again') === '1') return;
    const twin = savedLetterLike(loadRegister(dataDir).rows ?? [], { ...v, received: v.received || today() }, isSame);
    if (twin) throw Object.assign(new FormError('This letter looks saved already. Open the saved one, or save this one too with the button below.'), { twin: twin.id });
  }
  // The reminder for a letter: 3 days before the deadline, or today when that is already past.
  function remind(id, v) {
    if (!v.remind || !v.deadline) return false;
    const day = today();
    const due = addDays(v.deadline, -3) < day ? day : addDays(v.deadline, -3);
    const what = `${v.sender || 'Letter'}: ${noAction(v.action) ? `deal with ${v.subject || 'the letter'}` : v.action}`;
    try {
      changeBook(dataDir, day, (b) => addTo(b, day, { what, due, module: 'letters', source: 'letter', link: letterLink(id), note: `Deadline ${v.deadline}` }));
      return true;
    } catch (err) { console.error(`ownbuddy ui: letters reminder error: ${err && err.message}`); return null; } // the letter is saved anyway
  }
  const savedMsg = (r, deadline = '') => `Saved.${deadline && deadline < today() ? ' The deadline has passed, so it is listed as overdue.' : ''}${r === true ? ' A reminder was added.' : r === null ? ' The reminder could not be added.' : ''}`;
  // Closes the open reminders linked to a letter. Returns how many.
  function closeReminders(id) {
    const book = loadBook(dataDir);
    if (!book.found || book.tooBig) return 0;
    const ids = book.open.filter((r) => r.link === letterLink(id)).map((r) => r.id);
    if (!ids.length) return 0;
    try { changeBook(dataDir, today(), (b) => ids.forEach((rid) => markDone(b, today(), rid))); } catch (err) { console.error(`ownbuddy ui: letters reminder error: ${err && err.message}`); return 0; }
    return ids.length;
  }

  // The reminder that "Done" closed comes back when the letter is opened again.
  function reopenReminder(id) {
    const book = loadBook(dataDir);
    if (book.tooBig || book.open.some((r) => r.link === letterLink(id))) return false;
    const old = book.done.findLast((r) => r.link === letterLink(id));
    if (!old) return false;
    try { changeBook(dataDir, today(), (b) => undo(b, today(), old.id)); return true; } catch { return false; }
  }

  async function upload(req, csrf) {
    let cannot = null; // the AI that cannot read this file: its bytes are never written
    const r = await streamUpload(req, {
      open: (name) => openLetterUpload(dataDir, name), drop: (p) => dropLetterUpload(dataDir, p), limit: MAX_UPLOAD + MAX_TEXT * 4 + 8192,
      beforeFile: (f, filename) => {
        checkToken(req.headers, f, csrf);
        if (filename && !extOf(filename)) throw new HttpError(400, 'Only PDF, photo (png, jpg, webp, gif) and text files can be read.');
        cannot = filename && f.get('once') !== 'claude' ? cannotRead(getRuns(), 'letter-read', { upload: 'a-file', ext: extOf(filename) }) : null;
        return !cannot;
      },
    });
    let file = r.file;
    if (cannot) return { cannot: (one(r.fields, 'text') ?? '').slice(0, MAX_TEXT), ai: cannot };
    if (!file) checkToken(req.headers, r.fields, csrf);
    if (file && (!file.filename || file.size === 0)) { dropLetterUpload(dataDir, file.path); file = null; }
    const text = (one(r.fields, 'text') ?? '').trim().slice(0, MAX_TEXT);
    if (!file && !text) return '/letters?ask=empty#upload';
    const params = file ? { upload: basename(file.path), ext: extOf(file.filename), filename: basename(file.filename.replace(/\\/g, '/')).slice(0, 120) } : { text };
    const from = one(r.fields, 'once') === 'claude' ? { ai: 'claude' } : undefined; // the press of "Use Claude this time"
    if (!from) {
      try { checkNamed(getRuns(), r.fields, 'letter-read', params, { back: '/letters', file: !!file }); } catch (err) { if (file) dropLetterUpload(dataDir, file.path); throw err; } // a file is not kept
    }
    if (!ready.orDrop(() => { if (file) dropLetterUpload(dataDir, file.path); }, 'letter-read', params, from)) return from ? '/getting-ready' : '/letters?ask=claude#upload';
    const s = getRuns().start('letter-read', params, from);
    if (!s.ok) { if (file) dropLetterUpload(dataDir, file.path); throw new HttpError(400, s.error); }
    return `/letters/review/${s.run.id}`;
  }

  function save(runId, fields) {
    const runs = getRuns();
    const run = runs.get(runId);
    if (!run || run.kind !== 'letter-read') throw new HttpError(404, 'This result is not known.');
    if (!needsYou(run, decisions.all())) throw new HttpError(409, 'This result was saved or cancelled already.');
    const result = letterResult(runs, runId);
    if (!result) throw new HttpError(409, 'This result could not be read. Please try again.');
    const v = valuesOf(fields);
    try { checkFields(v, today()); } catch (err) { throw new FormError(ERRORS[err.message] ?? 'Please check the form.'); }
    const p = run.params ?? {};
    refuseTwice(fields, v, sameOriginal(dataDir, p));
    decisions.set(runId, 'applied'); // first, so a second click cannot save it twice
    let file = '';
    let id;
    try {
      file = p.upload ? keepOriginal(dataDir, p.upload, p.ext, v) : keepPastedOriginal(dataDir, p.text ?? '', v);
      id = register((reg) => {
        const nid = addLetter(reg, today(), v, { file, how: `added by ${aiOfRun(run).name} from an uploaded letter` });
        findLetter(reg, nid).summary = writeSummary(dataDir, nid, `# ${v.subject || 'Letter'}\n\nFrom ${v.sender || 'an unknown sender'}, received ${v.received || today()}.\n\n${result.explanation ?? ''}`);
        return nid;
      });
    } catch (err) { // nothing half saved: the upload goes back and the result can be saved again
      if (file) undoOriginal(dataDir, file, p.upload);
      decisions.set(runId, '');
      throw err;
    }
    try { createState(join(dataDir, 'ui-state')).writeIn(runId, 'saved.json', JSON.stringify({ letter: id })); } catch { /* the letter is saved; only its link to this reading is missing */ }
    runCopy(runId, p.ext);
    return said(`/letters/${id}`, savedMsg(remind(id, v), v.deadline));
  }

  async function act(req, path, csrf) {
    checkOrigin(req.headers, req.socket.localPort);
    if (path === '/letters/upload') return upload(req, csrf);
    checkContentType(req.headers);
    const fields = await readForm(req);
    checkToken(req.headers, fields, csrf);
    if (path === '/letters/pick-again') return pickAgain(ready, 'letter-read', fields, (one(fields, 'text') ?? '').slice(0, MAX_TEXT)); // after "cannot read photos or PDFs"
    try { return await change(path, fields); } catch (err) {
      if (err instanceof FormError) err.values = valuesOf(fields);
      throw err;
    }
  }

  async function change(path, fields) {
    const [, runVerb, runId, verb, id] = LETTER_POST.exec(path);
    if (path === '/letters/new') {
      const v = valuesOf(fields);
      refuseTwice(fields, v);
      const nid = register((reg) => addLetter(reg, today(), v));
      return said(`/letters/${nid}`, savedMsg(remind(nid, v), v.deadline));
    }
    if (runVerb === 'save') return save(runId, fields);
    if (runVerb === 'discard') {
      const run = getRuns().get(runId);
      if (!run || run.kind !== 'letter-read') throw new HttpError(404, 'This result is not known.');
      if (!decisions.all()[runId]) decisions.set(runId, 'skipped');
      // "Use Claude this time" and "Try again" read the same upload: it stays while another reading of it is not discarded.
      const shared = () => getRuns().list().some((o) => o.id !== runId && o.params?.upload === run.params.upload && !decisions.all()[o.id]);
      if (run.params?.upload && run.status !== 'running' && run.status !== 'queued' && !shared()) dropLetterUpload(dataDir, run.params.upload);
      runCopy(runId, run.params?.ext);
      return said('/letters', 'Nothing was saved.');
    }
    if (verb === 'ask') {
      const question = (one(fields, 'question') ?? '').trim().slice(0, 1000);
      if (!question) return `/letters/${id}?ask=empty`;
      checkNamed(getRuns(), fields, 'letter-ask', { id, question }, { back: `/letters/${id}` });
      if (!ready('letter-ask', { id, question })) return `/letters/${id}?ask=claude`;
      const s = getRuns().start('letter-ask', { id, question });
      if (!s.ok) throw new HttpError(400, s.error);
      return `/letters/answer/${s.run.id}`;
    }
    if (verb === 'edit') {
      const v = valuesOf(fields);
      let before = '';
      const msg = register((reg) => { before = findLetter(reg, id)?.deadline ?? ''; return editLetter(reg, today(), id, v); });
      // A new deadline moves the linked reminder: the old one is closed and a new one made for the new date.
      if (v.deadline !== before && closeReminders(id) && v.deadline) return said(`/letters/${id}`, remind(id, { ...v, remind: true }) ? 'Saved. The reminder moved to the new deadline.' : msg);
      return said(`/letters/${id}`, msg);
    }
    if (verb === 'delete') {
      if (fields.get('cancel')) return `/letters/${id}`;
      register((reg) => removeLetter(reg, today(), id));
      return said('/letters', closeReminders(id) ? 'Deleted. Its reminder was closed too.' : 'Deleted.');
    }
    const status = { done: 'done', noaction: 'no action', reopen: 'open' }[verb];
    const msg = register((reg) => setStatus(reg, today(), id, status));
    if (status === 'open') return said(`/letters/${id}`, reopenReminder(id) ? `${msg} Its reminder is back too.` : msg);
    return said(`/letters/${id}`, closeReminders(id) ? `${msg} Its reminder was closed too.` : msg);
  }

  // page(status, result) answers with a full page (a form shown again with its problem).
  async function post(req, res, path, { csrf, headers, send, page }) {
    try {
      const to = await act(req, path, csrf);
      if (typeof to === 'string') return redirect303(res, to, headers);
      const ctx = { dataDir, today: today(), csrf, query: new URLSearchParams(), runs: getRuns() };
      if (to.again) return page(200, { title: 'Documents', body: html`${pageHeader({ title: 'Documents' })}${uploadBox(ctx, to.again)}` });
      return page(400, cannotPage(ctx, { title: 'Documents', action: '/letters/pick-again', fields: { text: to.cannot }, ai: to.ai }));
    } catch (err) {
      if (err instanceof AiChanged) return page(409, changedPage(csrf, path, err));
      if (err instanceof FormError) {
        const m = LETTER_POST.exec(path);
        const ctx = { dataDir, today: today(), csrf, query: new URLSearchParams(), params: { id: m[4], runId: m[2] }, runs: getRuns() };
        const form = { v: err.values, error: err.message, twin: err.twin };
        return page(400, m[1] === 'save' ? renderReview(ctx, form) : m[3] === 'edit' ? renderEdit(ctx, form) : renderNew(ctx, form));
      }
      if (err instanceof HttpError) return send(err.status, err.message, { Connection: 'close' });
      console.error(`ownbuddy ui: letters error: ${err && err.message}`);
      return send(500, 'Server error', { Connection: 'close' });
    }
  }

  function route(path) {
    if (path === '/letters') return { render: renderList, params: {} };
    if (path === '/letters/new') return { render: renderNew, params: {} };
    const r = GET_RUN.exec(path);
    if (r) return { render: r[1] === 'review' ? renderReview : (ctx) => {
      const letter = String(getRuns().get(r[2])?.params?.id ?? '');
      const gone = letter && !readLetters(dataDir, today()).some((l) => l.id === letter);
      return underHeader(renderAnswer(ctx), gone ? wasDeleted('letter') : '');
    }, params: { runId: r[2] } };
    const m = GET_ONE.exec(path);
    if (!m) return null;
    return { render: m[2] === 'edit' ? renderEdit : m[2] === 'delete' ? renderDelete : renderDetail, params: { id: m[1] } };
  }
  return { post, route };
}
