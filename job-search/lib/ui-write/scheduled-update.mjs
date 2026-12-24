// Adapted from the job-search web dashboard.
// ui-write scheduled-update [--in <json>] [--dry-run]: edit, pause or resume one scheduled scan. JSON: { id, status?, ...fields }.
import { readFileSync } from 'node:fs';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { patchScheduledJob, isSafeScheduledId, readScheduledStore, scheduledStorePath, parseScheduledJobInput } from '../scheduled/jobs.mjs';

export async function run(ctx) {
  let body;
  try { body = JSON.parse(ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8')); } catch { return { ok: false, error: 'The scan settings could not be read' }; }
  if (!body || typeof body !== 'object' || !isSafeScheduledId(body.id)) return { ok: false, error: 'The scan is not known' };
  const storePath = scheduledStorePath(getJobSearchRoot());
  if (ctx.dryRun) {
    let job;
    try { job = readScheduledStore(storePath).jobs.find((j) => j.id === body.id && j.status !== 'deleted'); } catch (e) { return { ok: false, error: e.message }; }
    if (!job) return { ok: false, error: 'The scan is not known' };
    try { parseScheduledJobInput(body, job); } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true, dryRun: true, changed: false };
  }
  try {
    const job = await patchScheduledJob(storePath, body.id, body, { backup: true });
    return job ? { ok: true, changed: true, job } : { ok: false, error: 'The scan is not known' };
  } catch (e) { return { ok: false, error: e.message }; }
}
