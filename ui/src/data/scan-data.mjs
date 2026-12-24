// Finding jobs: what the Find jobs page reads. Run results come from the run folder (results.json), the scheduled scans and the
// scheduler status from the read script, and "in the Inbox" from the career files. Read only.
import { app } from '../html.mjs';
import { readFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { runScript } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { careerFile, attempt } from '../files.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { offerKey } from './explore.mjs';
import { readTracker } from './tracker.mjs';

const MAX_RESULTS = 2 * 1024 * 1024;

// The results of one finished scan or AI search run: { kind, offers, summary, filters? } or null. Never throws.
export function readRunResults(stateDir, runId) {
  if (!RUN_ID_RE.test(String(runId))) return null;
  try {
    const path = join(stateDir, 'runs', runId, 'results.json');
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_RESULTS) return null;
    const j = JSON.parse(readFileSync(path, 'utf8'));
    return j && Array.isArray(j.offers) ? j : null;
  } catch { return null; }
}

// Keys of every address that is already in the Inbox (any section of pipeline.md), the scan history or the tracker.
export function knownKeys(dataDir) {
  const keys = new Set();
  const add = (u) => { if (/^https?:\/\//i.test(u || '')) keys.add(offerKey(u)); };
  const pipe = attempt(() => careerFile(dataDir, 'pipeline.md')).value;
  if (pipe) for (const m of pipe.matchAll(/https?:\/\/[^\s|)>\]]+/g)) add(m[0]);
  const tracker = attempt(() => readTracker(dataDir)).value;
  for (const r of tracker ?? []) add(r.url);
  return keys;
}

// { ok, jobs, runs, scheduler } or { ok: false, message }. Runs ui-read scheduled (reads two files and the store; no launchctl).
export async function readScheduled({ rootDir, dataDir }, run = runScript) {
  const r = await run({ jobSearchDir: jobSearchDirOf(rootDir), dataDir, key: 'uiRead', args: ['scheduled', '--json'] });
  if (!r.ok) return { ok: false, message: app('The scheduled scans could not be read right now.') };
  try {
    const d = JSON.parse(r.stdout);
    return d && d.ok ? d : { ok: false, message: app('The scheduled scans could not be read right now.') };
  } catch { return { ok: false, message: app('The scheduled scans could not be read right now.') }; }
}

