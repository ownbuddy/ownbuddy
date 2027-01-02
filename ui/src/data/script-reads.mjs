// Read-only script results for the pages. 20 second timeout (in the runner), results kept
// 60 seconds in memory per script and arguments, cleared on demand.
// A failure is an answer, not an exception: { ok: false, message }.
import { val } from '../run/exec.mjs';
import { forgetReads, readScript } from '../run/read-cache.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';

export const CACHE_MS = 60 * 1000;

function firstLine(text) {
  const line = String(text || '').split(/\r?\n/).find((l) => l.trim()) || '';
  return line.trim().slice(0, 200);
}

// paths: { rootDir, dataDir }. Options (for tests): run, now, ttlMs, runOpts.
export function createScriptReads(paths, { run = readScript, now = Date.now, ttlMs = CACHE_MS, runOpts = {} } = {}) {
  const jobSearchDir = jobSearchDirOf(paths.rootDir);
  const cache = new Map();
  let generation = 0; // clear() bumps it, so an older run never refills the cache
  const inflight = new Map(); // two page loads at the same time share one run

  function read(key, args, what, { allowNull = false } = {}) {
    const cacheKey = JSON.stringify([key, args.map((a) => (typeof a === 'string' ? a : a.value))]);
    const hit = cache.get(cacheKey);
    if (hit && now() - hit.at < ttlMs) return Promise.resolve(hit.result);
    cache.delete(cacheKey);
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);
    const p = fetchFresh(key, args, what, allowNull, cacheKey).finally(() => inflight.delete(cacheKey));
    inflight.set(cacheKey, p);
    return p;
  }

  async function fetchFresh(key, args, what, allowNull, cacheKey) {
    const gen = generation;
    const r = await run({ jobSearchDir, dataDir: paths.dataDir, key, args, ...runOpts });
    let result;
    if (!r.ok) {
      const why = firstLine(r.stderr) || r.error || 'unknown problem';
      result = { ok: false, message: `${what} is not available right now: ${why}` };
    } else {
      try {
        const data = JSON.parse(r.stdout);
        result = allowNull && data === null ? { ok: true, data: null } : data && typeof data === 'object' && !Array.isArray(data)
          ? { ok: true, data }
          : { ok: false, message: `${what} is not available right now: the answer was not an object` };
      } catch {
        result = { ok: false, message: `${what} is not available right now: the answer was not readable` };
      }
    }
    if (result.ok && gen === generation) cache.set(cacheKey, { at: now(), result });
    return result;
  }

  return {
    // reportPath: absolute path of a report, found by number by the caller, never from the request.
    keywordMatch: (reportPath) => read('keywordMatch', [val(reportPath), '--json'], 'Keyword coverage'),
    companyHistory: (company) => read('companyHistory', ['--company', val(company)], 'Company history'),
    followupCadence: () => read('followupCadence', ['--json'], 'Follow-up dates'),
    // reportPath: absolute path found by number on the server. { draft: true } reads the evaluation's draft answers.
    // The saved answers may be missing: then the data is null (ok, nothing saved).
    applicationAnswers: (reportPath, { draft = false } = {}) =>
      read('applicationAnswers', ['--report', val(reportPath), draft ? '--read-draft' : '--read'], 'Application answers', { allowNull: true }),
    clear: () => { generation += 1; forgetReads(); cache.clear(); inflight.clear(); },
  };
}
