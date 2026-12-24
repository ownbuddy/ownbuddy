// Write kinds for insight and follow-ups: remove one logged follow-up, clear a pin, seed the first pin. Returns { key, args } or { error }.
import { NUM } from './common.mjs';

export const KINDS = {
  // params: { num, dryRun? } (num is the follow-up number in follow-ups.md, not the application number)
  followupRemove(p) {
    if (!NUM.test(String(p.num))) return { error: 'The follow-up number must be a number' };
    const args = ['remove', String(p.num)];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'followupLog', args };
  },
  // params: { n, dryRun? } (n is the application number). Removes the pinned next date; the cadence default applies again.
  followupClear(p) {
    if (!NUM.test(String(p.n))) return { error: 'The number must be a number' };
    const args = ['clear', String(p.n)];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'followupLog', args };
  },
  // params: { n, dryRun? } (n is the application number). Never --force and never --backfill from here.
  followupSeed(p) {
    if (!NUM.test(String(p.n))) return { error: 'The number must be a number' };
    const args = [String(p.n)];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'followupSeed', args };
  },
};
