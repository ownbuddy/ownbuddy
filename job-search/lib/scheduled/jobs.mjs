// Adapted from the job-search web dashboard.
// Scheduled scan jobs: input checks and the store functions (copy of scheduled-jobs.ts in plain JavaScript).
import { randomUUID } from 'node:crypto';
import { join, isAbsolute, resolve } from 'node:path';
import { isSafeScheduledId, readScheduledStore, withScheduledStore } from './store.mjs';
import { nextScheduledRun } from './cadence.mjs';
import { DEFAULT_FILTERS, parseExplorePatch } from './filters.mjs';

export class ScheduledJobValidationError extends Error {}

export function scheduledStorePath(root, configured = process.env.JOB_SEARCH_SCHEDULED_JOBS_PATH) {
  if (configured) return isAbsolute(configured) ? configured : resolve(root, configured);
  return join(root, 'data', 'scheduled-jobs.json');
}
export const scheduledRunnerResourcePath = (storePath) => `${storePath}.runner`;

function cleanUnit(value, fallback) {
  if (value === undefined) return fallback;
  if (value === 'minutes' || value === 'hours' || value === 'days') return value;
  throw new ScheduledJobValidationError('Invalid schedule unit.');
}

function cleanEvery(value, unit, fallback) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new ScheduledJobValidationError('Invalid cadence.');
  const minimum = unit === 'minutes' ? 15 : 1;
  return Math.min(10_000, Math.max(minimum, Math.round(parsed)));
}

function cleanStartAt(value, fallback) {
  if (value !== undefined && typeof value !== 'string' && typeof value !== 'number') throw new ScheduledJobValidationError('Invalid start time.');
  const parsed = new Date(value ?? fallback);
  if (Number.isNaN(parsed.getTime())) throw new ScheduledJobValidationError('Invalid start time.');
  return parsed.toISOString();
}

function validateTimezone(value) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(); } catch { throw new ScheduledJobValidationError('Invalid timezone.'); }
  return value;
}

export function parseScheduledJobInput(input, base) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ScheduledJobValidationError('Scheduled job body must be an object.');
  const fallbackName = base?.name || 'Scheduled scan';
  const name = String(input.name ?? fallbackName).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || fallbackName;
  if (input.engine !== undefined && input.engine !== 'portals' && input.engine !== 'full') throw new ScheduledJobValidationError('Invalid scan engine.');
  const engine = input.engine === 'portals' || input.engine === 'full' ? input.engine : base?.engine || 'full';
  const unit = cleanUnit(input.unit, base?.unit || 'hours');
  const every = cleanEvery(input.every, unit, base?.every || 1);
  const timezone = validateTimezone(String(input.timezone ?? base?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC').trim().slice(0, 80) || 'UTC');
  const startAt = cleanStartAt(input.startAt, base?.startAt || new Date().toISOString());
  const filters = parseExplorePatch(input.filters && typeof input.filters === 'object' ? input.filters : {}, base?.filters || DEFAULT_FILTERS);
  return { name, engine, unit, every, timezone, startAt, filters };
}

export { isSafeScheduledId, readScheduledStore };

// A new job is always created paused: nothing runs until the founder resumes it.
export function createScheduledJob(storePath, fields, options = {}) {
  return withScheduledStore(storePath, (store) => {
    const now = new Date().toISOString();
    const job = { ...fields, id: randomUUID(), status: 'paused', nextRunAt: fields.startAt, createdAt: now, updatedAt: now };
    store.jobs.push(job);
    return job;
  }, options);
}

export function patchScheduledJob(storePath, id, input, options = {}) {
  if (!isSafeScheduledId(id)) return Promise.resolve(null);
  return withScheduledStore(storePath, (store) => {
    const current = store.jobs.find((j) => j.id === id && j.status !== 'deleted');
    if (!current) return null;
    if (input.status !== undefined && input.status !== 'active' && input.status !== 'paused') throw new ScheduledJobValidationError('Invalid status.');
    const fields = parseScheduledJobInput(input, current);
    const startChanged = fields.startAt !== current.startAt;
    const cadenceChanged = fields.every !== current.every || fields.unit !== current.unit || fields.timezone !== current.timezone;
    Object.assign(current, fields, input.status ? { status: input.status } : {}, { updatedAt: new Date().toISOString() });
    if (startChanged) current.nextRunAt = fields.startAt;
    else if (cadenceChanged || input.status === 'active') current.nextRunAt = nextScheduledRun(current.startAt, fields.every, fields.unit, Date.now(), fields.timezone) || current.nextRunAt;
    return current;
  }, options);
}

export function deleteScheduledJob(storePath, id, options = {}) {
  if (!isSafeScheduledId(id)) return Promise.resolve(null);
  return withScheduledStore(storePath, (store) => {
    const job = store.jobs.find((j) => j.id === id && j.status !== 'deleted');
    if (!job) return null;
    job.status = 'deleted';
    job.updatedAt = new Date().toISOString();
    store.queue = store.queue.filter((q) => q.jobId !== id);
    return job;
  }, options);
}
