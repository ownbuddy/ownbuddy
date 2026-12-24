// Run kind "scheduled-due": check now which scheduled scans are due and run one due scan (the same runner the background schedule calls,
// with no --job, which takes one due scan per call). Paused scans and scans that are not due yet are left alone.
// build(params, env) -> { program: 'node', key: 'scheduledRunner', args: [], label, writes, contacts }. finalize(output) -> { artifacts }.
import { runKind as one } from './scheduled-run.mjs';

export const runKind = {
  name: 'scheduled-due',
  lane: 'scan',
  timeoutMs: 4800000,
  build() {
    return {
      program: 'node', key: 'scheduledRunner', args: [], label: 'Scheduled scans, check due scans now',
      writes: 'Roles may be added to your Inbox. It runs only a scan that is due (one scan each time you press, as the background schedule does), and saves the time of the run on that scan. If none is due, nothing happens.',
      contacts: ['Greenhouse, Lever, Ashby and Workday job boards'],
    };
  },
  finalize(output) {
    const r = one.finalize(output);
    const art = r.artifacts?.['results.json'];
    if (art) {
      const j = JSON.parse(art);
      if (/idle/i.test(String(output)) && !j.summary.message) j.summary.message = 'No scan is due right now.';
      r.artifacts['results.json'] = JSON.stringify(j);
    }
    return r;
  },
};
