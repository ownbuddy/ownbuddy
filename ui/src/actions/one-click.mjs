// Actions of the one click apply. one-click-start shows ONE confirm page (sites, what Claude reads, cost, files);
// after it the orchestrator (ctx.oneClick) chains the runs by itself. The other actions are direct: they act only
// inside a job the founder already confirmed, and they send, submit and delete nothing. Redirects go to fixed local paths.
import { join } from 'node:path';
import { one, HttpError } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { cleanText, postingUrl } from '../run/kinds/common.mjs';
import { cleanPosting } from '../run/run-kinds/evaluate.mjs';
import { createOneClickStore } from '../data/one-click-store.mjs';
import { trackedRow } from '../data/tracked-row.mjs';
import { ORDER } from '../run/one-click-events.mjs';
import { estimateRunCost, formatRunCostEstimate } from '../run/cost.mjs';

export const STEPS = Object.freeze([...ORDER]); // the step keys come from the engine, never a second copy
const CLAUDE_KINDS = ['evaluate', 'pdf', 'cover', 'apply-prefill']; // the four Claude runs of one job
const WARNING = 'Claude Code will run four times on this computer (score, CV, cover letter, form answers). It calls Anthropic over the internet and uses your Claude plan, which has a cost, and every retry of a step costs extra. What Claude reads is sent to Anthropic. It has no web access and cannot change any file. Before anything is typed, a check page shows you the site, the cover letter, your CV and every answer. Only after you click "Fill the form" are your details, answers, CV and letter typed and uploaded into the application site, and that site may keep them even if you never submit. The form is never submitted by ownbuddy: you click Submit yourself.';

const pageOf = (id) => `/career/one-click/${id}`;
const unavailable = (ctx) => {
  if (!ctx.oneClick) throw new HttpError(503, 'The one click apply is not available.');
  return ctx.oneClick;
};
const idOf = (fields) => {
  const id = one(fields, 'id');
  return RUN_ID_RE.test(id) ? { id } : { error: 'That job is not known.' };
};
const idOnly = (fields) => { const g = idOf(fields); return g.error ? g : { args: { id: g.id } }; };
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

function activeJob(ctx) {
  try { return createOneClickStore({ stateDir: join(ctx.dataDir, 'ui-state') }).active(); } catch { return null; }
}
const busyText = (job) => `Another job is already running: ${pageOf(job.id)}. Open it, or stop it first.`;

// Earlier one click jobs, for the "same posting, same row" check.
function earlierJobs(ctx) {
  try { return createOneClickStore({ stateDir: join(ctx.dataDir, 'ui-state') }).list(); } catch { return []; }
}

const direct = (validate, act) => ({
  direct: true,
  validate,
  async runDirect(args, ctx) {
    const oc = unavailable(ctx);
    const r = await act(oc, args, ctx);
    if (r && r.ok === false && !r.changed) throw new HttpError(409, cleanText(String(r.error || 'That could not be done now.'), 300));
    return { redirect: pageOf(args.id) };
  },
});

