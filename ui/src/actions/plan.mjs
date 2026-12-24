// Plans: what a confirmed action will do. Kept in memory only, used once, expire after 10 minutes,
// at most 50 kept. Also the stale row guard and the plain text of the script lines.
import { randomUUID } from 'node:crypto';
import { WRITE_KINDS } from '../run/exec.mjs';
import { scriptEntry } from '../run/scripts.mjs';
import { readTracker } from '../data/tracker.mjs';
import { readInbox } from '../data/inbox.mjs';

export const PLAN_TTL_MS = 10 * 60 * 1000;
export const PLAN_MAX = 50;

export function createPlanStore({ ttlMs = PLAN_TTL_MS, max = PLAN_MAX, now = Date.now } = {}) {
  const plans = new Map(); // id -> plan, oldest first

  function sweep() {
    const t = now();
    for (const [id, p] of plans) if (p.expires <= t) plans.delete(id);
  }

  return {
    // Stores a plan and returns its random id.
    put(plan) {
      sweep();
      while (plans.size >= max) plans.delete(plans.keys().next().value);
      const id = randomUUID();
      plans.set(id, { ...plan, created: now(), expires: now() + ttlMs });
      return id;
    },
    // Looks at a plan without using it. null when unknown or expired.
    peek(id) {
      sweep();
      return plans.get(id) ?? null;
    },
    // Hands out a plan once: a second take gives null.
    take(id) {
      sweep();
      const p = plans.get(id) ?? null;
      plans.delete(id);
      return p;
    },
    size() { sweep(); return plans.size; },
  };
}

// The exact script lines of a plan, as plain text, for the "Technical details" box.
// hideNotes: the words after --note are replaced by their length (for the log).
export function techLines(steps, { hideNotes = false } = {}) {
  const out = [];
  for (const s of steps) {
    const built = Object.hasOwn(WRITE_KINDS, s.kind) ? WRITE_KINDS[s.kind](s.params || {}) : { error: 'unknown' };
    if (built.error) { out.push(`(${built.error})`); continue; }
    const entry = scriptEntry(built.key);
    const words = built.args.map((a) => {
      if (typeof a === 'string') return a;
      return `${a.prefix || ''}${hideNotes && (a.prefix === '--note=' || a.prefix === '--contact=') ? `(${a.value.length} characters)` : a.value}`;
    });
    out.push([entry.file, ...words].join(' '));
  }
  return out;
}

const same = (a, b) => a.company === b.company && a.role === b.role && a.status === b.status
  && (a.reportNum ?? null) === (b.reportNum ?? null);

// Compares the plan snapshot with the files now. Returns '' when nothing changed, else a plain sentence.
export function staleMessage(snapshot, dataDir, today = null) {
  const changed = 'This row changed since you asked; please look again.';
  if (!snapshot) return '';
  if (snapshot.rows) {
    const tracker = readTracker(dataDir);
    if (!tracker) return changed;
    for (const want of snapshot.rows) {
      const now = tracker.find((r) => r.num === want.num && !r.dup);
      if (!now || !same(now, want)) return changed;
      if (want.sole && tracker.filter((r) => r.num === want.num).length !== 1) return 'Another row now uses the same number, so this was not run. Please look again.';
    }
  }
  if (snapshot.lines) {
    const inbox = readInbox(dataDir, today);
    if (inbox.state !== 'ok') return changed;
    for (const want of snapshot.lines) {
      const now = inbox.items.find((i) => i.line === want.line);
      if (!now || now.text !== want.text) return changed;
    }
  }
  return '';
}
