// The one rule for a status Undo, shared by the result page and the status-undo action: the entry must be a
// successful status change, the row must still show the status it set, and no later successful entry may have
// undone it already.
import { readTracker } from '../data/tracker.mjs';

// Finds a log entry by id, in the log file or in the in-memory list of entries that could not be logged.
export function findEntry(state, id) {
  if (!state || typeof id !== 'string' || !id) return null;
  return state.memoryEntry?.(id) || state.getLogEntry?.(id) || null;
}

// True when the Undo of this status entry may still be used.
export function statusUndoValid(entry, dataDir, state) {
  if (!entry || entry.action !== 'status' || !entry.ok) return false;
  const { num, to } = entry.change || {};
  if (!Number.isInteger(num) || !to) return false;
  const row = (readTracker(dataDir) || []).find((r) => r.num === num && !r.dup);
  if (!row || row.status !== to) return false;
  const later = state && state.allEntries ? state.allEntries() : [];
  return !later.some((e) => e.id !== entry.id && e.ok && e.undid?.num === num && String(e.time) > String(entry.time));
}
