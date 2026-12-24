// The sign in buttons. Direct: they change no data.
//   signin-start: starts the Claude sign in (or joins the one already open). signin-cancel: stops it.
//   signin-retry: starts again a run that failed for want of the sign in; no other run.
import { HttpError, one } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { canRetry } from '../pages/sign-in-box.mjs';
import { resultHref } from '../pages/task-card.mjs';
import { tabOf } from '../tasks/tasks.mjs';

const PAGE = '/sign-in';
const runIdOf = (fields) => { const id = one(fields, 'runId'); return RUN_ID_RE.test(id) ? id : ''; };
const need = (ctx) => { if (!ctx.signIn) throw new HttpError(503, 'Sign in is not available.'); return ctx.signIn; };
const action = (run) => ({ direct: true, validate: (fields) => ({ args: { runId: runIdOf(fields) } }), runDirect: run });

export const actions = {
  'signin-start': action(async (args, ctx) => { need(ctx).start(args.runId); return { redirect: PAGE }; }),
  'signin-cancel': action(async (args, ctx) => { need(ctx).cancel(); return { redirect: PAGE }; }),
  'signin-retry': action(async (args, ctx) => {
    const old = ctx.runs?.get(args.runId);
    if (!canRetry(old)) throw new HttpError(409, 'This task cannot be started again.');
    const s = ctx.runs.start(old.kind, old.params, { after: old.id });
    if (!s.ok) throw new HttpError(409, s.error || 'The task could not start.');
    need(ctx).forget();
    return { redirect: tabOf(old) === 'career' ? resultHref(s.run) : '/tasks' };
  }),
};
