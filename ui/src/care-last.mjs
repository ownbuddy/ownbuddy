// What is noted as the last backup after the person deleted one (care-wiring.mjs).
import { dayOf } from '../../scripts/care/care-state.mjs';

// Is `name` the person's only complete backup? Backups of other copies are not theirs to count on.
const theirs = (r) => r.mine && r.state === 'ok';
export const onlyComplete = (rows, name) => rows.some((r) => r.name === name && theirs(r)) && !rows.some((r) => r.name !== name && theirs(r));

// The patch for care.json: a deleted backup is no longer the last one; the newest one made by hand or weekly is.
export function stillGood(care, left, name, place) {
  const patch = {};
  if (care.lastResult?.name === name) patch.lastResult = null;
  if (care.lastGood?.name !== name) return patch;
  const next = left.find((r) => r.mine && (r.state === 'ok' || r.state === 'partial') && r.summary?.kind !== 'safety');
  const s = next?.summary;
  patch.lastGood = s ? { at: s.made, day: dayOf(new Date(s.made)), name: next.name, place, complete: s.complete, files: s.files, bytes: s.bytes, by: s.kind } : null;
  return patch;
}
