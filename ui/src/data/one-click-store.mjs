// Job files of the one click apply: one small JSON file per job in
// {DATA}/ui-state/one-click/<id>.json. Writes go through the state helper
// (atomic, no symlinks, inside that folder only). Pasted posting text is never kept here.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createState, newId, RUN_ID_RE, StateError } from '../state.mjs';

export const ONE_CLICK_DIR = 'one-click';
export const MAX_JOB_BYTES = 64 * 1024;
export const JOB_STATUSES = Object.freeze(['running', 'waiting', 'stopped', 'skipped', 'filled', 'done']);
const ACTIVE = new Set(['running', 'waiting']);

export function createOneClickStore({ stateDir, now = () => new Date() } = {}) {
  if (typeof stateDir !== 'string' || stateDir === '') throw new StateError('No state folder');
  const dir = join(stateDir, ONE_CLICK_DIR);
  const state = createState(dir);

  function fileOf(id) {
    if (typeof id !== 'string' || !RUN_ID_RE.test(id)) throw new StateError('Bad job id');
    return `${id}.json`;
  }

  function save(job) {
    const text = JSON.stringify(job, null, 2);
    if (Buffer.byteLength(text) > MAX_JOB_BYTES) throw new StateError('The job file would be too big');
    state.writeAtomic(fileOf(job.id), text);
    return job;
  }

  // A damaged or missing file is no job.
  function get(id) {
    const text = state.readText(fileOf(id));
    if (text === null) return null;
    try {
      const job = JSON.parse(text);
      return job && typeof job === 'object' && job.id === id ? job : null;
    } catch { return null; }
  }

  function create(input = {}) {
    const stamp = now().toISOString();
    const job = {
      ...input, id: newId(now), status: 'running', gate: 'pending', steps: {},
      createdAt: stamp, updatedAt: stamp,
    };
    return save(job);
  }

  // Merges a patch (steps merge one level deep). The id and createdAt cannot change.
  function update(id, patch = {}) {
    const job = get(id);
    if (!job) throw new StateError('Unknown job');
    const next = { ...job, ...patch, id: job.id, createdAt: job.createdAt };
    if (patch.steps) {
      next.steps = { ...job.steps };
      for (const [k, v] of Object.entries(patch.steps)) next.steps[k] = { ...(job.steps[k] || {}), ...v };
    }
    next.updatedAt = now().toISOString();
    return save(next);
  }

  // Newest first.
  function list() {
    let names;
    try {
      if (!lstatSync(dir).isDirectory()) return [];
      names = readdirSync(dir);
    } catch { return []; }
    const ids = names.filter((n) => n.endsWith('.json') && RUN_ID_RE.test(n.slice(0, -5))).map((n) => n.slice(0, -5));
    return ids.sort().reverse().map((id) => get(id)).filter(Boolean);
  }

  // The one job that is running or waiting for the founder.
  function active() {
    return list().find((j) => ACTIVE.has(j.status)) || null;
  }

  return { create, get, update, list, active };
}
