// The jobs that run by themselves, for the app: one object the pages and the job-set action use, kept out of app.mjs.
//   read(): the three states, or null when they cannot be read.
//   soon(): the same, but null when it takes longer than waitMs, so Settings and the Scan page never wait for the computer.
//   set(id, on): setJob's answer. options (tests only) go to run/jobs-exec.mjs, plus waitMs.
import { readJobs, setJob } from './run/jobs-exec.mjs';

export const WAIT_MS = 1500;
const SCHEDULE_RUNS = new Set(['setup-schedule', 'setup-schedule-remove']);
const TEST_COPY = 'This is a test copy with its own files. It cannot change the jobs of your real Ownbuddy.';
const OTHER_COPY = 'The scan schedule belongs to your other copy, so it cannot be changed from here.';

// Why this copy may not turn the scan schedule on or off, or ''. job: its state, or nothing when it could not be read.
export const scheduleRefusal = (jobs, job) => (jobs?.testCopy ? TEST_COPY : job?.owner === 'other' ? OTHER_COPY : '');

export function createJobs({ rootDir, dataDir, getRuns, options = {} }) {
  const { waitMs = WAIT_MS, ...rest } = options;
  const scheduleBusy = () => (getRuns()?.list?.() ?? []).some((r) => SCHEDULE_RUNS.has(r.kind) && (r.status === 'queued' || r.status === 'running'));
  const opts = () => ({ ...rest, rootDir, dataDir, scheduleBusy });
  const read = async () => { try { return await readJobs(opts()); } catch { return null; } };
  // A read that is still going is left to end by itself: its commands have their own time limit.
  const soon = () => new Promise((done) => {
    const timer = setTimeout(done, waitMs, null);
    read().then((states) => { clearTimeout(timer); done(states); });
  });
  const set = async (id, on) => { try { return await setJob(id, on, opts()); } catch { return { ok: false, state: null, reason: 'failed' }; } };
  const testCopy = (rest.env ?? process.env).OWNBUDDY_JOBS === '0';
  return { read, soon, set, testCopy, platform: rest.platform ?? process.platform, zone: rest.zone, now: () => (rest.now ? Number(rest.now()) : Date.now()) };
}

// The Settings page with the states for its "Runs by itself" card.
export const withJobStates = (page) => async (ctx) => page({ ...ctx, jobStates: await ctx.jobs?.soon() });
