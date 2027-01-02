// One click apply: the orchestrator. It chains the runs and writes that exist today; it adds no new power.
// The planner (one-click-plan.mjs) says what comes next; this file does it and keeps the job file (data/one-click-store.mjs).
// Job fields (top level): id, url, company, title, employerUrl, formUrl, n (tracker row), report, score, reasons[], gate
// (pending|low|pass|anyway|skipped), status (running|waiting|stopped|skipped|filled|done), ask ('same'|'login'|'posting'|
// 'company-title'|'form-url'|'check'|''), nearest[], sameTitle, stopStep, warnings[], loginRun (the open sign in window),
// viaLogin (the form needs a sign in), postingText, confirmedHost (host the founder confirmed: employer or pasted link),
// ai (the AI chosen when the job was confirmed; none on an older job), drafted (hashes of the drafted answers), check (see one-click-check.mjs), steps.
// steps.<key>: { status (pending|running|done|stopped|waiting|skipped), runId, message, error } for the keys in ORDER.
// After the answers are drafted the job waits (status waiting, ask check). Only approve(id) starts the fill.
// Never submits a form. Pasted posting, form text and Claude output are data and are never read as instructions.
import { nextMove } from './one-click-plan.mjs';
import { createOneClickStore } from '../data/one-click-store.mjs';
import { createState } from '../state.mjs';
import { readTracker } from '../data/tracker.mjs';
import { trackedRow } from '../data/tracked-row.mjs';
import { postingUrl, cleanText, NUM } from './kinds/common.mjs';
import { ORDER as STEPS, WRITE_KIND, stepOf, runToEvent } from './one-click-events.mjs';
import { applyProposal, saveAnswers, savedResult, rowPatch } from './one-click-write.mjs';
import { answersFor, buildCheck, checkHash, compactCheck, fillOutcome, hostOf, writeAnswersFile, writeApproved } from './one-click-check.mjs';
import { createRunner, reset, ACTIVE } from './one-click-run.mjs';
import { createWatcher } from './one-click-watch.mjs';

export const ORDER = STEPS;
const STARTABLE = ['Evaluated', 'Speculative'];
const NEEDS_CHECK = ['anyway', 'skip', 'same', 'login', 'login-ready', 'approve'];
const WINDOW_OPEN = 'A form window is still open. Close it first.';

