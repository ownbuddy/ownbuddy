// One click apply: the planner. Pure: a job and an event in, one move out. It starts no process and
// touches no file; the driver (one-click.mjs) does the effects and keeps the job file.
//
// Moves (exactly one key from this list, plus the optional extras named below):
//   { start: { kind, params } }   start a run (params are strings; oneClick and step ride along)
//   { write: { runId, step } }    apply the finished run's proposal (step save, cvSave, coverSave) or
//                                 save the drafted answers (step answers)
//   { wait: reason }              wait for the founder or for a chained run; extras: ask, score, reasons
//   { stop: reason }              the step failed or cannot go on; extra: ask (a small form to show)
//   { done: 'filled' | 'done' | 'skipped' }
// Extras: skipped: { step: reason } marks steps as skipped on the way; step names the step that starts.
//
// Events: start, run-done, write-done, retry, anyway, skip, same, login, login-ready, approve, fill-result,
// submitted, stop. run-done and write-done carry { step, status, runId, message, result }.
import { parseReport } from '../data/report-sections.mjs';

export const GATE = 4.0;
const REASON_TITLE = /gap|red flag|risk|concern|verdict|why|mismatch|blocker/i;
const UNNAMED = /^(\?|confidential|undisclosed|unknown|vertraulich|anonym)|\b(our client|client of|agency|recruitment|staffing|headhunt|personalberatung|personalvermittlung)\b/i;

export const isUnnamedEmployer = (company) => !String(company ?? '').trim() || UNNAMED.test(String(company).trim());

export function scoreOf(markdown) {
  const s = parseReport(typeof markdown === 'string' ? markdown : '').score;
  return typeof s === 'number' && Number.isFinite(s) ? s : null;
}

const plain = (s) => s.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);

// Up to three short reasons: bullet lines of the gap, risk and verdict blocks, else the verdict line.
export function reasonsOf(markdown) {
  const r = parseReport(typeof markdown === 'string' ? markdown : '');
  const out = [];
  for (const sec of r.sections) {
    if (!REASON_TITLE.test(sec.title)) continue;
    for (const line of sec.content.split('\n')) {
      const t = line.trim();
      if ((t.startsWith('- ') || t.startsWith('* ')) && plain(t.slice(2))) out.push(plain(t.slice(2)));
      if (out.length >= 3) return out;
    }
  }
  if (!out.length && r.verdictLine) out.push(plain(r.verdictLine));
  return out.slice(0, 3);
}

const tag = (job, step) => ({ oneClick: job.id, step });
const run = (job, kind, step, extra = {}) => ({ start: { kind, params: { ...tag(job, step), ...extra } }, step });
const formUrl = (job) => job.formUrl || job.employerUrl || job.url;
const STOP_TEXT = {
  employer: 'The employer check failed.', fetch: 'The posting could not be read.', score: 'The scoring run failed.',
  save: 'The report could not be saved.', cv: 'The CV run failed.', cvSave: 'The CV PDF could not be saved.',
  cover: 'The cover letter run failed.', coverSave: 'The cover letter PDF could not be saved.',
  read: 'The form could not be read.', draft: 'The answers could not be drafted.',
  answers: 'The answers could not be saved.', check: 'The check could not be prepared.', fill: 'The form could not be filled.',
};
const RESTART = 'The app was restarted while this step ran';

const startEmployer = (job, e = {}) => run(job, 'employer-check', 'employer', {
  url: e.url || job.url, company: e.company ?? job.company ?? '', title: e.title ?? job.title ?? '',
});
const startFetch = (job, e = {}) => run(job, 'evaluate', 'fetch', {
  url: job.employerUrl || job.url, ...(e.posting ? { posting: e.posting } : {}),
});
const startRead = (job) => run(job, 'apply-read', 'read', { url: formUrl(job), n: String(job.n) });
const startDraft = (job, formRun) => run(job, 'apply-prefill', 'draft', {
  url: formUrl(job), n: String(job.n), ...(formRun ? { formRun } : {}),
});
const startFill = (job, extra = {}) => run(job, 'apply-drive', 'fill', { url: formUrl(job), n: String(job.n), ...extra });
const viaLogin = (job) => Boolean(job.viaLogin || job.loginRun);
// A continued tracker row: saved and scored already, so the employer check only finds the employer link.
const continuing = (job) => Boolean(job.n && job.steps?.save?.status === 'done');
// A refused document is written again with the reason, at most MAX_FIXES times in a row. job.fix (kept by the driver) holds
// { step, kind, pages, max, detail, runId, tries } of the last refusal.
export const MAX_FIXES = 2;
const fixParams = (fix) => (fix ? { fixRun: String(fix.runId ?? ''), fixKind: fix.kind, fixPages: String(fix.pages ?? ''), fixMax: String(fix.max ?? ''), fixWhy: String(fix.detail ?? '').slice(0, 900) } : {});
const fixFor = (job, step) => (job.fix && job.fix.step === step ? job.fix : null);
const fixNote = (fix, what) => `${fix.kind === 'pages' && fix.pages ? `The ${what} was ${fix.pages} pages long.` : `A check refused the ${what}.`} Claude is correcting it.`;
const startCv = (job, fix = null) => ({ ...run(job, 'pdf', 'cv', { n: String(job.n), ...fixParams(fix) }), ...(fix ? { note: fixNote(fix, 'CV') } : {}) });
const startCover = (job, fix = null) => ({ ...run(job, 'cover', 'cover', { n: String(job.n), auto: '1', ...fixParams(fix) }), ...(fix ? { note: fixNote(fix, 'cover letter') } : {}) });
const writeOf = (job, step, from) => {
  const runId = job.steps?.[from]?.runId;
  return runId ? { write: { runId, step }, step } : { stop: STOP_TEXT[step] };
};

