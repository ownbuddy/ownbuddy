// Adapted from the job-search web dashboard.
// ui-read scheduled: the scheduled scan jobs and runs, plus the scheduler status. Read only.
// The status looks at one thing only: does the LaunchAgent file exist, and when did the runner last check in (its tick file).
// It never calls launchctl.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { readScheduledStore } from '../scheduled/store.mjs';
import { scheduledStorePath } from '../scheduled/jobs.mjs';

export const SCHEDULE_LABEL = 'io.ownbuddy.scheduled-scan';
const EARLIER_LABEL = 'io.life-ops.scheduled-scan'; // a schedule turned on under the earlier name keeps running

export async function run() {
  const root = getJobSearchRoot();
  const storePath = scheduledStorePath(root);
  let store;
  try { store = readScheduledStore(storePath); } catch (e) { return { ok: false, error: String(e.message || e).split('\n')[0].slice(0, 200) }; }
  const file = (label) => join(process.env.OWNBUDDY_LAUNCH_AGENTS_DIR || join(homedir(), 'Library', 'LaunchAgents'), `${label}.plist`);
  const label = !existsSync(file(SCHEDULE_LABEL)) && existsSync(file(EARLIER_LABEL)) ? EARLIER_LABEL : SCHEDULE_LABEL;
  const plist = file(label);
  let lastTick = null;
  try { lastTick = new Date(statSync(`${storePath}.tick`).mtimeMs).toISOString(); } catch { /* never ran */ }
  return {
    ok: true,
    jobs: store.jobs.filter((j) => j.status !== 'deleted'),
    runs: store.runs.slice(0, 50),
    scheduler: { installed: existsSync(plist), plist, label, lastTick },
  };
}
