// cover-pdf: makes a PDF of the letter as the person changed it. The text goes to the same script "Apply for me"
// uses (write kind saveCoverPdf), after the confirm page. The name and contact details come from the profile.
// The text is checked first. When the CV does not show something, the letter page lists it; "These are true"
// (cover-pdf-confirmed) goes through one confirm page that repeats the list. No run and no unattended path uses it.
import { one, HttpError } from '../http.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { readTracker } from '../data/tracker.mjs';
import { careerFile } from '../files.mjs';
import { contactFields } from '../data/apply-fields.mjs';
import { readConfirmed } from '../data/apply-confirmed.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { CHECK, EDITED, checkOfRun, letterOfRun, postingText } from '../data/cover-letter.mjs';
import { runDryRun } from '../run/exec.mjs';
import { stage } from './stage.mjs';

const NUM = /^\d{1,6}$/;
const MAX_LETTER = 7000;

function candidateOf(ctx) {
  let profile = null;
  try { profile = careerFile(ctx.dataDir, 'config/profile.yml'); } catch { profile = null; }
  const confirmed = readConfirmed({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir });
  const have = Object.fromEntries(contactFields(profile ?? '', confirmed).map((f) => [f.key, f.value]));
  const out = { name: have.full_name };
  for (const k of ['email', 'phone', 'location', 'linkedin', 'github']) if (have[k]) out[k] = have[k];
  return out;
}

function validate(fields, ctx) {
  const raw = one(fields, 'n').trim();
  const mine = NUM.test(raw) ? (readTracker(ctx.dataDir) ?? []).filter((r) => r.num === Number(raw)) : [];
  const row = mine.length === 1 ? mine[0] : null;
  if (!row || !Number.isInteger(row.reportNum)) return { error: 'That application is not known.' };
  const runId = one(fields, 'runId');
  const run = RUN_ID_RE.test(runId) ? ctx.runs?.get(runId) : null;
  if (!run || run.kind !== 'cover' || run.status !== 'done' || String(run.params?.report) !== String(row.reportNum) || !letterOfRun(ctx, run)) return { error: 'That letter is not known. Open the letter again.' };
  const letter = one(fields, 'letter').replace(/\r\n?/g, '\n').trim();
  if (!letter) return { error: 'The letter is empty.' };
  if (letter.length > MAX_LETTER) return { error: `The letter is too long for one page. Keep it to ${MAX_LETTER} characters or fewer.` };
  return { args: { row: { num: row.num, company: row.company, role: row.role, status: row.status, reportNum: row.reportNum, sole: true }, runId, letter } };
}

// Stages the text for the script and asks it what the CV does not show. A failed check gives no list:
// the script checks again when the PDF is made, so nothing gets through unchecked.
async function prepare({ row, runId, letter }, ctx) {
  if (!ctx.state || typeof ctx.state.writeInput !== 'function') throw new HttpError(503, 'The state folder is not available.');
  // Kept first, so Cancel or a refusal does not lose what the person typed.
  ctx.state.writeIn(runId, EDITED, letter);
  const candidate = candidateOf(ctx);
  if (!candidate.name) throw new HttpError(400, 'Your profile has no name yet. Add your name under Settings, then try again.');
  const run = ctx.runs.get(runId);
  const { country } = letterOfRun(ctx, run);
  const answers = ['why', 'problem', 'approach'].map((k) => run.params?.[k]).filter((v) => typeof v === 'string');
  const payload = {
    candidate,
    letter: { role_title: row.role, company: row.company, date: ctx.today, body: letter },
    // What the person told Claude, so the fact check knows these are their own words.
    user_inputs: answers,
    number_sources: { posting: postingText(ctx, row.reportNum), answers: answers.join('\n') },
    ...(country ? { country } : {}),
  };
  const params = { report: String(row.reportNum), file: stage(ctx, 'cover-payload.json', payload) };
  const r = await runDryRun({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, kind: 'saveCoverPdf', params: { ...params, dryRun: true, check: true } });
  let unsupported = [];
  try { if (r.ok) unsupported = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).unsupported ?? []; } catch { /* no list */ }
  return { payload, params, unsupported };
}

const listPage = (row) => `/career/applications/${row.num}/cover-draft`;

// The letter page shows the list; it is kept with the text it belongs to.
function showList({ row, runId, letter }, ctx, unsupported) {
  ctx.state.writeIn(runId, CHECK, JSON.stringify({ letter, unsupported }));
  return { redirect: `${listPage(row)}#not-in-cv` };
}

const confirmPlan = ({ row }, kind, params, extra) => ({
  warning: 'This makes a new PDF file.',
  steps: [{ kind, params }],
  dry: { kind, params: { ...params, dryRun: true } },
  snapshot: { rows: [row] },
  logArgs: { n: row.num },
  back: listPage(row),
  undo: null,
  ...extra,
});

const ROWS = ['The PDF holds the letter exactly as it is in the box, under your name and contact details.', 'You find it on the job page and in Documents.'];

export const actions = {
  'cover-pdf': {
    validate,
    async plan(args, ctx) {
      const { params, unsupported } = await prepare(args, ctx);
      if (unsupported.length) return showList(args, ctx, unsupported);
      return confirmPlan(args, 'saveCoverPdf', params, { sentence: `Make a PDF of your cover letter for ${args.row.company}.`, rows: ROWS });
    },
  },
  'cover-pdf-confirmed': {
    validate,
    async plan(args, ctx) {
      const { payload, params, unsupported } = await prepare(args, ctx);
      // Only what was listed to the person can be confirmed. A changed text with something new is listed first.
      const seen = checkOfRun(ctx, args.runId)?.unsupported ?? [];
      if (!unsupported.every((c) => seen.includes(c))) return showList(args, ctx, unsupported);
      const file = stage(ctx, 'cover-payload.json', { ...payload, confirmed_facts: unsupported });
      return confirmPlan(args, 'saveConfirmedCoverPdf', { ...params, file }, {
        sentence: `Make a PDF of your cover letter for ${args.row.company}.${unsupported.length ? ` You confirmed these are true, though your CV does not show them: ${unsupported.join(', ')}.` : ''}`,
        rows: [...unsupported.map((c) => `Not in your CV, and you say it is true: ${c}`), ...ROWS],
      });
    },
  },
};
