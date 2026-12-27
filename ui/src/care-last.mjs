// What is noted as the last backup after the person deleted one (care-wiring.mjs).
import { dayOf } from '../../scripts/care/care-state.mjs';

// The row of the list that was pressed: a name can be in both places. side: 'disk', 'computer' or '' (then only when it
// cannot be two). Rows without `where` are on this computer.
export function findRow(rows, name, side) {
  const named = rows.filter((r) => r.name === name);
  if (side) return named.find((r) => (r.where ?? 'computer') === side);
  return named.length === 1 ? named[0] : undefined;
}
// Under what name a damaged backup is noted: one place's does not mark its twin.
export const damagedKey = (name, onDisk) => (onDisk ? `disk/${name}` : name);

// Is `name` the person's only complete backup? Backups of other copies are not theirs to count on.
const theirs = (r) => r.mine && r.state === 'ok';
export function onlyComplete(rows, name, side) {
  const me = findRow(rows, name, side);
  return !!me && theirs(me) && !rows.some((r) => r !== me && theirs(r));
}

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
