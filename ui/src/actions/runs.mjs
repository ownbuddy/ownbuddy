// Actions for runs. run-cancel and claude-set change no career data, so they skip the confirmation page.
// run-start and run-apply go through the do and confirm pages. A confirmed run-start starts the run
// (confirmed hook in registry.mjs); a confirmed run-apply runs the proposal's listed write kinds, once.
import { scoredRow, scoredText, scoredLink, sameJob, sameJobText } from '../data/scored.mjs';
import { one, HttpError } from '../http.mjs';
import { stop } from '../text.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { CHAT_ID } from '../data/assistant-chats.mjs';
import { parseReportMeta } from '../run/envelopes.mjs';
import { RUN_KINDS } from '../run/run-kinds/index.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { estimateRunCost, formatRunCostEstimate } from '../run/cost.mjs';
import { CAPS, claudeCliArgs, scopeName, toolScopeFor, verifyClaudeArgs } from '../run/claude-args.mjs';
import { MAX_LANES, MIN_LANES, candidatePaths, usableBinary, writeSettings } from '../run/claude.mjs';
import { join } from 'node:path';
import { here } from '../phone/words.mjs';

const FIELD_NAME = /^[a-z][A-Za-z0-9]{0,30}$/;
const SKIP = new Set(['kind', 'csrf', 'back']);
const MAX_VALUE = 20000;
const SCOPE_WORDS = {
  localReadOnly: 'Claude can read your local files. It has no web access and cannot change any file.',
  noTools: 'Claude gets no tool at all: it cannot open or change any file and has no web access.',
  networkReadOnly: 'Claude can search and read the web. It gets none of your files and cannot change any file.',
};

function paramsFrom(fields) {
  const params = {};
  for (const name of new Set(fields.keys())) {
    if (SKIP.has(name) || !FIELD_NAME.test(name)) continue;
    const vals = fields.getAll(name).map((v) => v.slice(0, MAX_VALUE));
    params[name] = vals.length > 1 ? vals : vals[0];
  }
  return params;
}

// The next message of a chat goes to the AI that answered the chat before: { after } of its newest run, or nothing.
function chatLast(ctx, args) {
  const talk = args.kind === 'assistant' ? String(args.params?.chatId ?? '') : '';
  const last = talk ? ctx.runs?.list?.().find((x) => x.kind === 'assistant' && x.params?.chatId === talk) : null;
  return last ? { after: last.id } : undefined;
}

