// The fixed set of actions and the two routes' handlers. An action is { validate(fields, ctx) -> { args } | { error },
// plan(args, ctx) -> plan }. "do" only validates and stores a plan; nothing runs until the confirm POST.
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError, one } from '../http.mjs';
import { createState } from '../state.mjs';
import { runWriteSequence, isWriteBusy, BUSY_MESSAGE } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { createPlanStore, staleMessage, techLines } from './plan.mjs';
import { actions as pipeline } from './pipeline.mjs';
import { actions as status } from './status.mjs';
import { actions as inbox } from './inbox.mjs';
import { actions as interview } from './interview.mjs';
import { summarize, stopInfo } from './summary.mjs';
import { actions as runs, drafts as runsDrafts } from './runs.mjs';
import { actions as aiApp, drafts as aiAppDrafts } from './ai-app.mjs';
import { actions as setup, drafts as setupDrafts } from './setup.mjs';
import { actions as scan, drafts as scanDrafts } from './scan.mjs';
import { actions as cvStudio, drafts as cvStudioDrafts } from './cv-studio.mjs';
import { actions as applyHelper, drafts as applyHelperDrafts } from './apply-helper.mjs';
import { actions as insight, drafts as insightDrafts } from './insight.mjs';
import { actions as portals, drafts as portalsDrafts } from './portals.mjs';
import { actions as assistant, drafts as assistantDrafts, startShortlistRuns } from './assistant.mjs';
import { actions as followups, drafts as followupsDrafts } from './followups.mjs';
import { actions as cvUpload, drafts as cvUploadDrafts } from './cv-upload.mjs';
import { actions as modulesSet } from './modules.mjs';
import { actions as ownJobs } from './own-jobs.mjs';
import { actions as care } from './care.mjs';
import { actions as check } from './check.mjs';
import { actions as macApp } from './mac-app.mjs';
import { actions as oneClick } from './one-click.mjs';
import { actions as pasteJobs } from './paste-jobs.mjs';
import { actions as skills } from './skills.mjs';
import { actions as projectAdd } from './project-add.mjs';
import { actions as updates } from './update.mjs';
import { actions as gettingReady } from './getting-ready.mjs';
import { actions as design, drafts as designDrafts } from './design.mjs';
import { actions as signin } from './signin.mjs';
import { actions as aiChoice } from './ai-choice.mjs';
import { actions as setUp } from './set-up.mjs';
import { actions as coverPdf } from './cover-pdf.mjs';
import { MISSING as CLAUDE_GONE } from '../run/providers/claude-words.mjs';
import { scoreNeeds, NEED_PAGE } from '../data/score-ready.mjs';
import { collectNotes, cleanAnswer, redact } from './log-clean.mjs';

export const DEFINITIONS = Object.freeze({
  ...status, ...pipeline, ...inbox, ...interview, ...followups, ...runs, ...aiApp, ...setup, ...scan, ...cvStudio, ...applyHelper, ...insight, ...portals, ...assistant, ...cvUpload, ...modulesSet, ...oneClick, ...pasteJobs, ...skills, ...projectAdd, ...updates, ...gettingReady, ...design, ...signin, ...aiChoice, ...setUp, ...coverPdf, ...ownJobs, ...care, ...check, ...macApp,
});
// The fixed draft names (POST /career/draft/<name>); each is handled by one of the action files.
export const DRAFT_NAMES = Object.freeze(['cv-studio', 'shortlist', 'assistant', 'settings', 'apply-helper']);
export const DRAFTS = Object.freeze({
  ...runsDrafts, ...aiAppDrafts, ...setupDrafts, ...scanDrafts, ...cvStudioDrafts, ...applyHelperDrafts, ...insightDrafts, ...portalsDrafts, ...assistantDrafts, ...followupsDrafts, ...cvUploadDrafts, ...designDrafts,
});
// Every Career page a result or a cancel may send the founder back to. No query strings.
export const BACK = /^(?:\/settings(?:\/backups)?|\/getting-ready|\/career(?:\/(?:applications(?:\/\d{1,6}(?:\/(?:apply|cv-studio|cover-draft))?)?|inbox|follow-ups|history|scan|runs(?:\/[0-9a-z-]{1,40})?|settings|cv|design(?:\/[a-z0-9-]{1,60})?|analytics|portals|documents|assistant(?:\/[\w-]{1,64})?|apply-helper|one-click\/\d{8}-\d{6}-[0-9a-f]{8}|paste\/\d{8}-\d{6}-[0-9a-f]{8}))?)$/;
const MAX_OUTPUT = 4000;
const MAX_UNLOGGED = 20;

