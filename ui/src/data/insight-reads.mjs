// Reads of the the career tools insight scripts for Analytics, the CV page and Follow-ups: stats, analyze-patterns,
// upskill and rejection-latency. Each answers { available, reason, data } and never throws. Read only.
// They print JSON by default and reject a --json flag (the old dashboard notes the same), so no flags are passed.
import { readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

const WHAT = { stats: 'Search statistics', analyzePatterns: 'Search patterns', upskill: 'Skill gaps', rejectionLatency: 'Quiet companies' };

export async function readInsight(ctx, key) {
  if (!Object.hasOwn(WHAT, key)) return { available: false, reason: 'unknown', data: null };
  const r = await readScript({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, key, args: [] });
  // analyze-patterns exits 1 with its own reason in the JSON when there is too little data; keep that reason.
  if (!r.ok && key === 'analyzePatterns' && r.code === 1 && !r.timedOut) {
    try {
      const d = JSON.parse(r.stdout);
      if (d && typeof d === 'object' && !Array.isArray(d) && typeof d.error === 'string' && d.error !== '') return { available: true, reason: null, data: d };
    } catch { /* fall through to the plain line */ }
  }
  if (!r.ok) return { available: false, reason: `${WHAT[key]} is not available right now.`, data: null };
  try {
    const data = JSON.parse(r.stdout);
    return data && typeof data === 'object' && !Array.isArray(data) ? { available: true, reason: null, data } : { available: false, reason: `${WHAT[key]} gave an answer this page cannot read.`, data: null };
  } catch {
    return { available: false, reason: `${WHAT[key]} gave an answer this page cannot read.`, data: null };
  }
}
