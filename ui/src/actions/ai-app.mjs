// Actions for the per-application AI runs: quick evaluate, tailor the CV, draft a cover letter, research.
// An action is { validate(fields, ctx), plan(args, ctx) }. Each plan carries `run: { kind, params, reads, scope }`: the confirm step
// starts that run (Claude only reads; its result comes back as a proposal that needs its own confirmation).
// drafts: POST /career/draft/<name> handlers (none here).
import { scoredRow, scoredText, scoredLink } from '../data/scored.mjs';
import { one, HttpError } from '../http.mjs';
import { offerParams } from '../run/run-kinds/offer-help.mjs';
import { cleanText } from '../run/kinds.mjs';
import { postingUrl } from '../run/kinds/common.mjs';
import { cleanPosting } from '../run/run-kinds/evaluate.mjs';
import { readTracker } from '../data/tracker.mjs';
import { COVER_TONES, parseCoverBrief } from '../run/prompts.mjs';
import { here } from '../phone/words.mjs';

const NUM = /^\d{1,6}$/;
const WARNING = 'Claude Code will run on this computer. It calls Anthropic over the internet and uses your Claude plan, which has a cost. It can read your local files, and what it reads is sent to Anthropic. It has no web access in this run and cannot change any file. Its result is shown to you first, and nothing is saved until you confirm that too.';
const WEB_WARNING = 'Claude Code will run on this computer. It calls Anthropic over the internet and uses your Claude plan, which has a cost. It can search and read the web, so it gets none of your files: only the words named here are sent to Anthropic. It cannot change any file. Its result is shown to you first.';
const READS = 'Reads: your CV, your profile and the report named here. Everything it reads is sent to Anthropic.';

const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum, sole: true });

function pickRow(fields, dataDir) {
  const raw = one(fields, 'n').trim();
  if (!NUM.test(raw)) return { error: 'The application number is not a number.' };
  const tracker = readTracker(dataDir);
  if (!tracker) return { error: 'There is no tracker file.' };
  const mine = tracker.filter((r) => r.num === Number(raw));
  if (mine.length !== 1) return { error: mine.length ? `More than one row uses the number ${Number(raw)}.` : `There is no application ${Number(raw)}.` };
  if (mine[0].reportNum === null || mine[0].reportNum === undefined || !NUM.test(String(mine[0].reportNum))) return { error: 'This application has no report yet. Evaluate the posting first.' };
  return { row: mine[0] };
}

const base = (n, row, fields) => ({ row: snap(row), report: String(Number(row.reportNum)), ...fields, n });

