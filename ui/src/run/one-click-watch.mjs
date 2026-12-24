// One click apply: what the app does on boot (recover) and every few seconds (tick). Used by one-click.mjs.
import { RESTART, WRITE_KIND } from './one-click-events.mjs';
import { loginFormReady } from './one-click-login.mjs';
import { ACTIVE } from './one-click-run.mjs';

const SUBMITTED = ['Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired'];
// Steps that apply a change: when the app stops in the middle of one, a retry first looks for the result.
const WRITES = [...Object.keys(WRITE_KIND), 'answers'];

export function createWatcher({ store, runs, post, onSettled, setSteps, rowOfJob }) {
  // On boot: a step that was running cannot be followed, so it is stopped with a retry. A run that finished meanwhile
  // is handled. A filled job whose window is gone gets its fill step settled.
  function recover() {
    for (const job of store.list()) {
      if (job.status === 'filled') {
        const fill = job.steps.fill;
        const run = fill?.runId ? runs.get(fill.runId) : null;
        if (fill?.status === 'running' && run?.status !== 'running') {
          const failed = run?.status === 'failed';
          setSteps(job, { fill: failed ? { status: 'stopped', error: run.error || '' } : { status: 'done', message: 'The window is closed.' } });
        }
        continue;
      }
      if (!ACTIVE.includes(job.status)) continue;
      const running = Object.entries(job.steps).filter(([, s]) => s.status === 'running');
      let lost = running.length === 0 && job.status === 'running';
      for (const [k, s] of running) {
        const run = s.runId ? runs.get(s.runId) : null;
        if (!WRITES.includes(k) && run && run.status === 'done') { onSettled(run); continue; }
        lost = true;
        setSteps(store.get(job.id), { [k]: { status: 'stopped', error: RESTART } }, { stopStep: k });
      }
      if (lost) store.update(job.id, { status: 'stopped', reasonText: RESTART });
    }
  }

  // The window waits for a person to sign in. When its form.json shows fields, the drafting run starts on that form.
  // Posted once for each window (keyed by the window's run), not once for each job.
  const loginPosted = new Set();
  function checkLogin(job) {
    if (loginPosted.has(job.loginRun) || !loginFormReady(job, runs)) return;
    loginPosted.add(job.loginRun);
    post(job.id, { type: 'login-ready', runId: job.loginRun });
  }

  // Called every few seconds by the app: the fill window's result file, a submitted row, and the login wait hook.
  function tick() {
    for (const job of store.list().slice(0, 20)) {
      if (job.status === 'running' && job.steps.fill?.status === 'running' && job.steps.fill.runId && runs.readFile(job.steps.fill.runId, 'result.json')) post(job.id, { type: 'fill-result' });
      else if (job.status === 'filled' && SUBMITTED.includes(rowOfJob(job)?.status)) post(job.id, { type: 'submitted' });
      else if (job.loginRun && ACTIVE.includes(job.status)) checkLogin(job);
    }
  }
  return { recover, tick };
}
