// Turn one of the jobs that run by themselves on or off (Settings, "Runs by itself"). One press, no confirm page: it can
// be turned back and keeps every file (settings-care.md, section 9). The answer is a fixed code in the address, never text.
import { one } from '../http.mjs';
import { JOB_IDS } from '../data/own-jobs.mjs';

export const actions = {
  'job-set': {
    direct: true,
    validate(fields) {
      const id = one(fields, 'job');
      const on = one(fields, 'on');
      if (!JOB_IDS.includes(id)) return { error: 'That job is not known.' };
      if (on !== '1' && on !== '0') return { error: 'Choose on or off.' };
      return { args: { id, on: on === '1' } };
    },
    async runDirect({ id, on }, ctx) {
      const r = ctx.jobs ? await ctx.jobs.set(id, on) : { ok: false, reason: 'failed' };
      const way = on ? 'on' : 'off';
      const done = r.ok ? way : r.reason === 'busy' ? 'busy' : r.reason === 'not-allowed' ? 'blocked' : `${r.reason === 'refused' ? 'refused' : 'failed'}-${way}`;
      return { redirect: `/settings/jobs?done=${done}&job=${id}#job-${id}` };
    },
  },
};