const MIN_POSTING = 50; // characters. Less than this is not a job advert, and a run costs the person's plan
export const actions = {
  'ai-evaluate': {
    scores: () => true,
    validate(fields) {
      const typed = one(fields, 'url').trim();
      const url = postingUrl(typed);
      const posting = cleanPosting(one(fields, 'posting'));
      if (typed && !url) return { error: 'That is not a web link. Paste a link that starts with https, or leave the link box empty and paste the text of the posting.' };
      if (!url && posting && posting.length < MIN_POSTING) return { error: 'That is too short to score. Paste the whole job advert: what the job is, what they ask for and where it is.' };
      if (!url && !posting) return { error: 'Paste the link of the job posting, or the text of the posting.' };
      return { args: { ...(url ? { url } : {}), ...(posting ? { posting } : {}) } };
    },
    plan({ url, posting }, ctx) {
      const done = scoredRow(ctx.dataDir, url);
      return {
        ...(done ? { links: [scoredLink(done)] } : {}),
        sentence: done ? `${scoredText(done)} Score it again?` : 'Ask Claude to evaluate this job posting.',
        rows: [url ? `Posting: ${url}` : 'Posting: No link saved. Only the text you pasted is used.', posting ? `Step 1 is skipped: you pasted the text (${posting.length} characters).` : here('Step 1, on this computer and without Claude: the text of the posting is fetched from that address. If it cannot be fetched, you are asked to paste the text.'),
          'Step 2: Claude reads that text together with your CV, profile and notes and scores it. It has no web access. All of that is sent to Anthropic.'],
        warning: here(WARNING),
        steps: [],
        run: { kind: 'evaluate', params: { ...(url ? { url } : {}), ...(posting ? { posting } : {}) }, scope: 'localReadOnly' },
        snapshot: null,
        undo: null,
      };
    },
  },
  'ai-pdf': {
    validate(fields, ctx) {
      const p = pickRow(fields, ctx.dataDir);
      return p.error ? p : { args: base(p.row.num, p.row, {}) };
    },
    plan({ row, report }) {
      return {
        sentence: `Ask Claude to tailor the CV for application ${row.num}, ${row.company}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}, report ${report}`, READS],
        warning: here(WARNING),
        steps: [],
        run: { kind: 'pdf', params: { report }, scope: 'localReadOnly', application: row.num },
        snapshot: { rows: [row] },
        undo: null,
      };
    },
  },
  'ai-cover': {
    validate(fields, ctx) {
      const p = pickRow(fields, ctx.dataDir);
      if (p.error) return p;
      const brief = parseCoverBrief({ why: one(fields, 'why'), problem: one(fields, 'problem'), approach: one(fields, 'approach'), tone: one(fields, 'tone') });
      return brief.ok ? { args: base(p.row.num, p.row, { brief: brief.brief }) } : { error: brief.error };
    },
    plan({ row, report, brief }) {
      return {
        sentence: `Ask Claude to draft a cover letter for application ${row.num}, ${row.company}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}, report ${report}`, `Tone: ${COVER_TONES[brief.tone]}`, READS],
        warning: here(WARNING),
        steps: [],
        run: { kind: 'cover', params: { report, ...brief }, scope: 'localReadOnly', application: row.num },
        logArgs: { n: row.num, tone: brief.tone },
        snapshot: { rows: [row] },
        undo: null,
      };
    },
  },
  'ai-offer': {
    validate(fields, ctx) {
      const p = pickRow(fields, ctx.dataDir);
      if (p.row && p.row.status !== 'Offer') return { error: 'Offer help opens when this application has the status Offer.' };
      if (p.error) return p;
      const { offer, note } = offerParams(p.row.num, { offer: one(fields, 'offer'), note: one(fields, 'note') });
      return offer ? { args: { row: snap(p.row), offer, note } } : { error: 'Paste the offer first. Go back and paste the offer letter or email.' };
    },
    plan({ row, offer }) {
      return {
        sentence: `Ask Claude to explain your offer from ${row.company}.`,
        rows: [`The offer you pasted (${offer.length} characters) is sent to Claude (Anthropic) to be read.`, 'Claude also reads your profile and this job\'s report, and that is sent too.', 'Nothing goes to the employer.'],
        warning: here(WARNING),
        steps: [],
        asks: [{ kind: 'offer-help', params: { n: String(row.num) } }],
        logArgs: { n: row.num },
        snapshot: { rows: [row] },
        undo: null,
      };
    },
    // Starts the run and opens the page of the offer notes, not the plain run page.
    async confirmed(plan, ctx) {
      const { row, offer, note } = plan.args;
      const running = ctx.runs?.list?.().find((r) => r.kind === 'offer-help' && ['queued', 'running'].includes(r.status) && String(r.params?.n) === String(row.num));
      const r = running ? { ok: true, run: running } : ctx.runs?.start('offer-help', offerParams(row.num, { offer, note }));
      if (!r?.ok) throw new HttpError(409, r?.error || 'Runs are not available.');
      return { redirect: `/career/applications/${row.num}/offer/${r.run.id}` };
    },
  },
  'ai-research': {
    validate(fields) {
      const target = cleanText(one(fields, 'target'), 500);
      return target ? { args: { target } } : { error: 'Say what Claude should look into, for example a link.' };
    },
    plan({ target }) {
      return {
        sentence: 'Ask Claude to look into your own work and say how it helps your search.',
        rows: [`Target: ${target}`, 'Sent to Anthropic: only the link or words above. No personal file is read.'],
        warning: here(WEB_WARNING),
        steps: [],
        run: { kind: 'research', params: { target }, scope: 'networkReadOnly' },
        snapshot: null,
        undo: null,
      };
    },
  },
};
export const drafts = {};
