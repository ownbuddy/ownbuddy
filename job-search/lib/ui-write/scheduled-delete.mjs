// Adapted from the job-search web dashboard.
// ui-write scheduled-delete [--in <json>] [--dry-run]: delete one scheduled scan. JSON: { id }.
import { readFileSync } from 'node:fs';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { deleteScheduledJob, isSafeScheduledId, readScheduledStore, scheduledStorePath } from '../scheduled/jobs.mjs';

export async function run(ctx) {
  let body;
  try { body = JSON.parse(ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8')); } catch { return { ok: false, error: 'The request could not be read' }; }
  if (!body || !isSafeScheduledId(body.id)) return { ok: false, error: 'The scan is not known' };
  const storePath = scheduledStorePath(getJobSearchRoot());
  if (ctx.dryRun) {
    try { return readScheduledStore(storePath).jobs.some((j) => j.id === body.id && j.status !== 'deleted') ? { ok: true, dryRun: true, changed: false } : { ok: false, error: 'The scan is not known' }; } catch (e) { return { ok: false, error: e.message }; }
  }
  const job = await deleteScheduledJob(storePath, body.id, { backup: true });
  return job ? { ok: true, changed: true } : { ok: false, error: 'The scan is not known' };
}
