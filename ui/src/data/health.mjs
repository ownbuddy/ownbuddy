// Check everything works: runs the lines of health-lines.mjs side by side, each with its own time limit, so one that breaks
// or hangs never holds up the others. The result is kept in {DATA}/ui-state/health.json with its time: line keys, states,
// codes and numbers only, never a name or a path. A second press joins the check that runs. Nothing else is written.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createState } from '../state.mjs';
import { JOB_IDS } from './own-jobs.mjs';

export const LIMIT_MS = 15_000;
export const STATES = Object.freeze(['needs', 'look', 'unchecked', 'notset', 'skipped', 'good']); // the order of the page
export const KEYS = Object.freeze(['parts', 'ai:claude', 'ai:codex', 'ai:copilot', 'ai:ollama', 'files', 'settings', 'space', 'tracker', 'cv', 'profile', 'pdf', 'jobs', 'backup', 'update']);
export const CAREER_KEYS = Object.freeze(['tracker', 'cv', 'profile', 'pdf']);
const FILE = 'health.json';

const count = (v) => Number.isSafeInteger(v) && v >= 0;
// Only what belongs in a result, whatever a line answered or the file holds. null: not a line.
function clean(r) {
  if (!r || !KEYS.includes(r.key) || !STATES.includes(r.state)) return null;
  const code = typeof r.code === 'string' && /^[a-z-]{1,20}$/.test(r.code) ? r.code : '';
  return { key: r.key, state: r.state, code, ...(count(r.n) && { n: r.n }), ...(JOB_IDS.includes(r.job) && { job: r.job }) };
}
const sorted = (lines) => lines.map(clean).filter(Boolean)
  .sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || KEYS.indexOf(a.key) - KEYS.indexOf(b.key));

// lines: [{ key, limit?, run }] where run() answers { state, code, n?, job? }. wait(ms): for tests. -> { at, lines }.
export async function runHealth({ lines, wait, now = () => new Date() }) {
  const one = async ({ key, limit = LIMIT_MS, run }) => {
    let timer;
    const late = wait ? wait(limit) : new Promise((done) => { timer = setTimeout(done, limit); });
    try {
      return { ...(await Promise.race([Promise.resolve().then(run), late.then(() => ({ state: 'unchecked', code: 'late' }))])), key };
    } catch { return { key, state: 'unchecked', code: 'broke' }; } finally { clearTimeout(timer); }
  };
  const results = await Promise.all(lines.map(one));
  return { at: now().toISOString(), lines: sorted(results) };
}

// lines(): the lines for the parts that are on now.
export function createHealth({ dataDir, lines, wait, now = () => new Date() }) {
  const stateDir = join(dataDir, 'ui-state');
  let running = null;
  let kept = null; // for a data folder that cannot be written

  function save(result) {
    kept = result;
    try { if (existsSync(dataDir)) createState(stateDir).writeAtomic(FILE, `${JSON.stringify(result)}\n`); } catch { /* shown from memory */ }
    return result;
  }

  // The last result, or null. The file is data from outside: only the known parts of it are used.
  function last() {
    let saved = null;
    try {
      const v = existsSync(join(stateDir, FILE)) ? JSON.parse(createState(stateDir).readText(FILE)) : null;
      if (v && !Number.isNaN(Date.parse(v.at)) && Array.isArray(v.lines)) saved = { at: v.at, lines: sorted(v.lines.slice(0, 50)) };
    } catch { /* damaged: as if never checked */ }
    return kept && (!saved || Date.parse(kept.at) > Date.parse(saved.at)) ? kept : saved;
  }

  function check() {
    running ??= (async () => runHealth({ lines: lines(), wait, now }))().then(save).finally(() => { running = null; });
    running.catch(() => {});
    return running;
  }

  return { check, last, running: () => !!running, now };
}
