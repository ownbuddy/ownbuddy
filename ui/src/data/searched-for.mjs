// The title words and places a job search used: those of the person's list (portals.yml) plus any typed ones. Read only.
// Shown when a search finds nothing, so the person knows what to change.
import { readPortalFilters } from './portals-read.mjs';

const merged = (...lists) => {
  const out = [];
  for (const w of lists.flat().map((v) => String(v).replace(/^(?:word|stem):/, ''))) if (w && !out.some((o) => o.toLowerCase() === w.toLowerCase())) out.push(w);
  return out;
};

export function searchedFor(dataDir, typed = {}) {
  let list = null;
  try { list = dataDir ? readPortalFilters(dataDir) : null; } catch { /* the typed words only */ }
  return {
    words: merged(list?.positive ?? [], typed.positive ?? []),
    places: merged(list?.allow ?? [], list?.alwaysAllow ?? [], typed.allow ?? [], typed.alwaysAllow ?? []),
  };
}
