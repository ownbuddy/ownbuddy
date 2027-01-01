// The sign in buttons. Direct: they change no data.
//   signin-start: starts the Claude sign in (or joins the one already open). signin-cancel: stops it.
//   signin-retry: starts again a run that failed for want of the sign in; no other run.
//   codex-signin-start, codex-signin-cancel: the same for Codex. "Not found" while Codex is not in the registry.
//   copilot-signin-start, copilot-signin-cancel: the same for Copilot; copilot-sign-out removes Ownbuddy's stored sign in.
import { HttpError, one } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { canRetry } from '../pages/sign-in-box.mjs';
import { resultHref } from '../pages/task-card.mjs';
import { tabOf } from '../tasks/tasks.mjs';
import { namedOther } from '../pages/named-ai.mjs';

const PAGE = '/sign-in';
const runIdOf = (fields) => { const id = one(fields, 'runId'); return RUN_ID_RE.test(id) ? id : ''; };
const need = (ctx) => { if (!ctx.signIn) throw new HttpError(503, 'Sign in is not available.'); return ctx.signIn; };
const PAGE_CODEX = '/sign-in/codex';
const needCodex = (ctx) => { if (!ctx.signIn?.hasCodex) throw new HttpError(404, 'Not found'); return ctx.signIn; };
const PAGE_COPILOT = '/sign-in/copilot';
const needCopilot = (ctx) => { if (!ctx.signIn?.hasCopilot) throw new HttpError(404, 'Not found'); return ctx.signIn; };
const PAGE_OF = { codex: PAGE_CODEX, copilot: PAGE_COPILOT };
const action = (run) => ({ direct: true, validate: (fields) => ({ args: { runId: runIdOf(fields), fields } }), runDirect: run });

export const actions = {
  'signin-start': action(async (args, ctx) => { need(ctx).start(args.runId); return { redirect: PAGE }; }),
  'signin-cancel': action(async (args, ctx) => { need(ctx).cancel(); return { redirect: PAGE }; }),
  'codex-signin-start': action(async (args, ctx) => { needCodex(ctx).startCodex(args.runId); return { redirect: PAGE_CODEX }; }),
  'codex-signin-cancel': action(async (args, ctx) => { needCodex(ctx).cancel(); return { redirect: PAGE_CODEX }; }),
  'copilot-signin-start': action(async (args, ctx) => { needCopilot(ctx).startCopilot(args.runId, ctx.port); return { redirect: PAGE_COPILOT }; }),
  'copilot-signin-cancel': action(async (args, ctx) => { needCopilot(ctx).cancel(); return { redirect: PAGE_COPILOT }; }),
  'copilot-sign-out': action(async (args, ctx) => { const signIn = needCopilot(ctx); try { await signIn.copilotSignOut(); } catch (e) { throw new HttpError(409, e.message); } return { redirect: '/settings#ai' }; }),
  'signin-retry': action(async (args, ctx) => {
    const old = ctx.runs?.get(args.runId);
    if (!canRetry(old)) throw new HttpError(409, 'This task cannot be started again.');
    // The AI changed since the button was drawn: nothing is sent, and the page is drawn again with the new name.
    if (namedOther(ctx.runs, args.fields, old.kind, old.params, { after: old.id })) return { redirect: PAGE_OF[old.ai] ?? PAGE };
    const s = ctx.runs.start(old.kind, old.params, { after: old.id });
    if (!s.ok) throw new HttpError(409, s.error || 'The task could not start.');
    need(ctx).forget();
    return { redirect: tabOf(old) === 'career' ? resultHref(s.run) : '/tasks' };
  }),
};