export function createActionStack(opts) {
  const { dataDir, rootDir } = opts;
  const state = opts.state || createState(join(dataDir, 'ui-state'));
  const plans = opts.plans || createPlanStore({ now: opts.now });
  const defs = opts.definitions || DEFINITIONS;
  const run = opts.run || runWriteSequence;
  const jobSearchDir = jobSearchDirOf(rootDir);

  const actions = {};
  for (const name of Object.keys(defs)) {
    actions[name] = async (ctx) => {
      const def = defs[name];
      const v = def.validate(ctx.fields, ctx);
      if (v.error) throw new HttpError(400, v.error);
      const need = def.scores?.(v.args) ? scoreNeeds(dataDir) : '';
      if (need) return { redirect: NEED_PAGE[need] }; // no CV or profile yet: asked for before anything is started or paid for
      if (def.direct) return def.runDirect(v.args, ctx); // no confirmation page: actions that change no data, or small steps inside a list the founder already confirmed (decisions 2026-12-19)
      const back = one(ctx.fields, 'back');
      const made = await def.plan(v.args, ctx); // a plan may read the design status first
      if (made.redirect) return { redirect: made.redirect }; // nothing to confirm yet: the page shows what is in the way
      // What the confirm would start. A task the chosen AI cannot do is said now, not after the person confirms.
      for (const a of made.asks ?? made.startRuns ?? (made.run ? [made.run] : [])) {
        const on = ctx.runs?.check?.(a.kind, a.params, a.from) ?? {};
        if (on.error) throw new HttpError(400, on.error);
        if (on.ai?.id === 'claude' && ctx.runs.claudeMissing?.()) throw new HttpError(409, CLAUDE_GONE);
      }
      const plan = { ...made, action: name, args: v.args, back: BACK.test(back) ? back : (BACK.test(made.back ?? '') ? made.back : '/career/applications') };
      return { redirect: `/career/confirm/${plans.put(plan)}` };
    };
  }

  // Results that could not be written to the log are kept in memory for the result page.
  const unlogged = new Map();
  function record(entry) {
    try {
      return { redirect: `/career/actions/${state.appendLog(entry).id}` };
    } catch {
      const id = randomUUID();
      const note = entry.ok ? ' The change was made, but it could not be written to the change log.' : ' It also could not be written to the change log.';
      while (unlogged.size >= MAX_UNLOGGED) unlogged.delete(unlogged.keys().next().value);
      unlogged.set(id, { id, time: new Date().toISOString(), ...entry, summary: `${entry.summary}${note}`, unlogged: true });
      return { redirect: `/career/actions/${id}` };
    }
  }
  const view = { ...state, memoryEntry: (id) => unlogged.get(id) ?? null };

  async function confirmPlan(ctx) {
    if (ctx.fields.get('cancel')) {
      const gone = plans.take(ctx.planId);
      return { redirect: gone ? gone.back : '/career/applications' };
    }
    // A busy write lock is told before the plan is used up, so the founder can confirm again.
    const waiting = plans.peek(ctx.planId);
    if (waiting && !waiting.nothing && !waiting.run && !waiting.startRuns && Array.isArray(waiting.steps) && waiting.steps.length > 0
      && (typeof defs[waiting.action]?.confirmed !== 'function' || waiting.generic) && isWriteBusy()) throw new HttpError(409, BUSY_MESSAGE);
    const plan = plans.take(ctx.planId);
    if (!plan) throw new HttpError(404, 'This confirmation is not known or has expired. Please start again.');
    if (plan.nothing) return { redirect: plan.back };
    const base = { action: plan.action, back: plan.back, args: plan.logArgs ?? plan.args, sentence: plan.sentence, tech: techLines(plan.steps, { hideNotes: true }) };
    const stale = await defs[plan.action]?.recheck?.(plan, { dataDir, state: view }, ctx) || staleMessage(plan.snapshot, dataDir, ctx.today);
    if (stale) return record({ ...base, ok: false, refused: true, exit: null, durationMs: 0, summary: stale });
    // An action that starts a run instead of changing a file answers here (run-start).
    // plan.generic: an action with its own confirmed() made a plain write plan this time (a pasted employer reply sets a status).
    if (typeof defs[plan.action]?.confirmed === 'function' && !plan.generic) return defs[plan.action].confirmed(plan, ctx);
    // A plan that carries run: { kind, params, application? } starts that run; one that carries startRuns starts each (shortlist).
    if (plan.run && ctx.runs) {
      const r = ctx.runs.start(plan.run.kind, { ...plan.run.params, ...(plan.run.application ? { application: plan.run.application } : {}) });
      if (!r.ok) throw new HttpError(409, r.error || 'Runs are not available.');
      return { redirect: plan.after ?? `/career/runs/${r.run.id}` };
    }
    if (Array.isArray(plan.startRuns) && ctx.runs) {
      const { started, failed } = startShortlistRuns(ctx.runs, plan);
      const total = started + failed;
      const summary = `Started ${started} of ${total} ${total === 1 ? 'run' : 'runs'}.${failed ? ` ${failed} could not be started (for example a run kind that is not available).` : ''} The started runs are on the Runs page.`;
      return record({ ...base, ok: failed === 0, exit: null, durationMs: 0, summary });
    }
    const seq = await run(plan.steps, { jobSearchDir, dataDir });
    defs[plan.action]?.settled?.(plan, seq, ctx); // for example: run-apply gives the proposal back when nothing was written
    if (typeof opts.onConfirmed === 'function') opts.onConfirmed(plan.action); // for example: clear the read cache
    const last = seq.failed || seq.results[seq.results.length - 1] || {};
    const notes = collectNotes(plan.steps, seq.results);
    const hasNote = plan.steps.some((s) => typeof s?.params?.note === 'string' && s.params.note !== '');
    const output = seq.results.map((r) => `${cleanAnswer(r.stdout, notes, hasNote)}${cleanAnswer(r.stderr, notes, hasNote)}`.trim()).filter(Boolean).join('\n');
    const did = seq.ok && seq.changed.length > 0;
    const answer = record({
      ...base,
      ok: seq.ok,
      exit: last.code ?? null,
      durationMs: seq.results.reduce((s, r) => s + (r.durationMs || 0), 0),
      summary: summarize(plan, seq, (t) => redact(t, notes)),
      output: output.slice(0, MAX_OUTPUT),
      ...(stopInfo(plan, seq) ?? {}),
      ...(did && plan.change ? { change: plan.change } : {}),
      ...(did && plan.undid ? { undid: plan.undid } : {}),
      undo: did ? plan.undo ?? null : null,
    });
    // New look: a good change made from Next up goes straight back there, which says what was done. The id is the log's own.
    const id = answer.redirect.slice('/career/actions/'.length);
    return ctx.look === 'route' && did && plan.back === '/career' && !unlogged.has(id) ? { redirect: `/career?did=${id}` } : answer;
  }

  return { actions, confirmPlan, plans, state: view, definitions: defs, drafts: opts.drafts || DRAFTS };
}