// After the evaluation is saved: the 4.0 gate, then the CV.
function afterSave(job) {
  if (!job.n) return { stop: 'Nothing was saved, so there is no tracker row to go on with.' };
  if (job.gate === 'anyway' || job.gate === 'pass') return startCv(job);
  if (job.gate === 'skipped') return { done: 'skipped' };
  const score = typeof job.score === 'number' ? job.score : null;
  if (score !== null && score >= GATE) return startCv(job);
  return { wait: 'low-score', step: 'score', score, reasons: job.reasons ?? [] };
}

// The cover letter does not read the CV, so the driver starts it together with the first CV run (job.ahead keeps that run).
// null when there is no letter to write ahead. Only starts: the planner still decides when the letter is saved.
export const coverAhead = (job) => (isUnnamedEmployer(job.company) || ['done', 'running'].includes(job.steps?.cover?.status) ? null : startCover(job).start);

function toCover(job) {
  if (isUnnamedEmployer(job.company)) {
    return { ...startRead(job), skipped: { cover: 'The employer is not named, so no cover letter.' } };
  }
  return startCover(job);
}

function retry(job, e) {
  const s = e.step;
  switch (s) {
    case 'employer': return startEmployer(job, e);
    case 'fetch': case 'score': return startFetch(job, e);
    case 'save': return writeOf(job, 'save', 'score');
    case 'cv': return startCv(job, fixFor(job, 'cvSave')); // a correction that broke off still knows its reason
    case 'cvSave': return fixFor(job, 'cvSave') ? startCv(job, job.fix) : writeOf(job, 'cvSave', 'cv'); // the same refused CV can never pass
    case 'cover': return startCover(job, fixFor(job, 'coverSave'));
    case 'coverSave': return fixFor(job, 'coverSave') ? startCover(job, job.fix) : writeOf(job, 'coverSave', 'cover');
    case 'read': return startRead({ ...job, formUrl: e.url || job.formUrl });
    case 'draft':
      if (viaLogin(job)) return e.loginOpen ? startDraft(job, job.loginRun) : startFill(job, { loginWait: '1' });
      return startDraft(job);
    case 'answers': return writeOf(job, 'answers', 'draft');
    case 'check': return viaLogin(job) ? writeOf(job, 'answers', 'draft') : startRead(job); // stopped at the check: read the form and draft again; own edits are kept
    case 'fill': return viaLogin(job) ? startFill(job, { loginWait: '1' }) : { wait: 'check' }; // nothing is typed before the check
    default: return { stop: `Unknown step: ${String(s).slice(0, 40)}` };
  }
}

function employerDone(job, e) {
  const r = e.result ?? {};
  if (r.live === 'closed') return { stop: 'The employer says this job is closed.' };
  const link = r.employerUrl || r.url;
  const good = r.verdict === 'employer_url' || (r.verdict === 'found' && ['exact', 'origin'].includes(r.match));
  if (good && link) return continuing(job) ? afterSave({ ...job, employerUrl: link }) : startFetch({ ...job, employerUrl: link });
  if (r.verdict === 'found' && ['near', 'contained'].includes(r.match) && link) {
    return { wait: 'same-job', ask: 'same', employerUrl: link, title: r.title ?? '' };
  }
  if (r.verdict === 'unidentified') {
    return { stop: 'The company could not be found from this link. Enter the company and job title, or paste the employer link.', ask: 'company-title' };
  }
  if (r.verdict === 'no_board' || r.verdict === 'board_without_role') {
    return { stop: 'This job could not be found on the employer\'s own site.', ask: 'company-title', nearest: r.nearest ?? [] };
  }
  return { stop: e.message || STOP_TEXT.employer };
}

