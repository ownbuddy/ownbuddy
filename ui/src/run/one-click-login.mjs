// One click apply, login wait: has the open window shown the form yet? Pure apart from the runs reader.
// The helper writes form.json into its own run folder once the person has signed in and fields appear.
import { RUN_ID_RE } from '../state.mjs';

// True while the job waits on the login run's window and that run left a form.json with fields in it.
export function loginFormReady(job, runs) {
  if (!job?.loginRun || !RUN_ID_RE.test(String(job.loginRun))) return false;
  if (job.status !== 'running' || job.steps?.fill?.status !== 'running' || job.steps.fill.runId !== job.loginRun) return false;
  if (['running', 'done'].includes(job.steps.draft?.status)) return false;
  let form;
  try { form = JSON.parse(runs.readFile(job.loginRun, 'form.json') ?? 'null'); } catch { return false; }
  return Boolean(form && Array.isArray(form.fields) && form.fields.length > 0 && !form.block);
}
