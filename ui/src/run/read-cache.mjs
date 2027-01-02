// Keeps the answer of a read script until something it reads changes. Starting a program for every page view costs a
// third of a second on a Mac and more on Windows; looking at the files' times costs about a millisecond.
// Only for scripts that answer from the career files and today's date alone. Nothing is written to disk.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runScript } from './exec.mjs';
import { scriptPath } from './scripts.mjs';

const KEPT = new Set(['stats', 'analyzePatterns', 'upskill', 'rejectionLatency', 'followupCadence', 'keywordMatch', 'companyHistory']);
const UI_READS = new Set(['portals', 'profile', 'personalization', 'memory', 'cadence-settings', 'rules']); // not 'scheduled': it looks outside the folder
const SKIP = new Set(['output']); // hundreds of finished PDFs, which none of these scripts reads
const MAX_DEPTH = 4;
const MAX_ENTRIES = 60;
// The CV design also says if the browser for PDFs is installed. After a minute its answer is still shown at once, and a new one is fetched behind it.
const LOOK_AGAIN_MS = 60 * 1000;
const cache = new Map(); // what was asked -> { mark, at, answer } (answer is a promise, so two pages at once share one run)

// Name, size, time and file number of every career file the scripts can read, plus the script itself and the day.
export function markOf({ jobSearchDir, dataDir, key }, now = new Date()) {
  const out = [now.toDateString()];
  const add = (path) => { try { const s = statSync(path); out.push(`${path}:${s.size}:${s.mtimeMs}:${s.ino}`); } catch { /* gone meanwhile */ } };
  const walk = (dir, depth) => {
    let found = [];
    try { found = readdirSync(dir, { withFileTypes: true }); } catch { out.push(`${dir}:none`); }
    for (const e of found) {
      const path = join(dir, e.name);
      if (!e.isDirectory()) add(path);
      else if (depth < MAX_DEPTH && !(depth === 0 && SKIP.has(e.name))) walk(path, depth + 1);
    }
  };
  add(scriptPath(jobSearchDir, key));
  walk(join(dataDir, 'career'), 0);
  return out.join('|');
}

const looksAgain = (key, args) => key === 'cvDesign' && args?.[0] === 'status';
const keeps = (key, args) => KEPT.has(key) || looksAgain(key, args) || (key === 'uiRead' && UI_READS.has(args?.[0]));
// A real answer, also analyze-patterns' "too little data" (exit 1). A script that failed is asked again next time.
const good = (key, r) => r.ok || (key === 'analyzePatterns' && r.code === 1 && !r.timedOut);

export function createCachedRead({ run = runScript, now = () => new Date() } = {}) {
  function ask(opts, id, mark, at) {
    const entry = { mark, at, answer: run(opts) };
    const drop = () => { if (cache.get(id) === entry) cache.delete(id); };
    entry.answer.then((r) => { if (!good(opts.key, r)) drop(); }, drop);
    return entry;
  }
  return async (opts) => {
    if (!keeps(opts.key, opts.args) || opts.stdin) return run(opts);
    const id = JSON.stringify([opts.jobSearchDir, opts.dataDir, opts.key, opts.args ?? []]);
    const at = now().getTime();
    const mark = markOf(opts, now());
    const hit = cache.get(id);
    if (hit?.mark === mark && !(looksAgain(opts.key, opts.args) && at - hit.at >= LOOK_AGAIN_MS)) return hit.answer;
    const entry = ask(opts, id, mark, at);
    cache.delete(id);
    cache.set(id, entry);
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
    return hit?.mark === mark ? hit.answer : entry.answer;
  };
}

export const forgetReads = () => cache.clear(); // for tests whose stand-in scripts answer from files of their own
export const readScript = createCachedRead();