function fetchDone(job, e) {
  const r = e.result ?? {};
  if (r.exitCode === 3 || r.closed) return { stop: 'The posting is closed.' };
  if (r.miss) return { stop: 'The posting could not be read from the page. Paste the posting text.', ask: 'posting' };
  return { wait: 'chained' }; // the evaluate run starts the score run by itself
}

function readDone(job, e) {
  const b = e.result?.block;
  if (!b) return startDraft(job);
  if (b.code === 'login-wall' || b.code === 'bot-challenge') return { wait: 'login', ask: 'login', message: b.message ?? '' };
  if (b.code === 'expired') return { stop: 'The posting is closed.' };
  return { stop: b.message || 'The form could not be found on this page.', ask: 'form-url' };
}

function runDone(job, e) {
  const s = e.step;
  if (e.status === 'interrupted') return { stop: RESTART };
  if (e.status !== 'done') {
    if (s === 'fetch' && e.result?.exitCode === 3) return { stop: 'The posting is closed.' };
    if (s === 'fetch' && e.result?.miss) return fetchDone(job, e);
    return { stop: e.message || STOP_TEXT[s] || 'The step failed.' };
  }
  switch (s) {
    case 'employer': return employerDone(job, e);
    case 'fetch': return fetchDone(job, e);
    case 'score':
      return e.result?.report === false ? { stop: e.message || 'No report was written.' } : writeOf(job, 'save', 'score');
    case 'cv': return writeOf(job, 'cvSave', 'cv');
    case 'cover':
      if (e.result?.skip) return { ...startRead(job), skipped: { cover: String(e.result.skip).slice(0, 200) } };
      return writeOf(job, 'coverSave', 'cover');
    case 'read': return readDone(job, e);
    case 'draft': return writeOf(job, 'answers', 'draft');
    case 'fill': return { done: 'filled' };
    default: return { stop: `Unexpected run: ${String(s).slice(0, 40)}` };
  }
}

function writeDone(job, e) {
  if (e.status !== 'done') {
    const fix = e.fix ? fixFor(job, e.step) : null;
    if (fix && fix.tries <= MAX_FIXES) return e.step === 'cvSave' ? startCv(job, fix) : startCover(job, fix);
    const stop = e.message || STOP_TEXT[e.step] || 'The save failed.';
    return { stop: fix ? `${stop} Claude corrected it ${MAX_FIXES} times and it was still refused. Press the button to let it try again.` : stop };
  }
  switch (e.step) {
    case 'save': {
      const score = job.score ?? scoreOf(e.markdown);
      return afterSave({ ...job, n: e.n ?? job.n, score, reasons: score !== null && score >= GATE ? [] : reasonsOf(e.markdown) });
    }
    case 'cvSave': return toCover(job);
    case 'coverSave': return startRead(job);
    case 'answers':
      return { wait: 'check' }; // the founder approves before anything is typed or uploaded
    default: return { stop: `Unexpected save: ${String(e.step).slice(0, 40)}` };
  }
}

export function nextMove(job, event) {
  const e = event ?? {};
  if (!job || typeof job !== 'object') return { stop: 'No such job.' };
  if (e.type === 'stop') return { stop: 'Stopped by you.' };
  if (e.type === 'submitted') return { done: 'done' };
  if (e.type === 'retry') return retry(job, e);
  if (['skipped', 'done'].includes(job.status)) return { wait: `job is ${job.status}` };
  switch (e.type) {
    case 'start':
      if (continuing(job) && job.employerUrl) return afterSave(job);
      return startEmployer(job, e);
    case 'run-done': return runDone(job, e);
    case 'write-done': return writeDone(job, e);
    case 'anyway': return job.gate === 'low' || job.gate === 'pending' ? afterSave({ ...job, gate: 'anyway' }) : { wait: 'nothing to confirm' };
    case 'skip': return { done: 'skipped' };
    case 'same':
      if (!e.yes) return { stop: 'You said this is not the same job.' };
      return continuing(job) ? afterSave({ ...job, employerUrl: e.employerUrl || job.employerUrl }) : startFetch({ ...job, employerUrl: e.employerUrl || job.employerUrl });
    case 'approve': // the only way to the fill; e.mode says whether the sign in window is open, gone, or none was needed
      if (e.mode === 'window') return { wait: 'filling' };
      if (e.mode === 'login') return startFill(job, { loginWait: '1' });
      return startFill(job, { ...(e.host ? { expectHost: e.host } : {}), ...(e.noCover ? { noCover: '1' } : {}), cvName: String(e.cvName ?? ''), coverName: e.noCover ? '' : String(e.coverName ?? '') });
    case 'login': return startFill(job, { loginWait: '1' });
    case 'login-ready': return startDraft(job, e.runId);
    case 'fill-result': return { done: 'filled' };
    default: return { stop: `Unknown event: ${String(e.type).slice(0, 40)}` };
  }
}
