// Actions for insight and follow-ups: remove one logged follow-up (a mistake correction).
// An action is { validate(fields, ctx), plan(args, ctx), recheck? }. Only the number is logged, never the contact or the note.
// drafts: none here.
import { one } from '../http.mjs';
import { readLoggedFollowups } from '../data/logged-followups.mjs';

const NUM = /^\d{1,6}$/;

export const actions = {
  'followup-remove': {
    validate(fields, ctx) {
      const raw = one(fields, 'num').trim();
      if (!NUM.test(raw)) return { error: 'The follow-up number is not a number.' };
      const row = readLoggedFollowups(ctx.dataDir).find((r) => r.num === Number(raw));
      if (!row) return { error: `There is no logged follow-up ${Number(raw)}.` };
      return { args: { row } };
    },
    plan(args) {
      const { row } = args;
      const what = `the follow-up logged on ${row.date}${row.company ? ` for ${row.company}` : ''}${row.channel ? ` by ${row.channel}` : ''}`;
      return {
        sentence: `Remove ${what}.`,
        rows: [`Follow-up ${row.num} is removed (application ${row.appNum ?? 'unknown'}, ${row.company || 'no company'}, ${row.date})`, 'Every other line stays. A copy of the old list is kept.'],
        warning: null,
        steps: [{ kind: 'followupRemove', params: { num: row.num } }],
        dry: { kind: 'followupRemove', params: { num: row.num, dryRun: true } },
        snapshot: null,
        logArgs: { num: row.num },
        undo: null,
        row,
      };
    },
    recheck(plan, { dataDir }) {
      const now = readLoggedFollowups(dataDir).find((r) => r.num === plan.row.num);
      return now && now.date === plan.row.date && now.appNum === plan.row.appNum ? '' : 'This follow-up changed since you asked; please look again.';
    },
  },
};
export const drafts = {};