export function makeActions(kinds = RUN_KINDS) {
  return {
  'run-start': {
    scores: (args) => args.kind === 'evaluate',
    validate(fields) {
      const kind = one(fields, 'kind');
      if (!Object.hasOwn(kinds, kind) || kinds[kind].confirmOnly) return { error: 'That kind of run is not known.' };
      return { args: { kind, params: paramsFrom(fields) } };
    },
    plan(args, ctx) {
      const def = kinds[args.kind];
      let b;
      try { b = def.build(args.params, { dataDir: ctx.dataDir, jobSearchDir: jobSearchDirOf(ctx.rootDir), stateDir: join(ctx.dataDir, 'ui-state'), runId: null }); } catch { b = { error: 'This run could not be prepared.' }; }
      if (!b || b.error) throw new HttpError(400, b?.error || 'This run could not be prepared.');
      const label = String(b.label || args.kind).slice(0, 200);
      const rows = [];
      const tech = []; // shown under Technical details
      let warning = null;
      if (b.program === 'claude') {
        const scope = scopeName(b.scope);
        const est = estimateRunCost(ctx.runs?.list() ?? [], args.kind);
        const web = scope === 'networkReadOnly';
        // A kind that reads less than the data folder says so itself: sends, access, warning.
        const own = (v, other) => (typeof v === 'string' && v ? v.slice(0, 400) : other);
        rows.push(own(b.sends, web ? 'Sent to Anthropic: only the words of this request. No personal file is read.' : 'Claude will read: your CV, profile and the files this run needs, from your data folder. Everything it reads is sent to Anthropic to answer.'));
        rows.push(own(b.access, SCOPE_WORDS[scope]));
        rows.push('It calls Anthropic over the internet and uses your own Claude plan.');
        rows.push(`Estimated cost: ${formatRunCostEstimate(est)}.`);
        const tool = toolScopeFor(scope);
        let cmd = '(not available)';
        try {
          const argv = verifyClaudeArgs(claudeCliArgs({ scope, prompt: '<prompt>', addDir: web || b.files === false ? null : join(ctx.dataDir, 'career'), jobSearchDir: b.files === false ? null : jobSearchDirOf(ctx.rootDir), runDir: join(ctx.dataDir, 'ui-state', 'runs', '<run-id>') }), CAPS[scope]);
          cmd = `claude ${argv.map((a) => (a === '' || /\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
        } catch { /* shown as not available */ }
        tech.push(`Allowed tools: ${tool.allowed || 'none'}. Denied: ${tool.disallowed}.`, `Exact command: ${cmd}`);
        warning = own(b.warning, web ? 'This sends your request words to Claude over the internet. Claude can use the web, so it gets none of your files.' : 'This sends text from your files to Claude over the internet. This run has no web access.');
      } else {
        rows.push(here('This runs a long job on this computer. It does not use Claude.'));
        rows.push(b.contacts ? `Public sites contacted: ${[].concat(b.contacts).join(', ')}.` : 'It may contact public job sites.');
        if (typeof b.writes === 'string' && b.writes) rows.push(b.writes.slice(0, 500)); // what the script itself changes
        if (typeof b.after === 'string' && b.after) rows.push(b.after.slice(0, 500)); // a second step that starts by itself
      }
      const done = args.kind === 'evaluate' ? scoredRow(ctx.dataDir, args.params?.url) : null;
      const last = chatLast(ctx, args);
      return {
        ...(done ? { links: [scoredLink(done)] } : {}),
        sentence: `${done ? `${scoredText(done)} ` : ''}Start a run: ${stop(label)}`,
        rows,
        warning,
        tech,
        steps: [],
        asks: [{ kind: args.kind, params: args.params, from: last }],
        back: '/career/runs',
      };
    },
    async confirmed(plan, ctx) {
      const r = ctx.runs?.start(plan.args.kind, plan.args.params, chatLast(ctx, plan.args));
      if (!r || !r.ok) throw new HttpError(409, r?.error || 'Runs are not available.');
      // A chat message goes back to its chat, where the answer appears.
      const chat = plan.args.kind === 'assistant' ? String(r.run.params?.chatId ?? plan.args.params?.chatId ?? '') : '';
      return { redirect: CHAT_ID.test(chat) ? `/career/assistant/${chat}` : `/career/runs/${r.run.id}` };
    },
  },
  'run-apply': {
    validate(fields, ctx) {
      const runId = one(fields, 'runId');
      if (!RUN_ID_RE.test(runId)) return { error: 'That run is not known.' };
      const run = ctx.runs?.get(runId);
      if (!run) return { error: 'That run is not known.' };
      if (run.status !== 'done' || !run.hasProposal) return { error: 'This run has no proposal to apply.' };
      if (run.appliedLogId) return { error: 'This proposal was already applied.' };
      if (!ctx.runs.proposal(runId)) return { error: 'The proposal file is not valid.' };
      return { args: { runId } };
    },
    plan(args, ctx) {
      const p = ctx.runs.proposal(args.runId);
      const info = p.steps.some((s) => s.kind === 'saveEvaluation') ? parseReportMeta(ctx.runs.readFile?.(args.runId, 'report.md') ?? '') : null;
      const have = info?.ok ? sameJob(ctx.dataDir, info.company, info.role) : null;
      return {
        ...(have ? { links: [scoredLink(have)] } : {}),
        sentence: p.sentence,
        rows: [p.title, ...(p.steps.length > 1 ? p.steps.map((s, i) => `Step ${i + 1} of ${p.steps.length}: ${s.kind}`) : []), 'The result files stay in the run folder; the run page shows them.'],
        warning: `${have ? `${sameJobText(have)} ` : ''}This changes your files. It can only be done once for this run.`,
        steps: p.steps,
        // One step can show its own before and after; several steps show the list only.
        dry: p.steps.length === 1 ? { kind: p.steps[0].kind, params: { ...p.steps[0].params, dryRun: true } } : null,
        back: `/career/runs/${args.runId}`,
      };
    },
    // Takes the proposal just before the steps run, so a second confirm is refused.
    recheck(plan, _env, ctx) {
      return ctx?.runs ? ctx.runs.claimApply(plan.args.runId) : 'Runs are not available.';
    },
    // After the steps ran: gives the proposal back when nothing was written, keeps it taken otherwise.
    settled(plan, seq, ctx) { ctx?.runs?.finishApply(plan.args.runId, seq); },
  },
  'run-cancel': {
    direct: true,
    validate(fields) {
      const runId = one(fields, 'runId');
      return RUN_ID_RE.test(runId) ? { args: { runId } } : { error: 'That run is not known.' };
    },
    async runDirect(args, ctx) {
      const r = ctx.runs?.cancel(args.runId);
      if (!r || !r.ok) throw new HttpError(409, r?.error || 'Runs are not available.');
      return { redirect: `/career/runs/${args.runId}` };
    },
  },
  // The founder's Claude choice: one of the fixed places, and how many Claude runs go at once. Bookkeeping only.
  'claude-set': {
    direct: true,
    validate(fields) {
      const path = one(fields, 'claudePath');
      const lanes = Math.floor(Number(one(fields, 'lanes')));
      if (path !== '' && !candidatePaths().includes(path)) return { error: 'That place is not one of the fixed places.' };
      if (!Number.isFinite(lanes) || lanes < MIN_LANES || lanes > MAX_LANES) return { error: `Choose between ${MIN_LANES} and ${MAX_LANES} runs at a time.` };
      return { args: { path, lanes } };
    },
    async runDirect(args, ctx) {
      if (args.path && !usableBinary(args.path)) throw new HttpError(400, 'That program is not usable.');
      writeSettings(join(ctx.dataDir, 'ui-state'), { claudePath: args.path || null, claudeLanes: args.lanes });
      return { redirect: '/career/settings' };
    },
  },
  };
}
export const actions = makeActions();
export const drafts = {};
