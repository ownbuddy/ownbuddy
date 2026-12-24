// Two direct actions for the Getting ready checklist. Neither changes personal data, so there is no confirmation page.
//   claude-check: starts the one small Claude test, unless one is already queued or running (the button never starts a second).
//   getting-ready-show: shows the checklist card on Home again (clears the "ready shown" note).
import { HttpError, one } from '../http.mjs';
import { showAgain } from '../data/getting-ready-state.mjs';
import { join } from 'node:path';

const BACKS = ['/getting-ready', '/', '/settings'];
const backOf = (fields) => { const b = one(fields, 'back'); return BACKS.includes(b) ? b : '/getting-ready'; };

export const actions = {
  'claude-check': {
    direct: true,
    validate: (fields) => ({ args: { back: backOf(fields) } }),
    async runDirect(args, ctx) {
      if (!ctx.runs) throw new HttpError(503, 'Runs are not available.');
      const busy = ctx.runs.list().some((r) => r.kind === 'claude-check' && (r.status === 'queued' || r.status === 'running'));
      if (!busy) {
        const r = ctx.runs.start('claude-check', {});
        if (!r.ok) throw new HttpError(409, r.error || 'The check could not start.');
      }
      return { redirect: args.back };
    },
  },
  'getting-ready-show': {
    direct: true,
    validate: (fields) => ({ args: { back: backOf(fields) } }),
    async runDirect(args, ctx) {
      if (!showAgain(join(ctx.dataDir, 'ui-state'))) throw new HttpError(500, 'The choice could not be saved. Check that settings.json in the ui-state folder is a normal file that can be written.');
      return { redirect: args.back };
    },
  },
};
export const drafts = {};