export function createOneClick({ stateDir, dataDir, runs, runWriteSequence, appendLog, now = () => new Date(), jobSearchDir, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), busyMs = 2000, busyTries = 10 }) {
  const store = createOneClickStore({ stateDir, now });
  const state = createState(stateDir);
  const deps = { runs, runWriteSequence, appendLog, dataDir, jobSearchDir, wait, busyMs, busyTries, state, stateDir };
  const queue = [];
  let draining = null;
  const post = (id, event) => { queue.push({ id, event }); return drain(); };
  const { stopJob, startRun, linkChained, setSteps, cancel, live } = createRunner({ store, runs, post });
  const rowOfJob = (job) => (readTracker(dataDir) ?? []).find((r) => r.num === Number(job.n) && !r.dup) ?? null;

  // The tracker row of the job (by number, else by link): a plain sentence when it is already past Evaluated or Speculative.
  function rowBlock(job) {
    const row = job.n ? rowOfJob(job) : [job.employerUrl, job.url].filter(Boolean).map((l) => trackedRow(dataDir, l)).find(Boolean);
    return row && !STARTABLE.includes(row.status) ? `Row ${row.num} is already marked ${row.status}.` : '';
  }
  // Another job's form window that is still open.
  const windowOpen = (exceptId) => store.list().some((j) => j.id !== exceptId && live(j.steps.fill?.runId));
  const ownWindow = (job) => live(job.steps.fill?.runId) && !(job.viaLogin && job.steps.fill.runId === job.loginRun && ACTIVE.includes(job.status));
  const startGuard = (job) => (store.active() && store.active().id !== job.id ? 'Another job is already running.' : (windowOpen(job.id) ? WINDOW_OPEN : rowBlock(job)));

  // The job goes to the check step: nothing has been typed or uploaded and nothing is until approve(id).
  function enterCheck(job, { host = '', note = '', refresh = false } = {}) {
    if (host) cancel(job.steps.fill?.runId); // the window landed on another site: close it
    const check = compactCheck(buildCheck(job, deps, host || (refresh ? job.check?.host : '')), note);
    const keepWindow = !host && job.viaLogin && job.steps.fill?.status === 'running' && live(job.loginRun);
    const steps = { check: { status: 'waiting', message: '', error: '' }, ...(keepWindow ? {} : { fill: { ...reset } }) };
    return setSteps(job, steps, { status: 'waiting', ask: 'check', check, reasonText: '', stopStep: '', nearest: [], current: 'check' });
  }

  async function applyMove(job, move, event) {
    if (move.start) { startRun(job, move, event); return; }
    if (move.write) {
      const { runId, step } = move.write;
      setSteps(job, { [step]: { ...reset, status: 'running', runId } }, { status: 'running', current: step });
      const fresh = store.get(job.id);
      const ev = step === 'answers' ? saveAnswers({ job: fresh, runId, deps }) : await applyProposal({ job: fresh, step, runId, deps });
      let j = store.get(job.id);
      if (!j || !ACTIVE.includes(j.status)) return; // stopped while the write ran
      const patch = {};
      if (ev.n) { patch.n = ev.n; patch.report = ev.report; }
      if (ev.warnings) patch.warnings = ev.warnings;
      if (ev.drafted) patch.drafted = ev.drafted;
      if (['cvSave', 'coverSave'].includes(step)) patch.fix = ev.fix ? { ...ev.fix, step, runId, tries: (fresh.fix?.step === step ? fresh.fix.tries : 0) + 1 } : null;
      j = setSteps(j, { [step]: { status: ev.status === 'done' ? 'done' : 'stopped', runId, message: ev.count ? `${ev.count} answers drafted` : '', error: ev.status === 'done' ? '' : ev.message } }, patch);
      const block = ev.status === 'done' && step === 'save' ? rowBlock(j) : '';
      if (block) { stopJob(j, block); return; }
      return applyMove(j, nextMove(j, ev), ev);
    }
    if (move.wait) {
      const w = move.wait;
      if (w === 'low-score') return void setSteps(job, { score: { status: 'waiting' } }, { status: 'waiting', gate: 'low', score: move.score ?? job.score, reasons: move.reasons ?? job.reasons ?? [], ask: '' });
      if (w === 'same-job') return void setSteps(job, { employer: { status: 'waiting' } }, { status: 'waiting', ask: 'same', employerUrl: move.employerUrl, sameTitle: move.title ?? '' });
      if (w === 'login') return void setSteps(job, { read: { status: 'waiting', message: move.message || '' } }, { status: 'waiting', ask: 'login' });
      if (w === 'check') { enterCheck(job); return; }
      if (w === 'filling') return void setSteps(job, { check: { status: 'done' } }, { status: 'running', ask: '', current: 'fill' }); // the open window types now
      if (w === 'chained') { store.update(job.id, { status: 'running' }); linkChained(job.id); }
      return;
    }
    if (move.stop) { stopJob(job, move.stop, { step: event.step, ask: move.ask, nearest: move.nearest, all: event.type === 'stop' }); return; }
    if (move.done) {
      const patch = { status: move.done, ask: '', nearest: [] };
      if (move.done === 'skipped') patch.gate = 'skipped';
      store.update(job.id, patch);
    }
  }

  // The fill run ended, or its result file appeared (run is null then). Filled only when the helper says ok and filled a field.
  function settleFill(job, run) {
    const fill = job.steps.fill ?? {};
    if (run && fill.runId !== run.id) return;
    if (job.status === 'filled') { if (run) setSteps(job, { fill: { status: run.status === 'done' ? 'done' : 'stopped', runId: run.id, error: run.status === 'done' ? '' : (run.error || '') } }); return; }
    if (job.status === 'waiting' && job.ask === 'check') { if (run) setSteps(job, { fill: { ...reset } }); return; } // the sign in window ended while the check waited
    if (job.status !== 'running' || fill.status !== 'running') return;
    const out = fillOutcome(runs, fill.runId);
    if (out.kind === 'host') { enterCheck(job, { host: out.host }); return; }
    if (out.kind === 'filled') {
      if (run) setSteps(job, { fill: { status: 'done', runId: run.id, message: '', error: '' } });
      store.update(job.id, { status: 'filled', ask: '', nearest: [] });
      return;
    }
    if (out.kind === 'none' && !run) return; // the window is still working
    cancel(fill.runId);
    const message = out.kind === 'fail' ? out.message : (run.status === 'done' ? 'The window was closed before the form was filled.' : (run.error || 'The form could not be filled.'));
    stopJob(job, message, { step: 'fill' });
  }

  // The whole check as it stands now (complete labels and values, the hash to post back); null unless the job waits at the check.
  function checkView(id) {
    const job = store.get(id);
    if (!job || job.status !== 'waiting' || job.ask !== 'check') return null;
    const c = buildCheck(job, deps, job.check?.host || '');
    return { ...c, total: c.answers.length, hash: checkHash(c), note: job.check?.note || '' };
  }
  const CHANGED = 'The answers changed after you looked at them. Read them again, then click "Fill the form".';

  // Writes the answers file, then lets the fill go. Only here is the answers file written for a sign in window.
  function approveJob(job, hash) {
    if (!hash || hash !== checkView(job.id)?.hash) { enterCheck(job, { note: CHANGED, refresh: true }); return null; } // not what was shown
    const open = job.viaLogin && job.steps.fill?.status === 'running' && job.steps.fill.runId === job.loginRun && live(job.loginRun);
    const mode = open ? 'window' : (job.viaLogin ? 'login' : 'run'); // login: the window is gone, sign in again first
    if (mode !== 'login') {
      const merged = answersFor(job, deps);
      try { if (!merged) throw new Error('no key'); writeAnswersFile(state, merged.key, merged.file); if (mode === 'window') writeApproved({ job, state, merged, dataDir }); } catch { stopJob(job, 'The answers could not be saved.', { step: 'check' }); return null; }
    }
    return { type: 'approve', mode, host: job.check?.host || '', noCover: job.steps.cover?.status === 'skipped', cvName: job.check?.cvName || '', coverName: job.check?.coverName || '' };
  }

  // One event for one job. Run results are turned into the planner's names first.
  async function handle(id, ev) {
    let job = store.get(id);
    if (!job) return;
    let event = ev;
    if (ev.type === '_lost') {
      if (job.status === 'running' && job.steps.score?.status !== 'running') stopJob(job, 'The scoring run could not be started.', { step: 'score' });
      return;
    }
    if (NEEDS_CHECK.includes(ev.type) && !ACTIVE.includes(job.status)) return; // stopped meanwhile
    if (ev.type === 'login-ready' && !(job.status === 'running' && job.steps.fill?.status === 'running')) return;
    if (ev.type === '_run') {
      const run = ev.run;
      const step = stepOf(run.kind, run.params);
      const st = job.steps[step];
      if (!step || run.params?.oneClick !== id) return;
      if (run.id === job.loginRun) job = store.update(id, { loginRun: null }); // that window is over
      if (step === 'fill') return settleFill(job, run);
      if (!ACTIVE.includes(job.status)) return;
      const fromChain = step === 'score' && job.steps.fetch?.status === 'done' && (!st || st.status === 'pending');
      if (!(st?.status === 'running' || fromChain) || (st?.runId && st.runId !== run.id)) return;
      const got = runToEvent(run, { runs, stateDir });
      event = got.event;
      const ok = event.status === 'done';
      const fields = got.fields ?? {};
      const link = step === 'employer' ? (event.result?.employerUrl || event.result?.url || '') : '';
      if (link && job.n && job.steps.save?.status === 'done') { fields.employerUrl = link; fields.confirmedHost = hostOf(link); }
      job = setSteps(job, { [step]: { status: ok ? 'done' : 'stopped', runId: run.id, message: got.note ?? '', error: ok ? '' : (event.message || '') } }, fields);
      const block = ok && step === 'employer' ? rowBlock({ ...job, employerUrl: link || job.employerUrl }) : '';
      if (block) { stopJob(job, block); return; }
    } else if (ev.type === 'fill-result') {
      return settleFill(job, null);
    } else if (ev.type === 'refill') {
      return void (job.status === 'filled' && enterCheck(job));
    } else if (ev.type === 'approve') {
      event = job.status === 'waiting' && job.ask === 'check' ? approveJob(job, ev.hash) : null;
      if (!event) return;
    } else if (ev.type === 'retry') {
      if (job.status !== 'stopped' || job.steps[ev.step]?.status !== 'stopped') return;
      const patch = {};
      if (ev.url && ev.step === 'employer') { patch.url = ev.url; patch.confirmedHost = hostOf(ev.url); }
      if (ev.url && ['fetch', 'score'].includes(ev.step)) { patch.employerUrl = ev.url; patch.confirmedHost = hostOf(ev.url); }
      if (ev.url && ['read', 'draft', 'answers', 'fill'].includes(ev.step)) { patch.formUrl = ev.url; patch.confirmedHost = hostOf(ev.url); }
      if (ev.company !== undefined && ev.step === 'employer') patch.company = ev.company;
      if (ev.title !== undefined && ev.step === 'employer') patch.title = ev.title;
      if (Object.keys(patch).length) job = store.update(id, patch);
      event = { ...ev, loginOpen: Boolean(job.loginRun) && live(job.loginRun) };
      if (job.fix && [ev.step, `${ev.step}Save`].includes(job.fix.step)) job = store.update(id, { fix: { ...job.fix, tries: 1 } }); // a new press gives it new tries
      if (WRITE_KIND[ev.step]) {
        const found = savedResult({ job, step: ev.step, deps });
        const runId = job.steps[{ save: 'score', cvSave: 'cv', coverSave: 'cover' }[ev.step]]?.runId;
        if (found) {
          const n = found.n ? { n: found.n, report: found.report } : {};
          job = setSteps(job, { [ev.step]: { status: 'done', message: found.message, error: '' } }, { status: 'running', ask: '', stopStep: '', reasonText: '', ...n });
          return applyMove(job, nextMove(job, found), found);
        }
        if (runs.get(runId)?.appliedLogId === 'applying') runs.finishApply(runId, { ok: false, failedAt: 0 }); // a claim left by a crash, nothing was written
      }
    } else if (ev.type === 'same') {
      event = { ...ev, employerUrl: job.employerUrl };
      if (ev.yes && job.employerUrl) job = store.update(id, { confirmedHost: hostOf(job.employerUrl) });
    } else if (ev.type === 'login-ready' || ev.type === 'login') {
      event = { ...ev };
    }
    return applyMove(job, nextMove(job, event), event);
  }

  // The loop is marked as running before its first await, so a run that fails inside runs.start (and posts at once) is queued, not lost.
  function drain() {
    if (draining) return draining;
    let release;
    draining = new Promise((r) => { release = r; });
    (async () => {
      try {
        while (queue.length) {
          const { id, event } = queue.shift();
          try { await handle(id, event); } catch {
            try { const j = store.get(id); if (j && ACTIVE.includes(j.status)) stopJob(j, 'Something went wrong in this step.', { step: j.current }); } catch { /* nothing more to do */ }
          }
        }
      } finally { draining = null; release(); }
    })();
    return draining;
  }

  const fail = (error) => ({ ok: false, error });
  const view = (id, done) => ({ ok: true, job: store.get(id), done });
  const cap = (v, n) => cleanText(typeof v === 'string' ? v : '', n);
  function start(input = {}, list = null) { // list: { ai } of the pasted list this job comes from, never from a request
    const url = postingUrl(typeof input.url === 'string' ? input.url.trim() : '');
    if (!url) return fail('The job link must be a web address.');
    // queue (a pasted list's apply queue): a job that only waits for the founder does not hold up the next one.
    const busy = input.queue === true ? store.list().find((j) => j.status === 'running') : store.active();
    if (busy) return { ...fail('Another job is already running.'), activeId: busy.id };
    if (windowOpen(null)) return fail(WINDOW_OPEN);
    let row = null;
    if (input.n !== undefined && input.n !== null && input.n !== '') {
      row = NUM.test(String(input.n)) ? (readTracker(dataDir) ?? []).find((r) => r.num === Number(input.n) && !r.dup) : null;
      if (!row || !Number.isInteger(row.reportNum)) return fail('That tracker row was not found.');
      if (!STARTABLE.includes(row.status)) return fail(`Row ${row.num} is already marked ${row.status}.`);
    }
    const ai = list ? list.ai : runs.aiFor?.('evaluate');
    const job = store.create({
      ...(ai === undefined ? {} : { ai }), url, company: cap(input.company, 200), title: cap(input.title, 200), employerUrl: '', formUrl: '', postingText: false, n: null, report: null,
      score: null, reasons: [], warnings: [], ask: '', nearest: [], sameTitle: '', loginRun: null, viaLogin: false, confirmedHost: hostOf(url), drafted: {}, check: null,
      current: '', stopStep: '', reasonText: '',
    });
    if (row) store.update(job.id, rowPatch(dataDir, row)); // the saved report gives company, title, score and reasons; the employer check comes next, then the 4.0 gate
    return { ...view(job.id, post(job.id, { type: 'start' })), id: job.id };
  }

  const onSettled = (run) => (run?.params?.oneClick ? post(run.params.oneClick, { type: '_run', run }) : Promise.resolve());

  const need = (id, ok, text) => {
    const job = store.get(id);
    if (!job) return fail('That job is not known.');
    return ok(job) ? { job } : fail(text);
  };
  const guarded = (g) => { const why = g.job ? startGuard(g.job) : ''; return why ? fail(why) : g; };

  function retry(id, step, extra = {}) {
    const g = guarded(need(id, (j) => j.status === 'stopped' && STEPS.includes(step) && j.steps[step]?.status === 'stopped', 'That step is not stopped.'));
    if (!g.job) return g;
    const e = { type: 'retry', step };
    const url = postingUrl(typeof extra?.url === 'string' ? extra.url.trim() : '');
    if (url) e.url = url;
    if (typeof extra?.posting === 'string' && extra.posting.trim()) e.posting = extra.posting.slice(0, 20000);
    if (typeof extra?.company === 'string') e.company = cap(extra.company, 200);
    if (typeof extra?.title === 'string') e.title = cap(extra.title, 200);
    return view(id, post(id, e));
  }
  const waitingFor = (id, ok, text, event) => { const g = need(id, (j) => j.status === 'waiting' && ok(j), text); return g.job ? view(id, post(id, event)) : g; };
  const anyway = (id) => waitingFor(id, (j) => j.gate === 'low', 'There is no score to confirm.', { type: 'anyway' });
  const skip = (id) => waitingFor(id, () => true, 'There is nothing to skip.', { type: 'skip' });
  const same = (id, yes) => waitingFor(id, (j) => j.ask === 'same', 'There is no job to confirm.', { type: 'same', yes: yes === true });
  const login = (id) => waitingFor(id, (j) => j.ask === 'login', 'The form is not waiting for a sign in.', { type: 'login' });
  // The only way to the fill: the founder has seen the check.
  // hash: the one the page showed. If what would be typed is different now, nothing is filled and the check is shown again.
  function approve(id, hash) {
    const g = need(id, (j) => j.status === 'waiting' && j.ask === 'check', 'There is nothing to approve.');
    if (!g.job) return g;
    if (ownWindow(g.job) || windowOpen(id)) return fail(WINDOW_OPEN);
    if (!hash || hash !== checkView(id)?.hash) { enterCheck(g.job, { note: CHANGED, refresh: true }); return { ...fail(CHANGED), changed: true }; }
    return view(id, post(id, { type: 'approve', hash }));
  }
  // A filled form whose window is gone: through the check again.
  function refill(id) {
    const g = guarded(need(id, (j) => j.status === 'filled', 'This form is not filled yet.'));
    if (!g.job) return g;
    if (ownWindow(g.job)) return fail(WINDOW_OPEN);
    return view(id, post(id, { type: 'refill' }));
  }
  // Recorded at once. Every run of the job is cancelled, and no later step starts.
  function stop(id) {
    const g = need(id, (j) => ACTIVE.includes(j.status), 'This job is not running.');
    if (!g.job) return g;
    for (const r of runs.list()) if (r.params?.oneClick === id && ['queued', 'running'].includes(r.status)) cancel(r.id);
    stopJob(g.job, 'Stopped by you.', { all: true });
    return view(id, draining || Promise.resolve());
  }

  const { recover, tick } = createWatcher({ store, runs, post, onSettled, setSteps, rowOfJob });
  return { start, onSettled, retry, anyway, skip, same, stop, login, approve, refill, checkView, recover, tick, get: (id) => store.get(id), list: () => store.list(), active: () => store.active() };
}