export const actions = {
  'one-click-start': {
    scores: () => true,
    validate(fields, ctx) {
      const url = postingUrl(one(fields, 'url').trim());
      if (!url || !/^https:\/\//i.test(url)) return { error: 'Paste the link of the job posting, starting with https.' };
      const company = cleanText(one(fields, 'company'), 200);
      const title = cleanText(one(fields, 'title'), 200);
      const busy = activeJob(ctx);
      if (busy) return { error: busyText(busy) };
      const row = trackedRow(ctx.dataDir, url, { jobs: earlierJobs(ctx) });
      if (row && row.status === 'Applied') return { error: `Application ${row.num} for this posting is already marked Applied.` };
      return { args: { url, company, title, ...(row && row.reportNum !== null && row.reportNum !== undefined ? { n: row.num } : {}) } };
    },
    plan({ url, company, title, n }, ctx) {
      const est = CLAUDE_KINDS.reduce((a, k) => {
        const e = estimateRunCost(ctx.runs?.list?.() ?? [], k);
        return { tokens: (a.tokens || 0) + (e.tokens || 0), usd: (a.usd || 0) + (e.usd || 0), known: a.known || !!e.tokens };
      }, {});
      const cost = est.known ? formatRunCostEstimate({ tokens: est.tokens, usd: Number(est.usd.toFixed(2)) }) : 'uses your Claude plan (no earlier runs to estimate from)';
      const rows = [
        `Posting: ${url}${company || title ? ` (${[company, title].filter(Boolean).join(', ')})` : ''}`,
        n ? `This posting is already application ${n}. It continues from the CV step with #${n}, and no second row is made.` : 'It reads and scores the posting, and goes on only at a score of 4.0 or more. Below that it asks you.',
        `Sites contacted: ${hostOf(url)}, the employer's own careers page and job board interfaces, and the site of the application form. Anthropic for the Claude runs.`,
        'Claude reads: your CV, your profile, your custom notes, the posting text and the report. It may open files only in the job search code folder, your career data folder and its own run folder. It cannot read your letters, expenses, people or reminders. Everything it reads is sent to Anthropic.',
        `Estimated cost of the four Claude runs: ${cost}. Every retry of a step runs Claude again and costs extra.`,
        'Files written: a new report in career/reports, a row in career/applications.md, a tailored CV PDF and a cover letter PDF in career/output (the letter only when the employer is named), the drafted answers in ui-state, and an entry in the change log. Each file keeps a .bak copy.',
        'Before the form is filled you see a check page: the site name, the full cover letter, your CV and every answer. Nothing is typed until you click "Fill the form".',
        'After that click, your details, answers, CV and cover letter are typed and uploaded into the form of the application site. That site may keep them even if you never submit.',
        'If the form needs a sign in, a window opens and you sign in yourself. Ownbuddy never types or keeps a password.',
        'It never clicks Submit and never types a password.',
      ];
      return { sentence: 'Apply for me: read, score, tailor, write and fill, with one confirmation.', rows, warning: WARNING, steps: [], asks: [{ kind: 'evaluate', params: {} }], back: '/career', snapshot: null, undo: null };
    },
    async confirmed(plan, ctx) {
      const oc = unavailable(ctx);
      const busy = activeJob(ctx);
      if (busy) throw new HttpError(409, busyText(busy));
      const r = await oc.start(plan.args);
      const id = r?.id ?? r?.job?.id;
      if (!r || r.ok === false || !RUN_ID_RE.test(String(id))) throw new HttpError(409, cleanText(String(r?.error || 'The job could not be started.'), 300));
      return { redirect: pageOf(id) };
    },
  },
  'one-click-retry': direct((fields) => {
    const g = idOf(fields);
    if (g.error) return g;
    const step = one(fields, 'step');
    if (!STEPS.includes(step)) return { error: 'That step is not known.' };
    const extra = {};
    const posting = cleanPosting(one(fields, 'posting'));
    if (posting) extra.posting = posting;
    for (const k of ['company', 'title']) { const v = cleanText(one(fields, k), 200); if (v) extra[k] = v; }
    const rawUrl = one(fields, 'url').trim();
    if (rawUrl) {
      const url = postingUrl(rawUrl);
      if (!url || !/^https:\/\//i.test(url)) return { error: 'The link must start with https.' };
      extra.url = url;
    }
    return { args: { id: g.id, step, extra } };
  }, (oc, { id, step, extra }) => oc.retry(id, step, extra)), // third argument: only the given keys of posting, company, title, url
  'one-click-anyway': direct(idOnly, (oc, { id }) => oc.anyway(id)),
  'one-click-skip': direct(idOnly, (oc, { id }) => oc.skip(id)),
  'one-click-same': direct((fields) => {
    const g = idOf(fields);
    if (g.error) return g;
    const answer = one(fields, 'yes');
    if (answer !== '1' && answer !== '0') return { error: 'Choose yes or no.' };
    return { args: { id: g.id, yes: answer === '1' } };
  }, (oc, { id, yes }) => oc.same(id, yes)),
  'one-click-stop': direct(idOnly, (oc, { id }) => oc.stop(id)),
  // "Open the form so I can sign in": the orchestrator opens the window and waits; passwords are typed by the founder only.
  'one-click-login': direct(idOnly, (oc, { id }) => {
    if (typeof oc.login !== 'function') return { ok: false, error: 'Signing in is not available yet.' };
    return oc.login(id);
  }),
};
// The check page buttons. approve: "Fill the form" (the first typing into the site). refill: open the form and fill it again after its window was closed.
const needs = (name) => (oc, args) => (typeof oc[name] === 'function' ? oc[name](args.id) : { ok: false, error: 'This is not available yet.' });
// The hash is the one the page showed: if the answers changed since, the engine fills nothing and the page shows the check again with a note.
actions['one-click-approve'] = direct((fields) => {
  const g = idOf(fields);
  const hash = one(fields, 'hash');
  return g.error ? g : { args: { id: g.id, hash: /^[0-9a-f]{1,16}$/.test(hash) ? hash : '' } };
}, (oc, { id, hash }) => (typeof oc.approve === 'function' ? oc.approve(id, hash) : { ok: false, error: 'This is not available yet.' }));
actions['one-click-refill'] = direct(idOnly, needs('refill'));
export const drafts = {};
