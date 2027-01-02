// One click apply: stopping a job and starting the run of a "start" move. Used by one-click.mjs.
import { ORDER, stepOf } from './one-click-events.mjs';
import { hostOf } from './one-click-check.mjs';
import { coverAhead } from './one-click-plan.mjs';

export const reset = { status: 'pending', runId: null, message: '', error: '' };
export const ACTIVE = ['running', 'waiting'];

export function createRunner({ store, runs, post }) {
  const setSteps = (job, steps, patch = {}) => store.update(job.id, { ...patch, steps });
  const cancel = (runId) => { try { if (runId) runs.cancel(runId); } catch { /* already over */ } };
  const live = (runId) => Boolean(runId) && runs.get(runId)?.status === 'running';

  // Stops the job with a reason. The step to mark: the one the planner names; else the step the job stopped at or
  // the current one, but never a step that is already done. A step still running when the job stops is settled too
  // (its run is cancelled), except the sign in window that the founder may still use.
  function stopJob(job, reason, { step, ask = '', nearest = [], all = false } = {}) {
    const named = ORDER.includes(step) ? step : '';
    const fallback = ORDER.includes(job.stopStep) ? job.stopStep : job.current;
    const fail = named || (ORDER.includes(fallback) && job.steps[fallback]?.status !== 'done' ? fallback : '');
    const steps = {};
    for (const [k, s] of Object.entries(job.steps)) {
      const open = s.status === 'running' || s.status === 'waiting';
      if (!open || k === fail) continue;
      if (!all && k === 'fill' && job.loginRun && live(job.loginRun)) continue;
      if (s.status === 'running') cancel(s.runId);
      steps[k] = { status: 'stopped', error: reason };
    }
    if (fail) steps[fail] = { status: 'stopped', error: reason };
    return setSteps(job, steps, { status: 'stopped', stopStep: fail || Object.keys(steps)[0] || '', ask, nearest, reasonText: reason });
  }

  // The cover letter written while the CV is made. Kept only for the same report; null when it cannot be used any more.
  // A failed one is kept too: its step then stops with the reason and a retry writes a new one.
  const aheadRun = (job) => {
    const run = job.ahead?.runId && job.ahead.report === job.report ? runs.get(job.ahead.runId) : null;
    return run && ['queued', 'running', 'done', 'failed'].includes(run.status) && !run.appliedLogId ? run : null;
  };
  // A letter that cannot be started ahead is no problem: it is written after the CV, as before.
  function startAhead(job) {
    const next = coverAhead(job);
    if (!next || aheadRun(job)) return;
    const r = runs.start(next.kind, { ...next.params, report: String(job.report) }, { ai: job.ai });
    if (r?.ok) store.update(job.id, { ahead: { runId: r.run.id, report: job.report } });
  }

  // Starts the run of a "start" move. Adds what the run kinds need and the planner leaves out (report, formRun).
  function startRun(job, move, event) {
    const { kind, params } = move.start;
    const p = { ...params };
    const step = stepOf(kind, p);
    if ((kind === 'pdf' || kind === 'cover') && !job.report) return stopJob(job, 'The report number is missing.', { step });
    if (kind === 'pdf' || kind === 'cover') p.report = String(job.report);
    if (kind === 'apply-prefill' && !p.formRun) {
      p.formRun = job.steps.read?.runId;
      if (!p.formRun) return stopJob(job, 'The form was not read yet.', { step });
    }
    const early = kind === 'cover' && !p.fixRun && event.type !== 'retry' ? aheadRun(job) : null;
    const r = early ? { ok: true, run: early } : runs.start(kind, p, { ai: job.ai }); // the AI the job began with
    if (!r?.ok) return stopJob(job, r?.error || 'The run could not be started.', { step });
    const steps = {};
    const at = ORDER.indexOf(step);
    // The employer check of a continued tracker row keeps what the row already has.
    const keep = step === 'employer' && job.n && job.steps.save?.status === 'done';
    for (const [k, s] of Object.entries(job.steps)) {
      const i = ORDER.indexOf(k);
      if (k === 'fill' && step === 'draft' && job.loginRun && s.status === 'running') continue; // the open sign in window keeps running
      if (i > at && !keep) steps[k] = { ...reset };
      else if (i < at && s.status === 'waiting') steps[k] = { ...reset, runId: s.runId, status: 'done' };
    }
    if (p.loginWait === '1') for (const k of ['draft', 'answers', 'check']) steps[k] = { ...reset }; // a new window, a new draft
    if (step === 'score' && job.steps.fetch?.status !== 'done') steps.fetch = { ...reset, status: 'done', message: 'Posting text pasted' };
    steps[step] = { ...reset, status: 'running', runId: r.run.id, message: move.note ?? '' };
    for (const [k, why] of Object.entries(move.skipped ?? {})) steps[k] = { status: 'skipped', message: why };
    const patch = { status: 'running', ask: '', nearest: [], reasonText: '', stopStep: '', current: step };
    if (event.type === 'start' || step === 'employer') patch.formUrl = '';
    if (kind === 'evaluate' && step === 'fetch') { patch.employerUrl = p.url; patch.formUrl = ''; patch.confirmedHost = hostOf(p.url); }
    if (kind.startsWith('apply-')) patch.formUrl = p.url;
    if (p.loginWait === '1') { patch.loginRun = r.run.id; patch.viaLogin = true; }
    if (p.posting) patch.postingText = true;
    if (step === 'cv' && job.gate === 'pending') patch.gate = 'pass';
    if (event.type === 'anyway') patch.gate = 'anyway';
    if (kind === 'cover') patch.ahead = null; // used now, or replaced by a new run
    const next = setSteps(job, steps, patch);
    // The run may already have ended while it was being started: hand it over, the step is "running" now.
    if (step === 'cv') startAhead(store.get(job.id));
    const now = runs.get(r.run.id);
    if (now && now.status !== 'running' && now.status !== 'queued') post(job.id, { type: '_run', run: now });
    return next;
  }

  // The scoring run is started by the fetch run itself. Find it so the step shows its run.
  function linkChained(id) {
    setImmediate(() => {
      try {
        const job = store.get(id);
        const fetchRun = job?.steps.fetch?.runId;
        if (!job || job.status !== 'running' || !fetchRun || ['running', 'done', 'stopped'].includes(job.steps.score?.status)) return;
        const next = runs.list().find((r) => r.kind === 'evaluate' && r.params?.oneClick === id && r.params?.postingRun === fetchRun);
        if (next) setSteps(job, { score: { ...reset, status: 'running', runId: next.id } }, { current: 'score' });
        else post(id, { type: '_lost' });
      } catch { /* the page shows the step as it is */ }
    });
  }

  return { stopJob, startRun, linkChained, setSteps, cancel, live };
}
