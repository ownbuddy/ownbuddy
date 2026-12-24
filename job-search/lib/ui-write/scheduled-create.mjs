// Adapted from the job-search web dashboard.
// ui-write scheduled-create [--in <json>] [--dry-run]: a new scheduled scan, always created paused.
import { readFileSync } from 'node:fs';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { createScheduledJob, parseScheduledJobInput, scheduledStorePath } from '../scheduled/jobs.mjs';

export async function run(ctx) {
  let body;
  try { body = JSON.parse(ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8')); } catch { return { ok: false, error: 'The scan settings could not be read' }; }
  let fields;
  try { fields = parseScheduledJobInput(body); } catch (e) { return { ok: false, error: e.message }; }
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: false, job: { ...fields, status: 'paused' } };
  const storePath = scheduledStorePath(getJobSearchRoot());
  const job = await createScheduledJob(storePath, fields, { backup: true });
  return { ok: true, changed: true, job };
}
