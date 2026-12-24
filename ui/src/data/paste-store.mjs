// Lists of pasted jobs: one JSON file per paste in {DATA}/ui-state/paste/<id>.json, written through the state helper
// (atomic, no symlinks, inside that folder only). The pasted text itself is never kept: only the jobs read from it.
// A list: { id, status (reading|review|applying|done), items[], ignored[], extra, total, pausedUntil, paused, stopAfter,
//   alerted, ai (chosen when the list was confirmed; none on an older list), createdAt, updatedAt }. An item: { i, title, company, location, posted, url, group, have,
//   employerUrl, link (pending|running|found|missing|closed), linkRun, score (pending|running|done|failed), scoreRun,
//   value, why, error, selected, apply: { status (queued|saving|started|failed|skipped), jobId, error } }.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createState, newId, RUN_ID_RE, StateError } from '../state.mjs';

export const PASTE_DIR = 'paste';
const MAX_BYTES = 512 * 1024;

export function createPasteStore({ stateDir, now = () => new Date() } = {}) {
  if (typeof stateDir !== 'string' || stateDir === '') throw new StateError('No state folder');
  const dir = join(stateDir, PASTE_DIR);
  const state = createState(dir);
  const fileOf = (id) => {
    if (typeof id !== 'string' || !RUN_ID_RE.test(id)) throw new StateError('Bad list id');
    return `${id}.json`;
  };
  const save = (list) => {
    const text = JSON.stringify(list);
    if (Buffer.byteLength(text) > MAX_BYTES) throw new StateError('The list file would be too big');
    state.writeAtomic(fileOf(list.id), text);
    return list;
  };
  function get(id) {
    let text;
    try { text = state.readText(fileOf(id)); } catch { return null; }
    if (text === null) return null;
    try { const l = JSON.parse(text); return l && l.id === id && Array.isArray(l.items) ? l : null; } catch { return null; }
  }
  function create(input) {
    const stamp = now().toISOString();
    return save({ status: 'reading', ignored: [], extra: 0, total: 0, pausedUntil: '', paused: false, stopAfter: false, alerted: false, ...input, id: newId(now), createdAt: stamp, updatedAt: stamp });
  }
  // patch: top level fields; items: { <i>: { ...fields } } merged into those items (apply merges one level deeper).
  function update(id, patch = {}, items = {}) {
    const list = get(id);
    if (!list) throw new StateError('Unknown list');
    const next = { ...list, ...patch, id: list.id, createdAt: list.createdAt, updatedAt: now().toISOString() };
    next.items = list.items.map((it) => {
      const p = items[it.i];
      if (!p) return it;
      return { ...it, ...p, ...(p.apply ? { apply: { ...(it.apply ?? {}), ...p.apply } } : {}) };
    });
    return save(next);
  }
  function list() {
    let names;
    try { if (!lstatSync(dir).isDirectory()) return []; names = readdirSync(dir); } catch { return []; }
    return names.filter((n) => n.endsWith('.json') && RUN_ID_RE.test(n.slice(0, -5))).sort().reverse().map((n) => get(n.slice(0, -5))).filter(Boolean);
  }
  return { create, get, update, list };
}
