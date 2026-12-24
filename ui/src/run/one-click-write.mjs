// One click apply: the writes. A proposal goes the same way as a confirmed one on the run page:
// runs.claimApply, then runWriteSequence with the proposal's own steps, then runs.finishApply, then a change log entry.
// A busy write lock is waited for (busyMs, busyTries times). The drafted answers are saved like the "use the drafted answers" button.
// Never applies a step kind other than the one this step may use, and never applies a proposal twice.
import { techLines } from '../actions/plan.mjs';
import { answersFor, draftOf, writeAnswersFile, TOO_MANY } from './one-click-check.mjs';
import { findPdfs } from '../data/pdfs.mjs';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { findReport } from './run-kinds/shared.mjs';
import { parseReportMeta } from './envelopes.mjs';
import { scoreOf, reasonsOf } from './one-click-plan.mjs';
import { readTracker } from '../data/tracker.mjs';
import { trackedRow } from '../data/tracked-row.mjs';
import { WRITE_KIND } from './one-click-events.mjs';

const BUSY = 'Another change is running. Try this step again in a moment.';
const fail = (step, message, fix = null) => ({ type: 'write-done', step, status: 'failed', message, ...(fix ? { fix } : {}) });

// What the script says can be corrected by writing the document again: { kind, pages, max, detail }, else null.
function fixOf(seq) {
  const f = seq.failed?.data?.fix ?? seq.results?.at(-1)?.data?.fix;
  if (!f || !['pages', 'content'].includes(f.kind)) return null;
  const n = (v) => (Number.isInteger(v) && v > 0 && v < 100 ? v : null);
  return { kind: f.kind, pages: n(f.pages), max: n(f.max), detail: String(f.detail ?? '').slice(0, 900) };
}

// The tracker row of a saved report (by report number, else by the posting link).
export function rowOf(dataDir, num, links) {
  const rows = (readTracker(dataDir) ?? []).filter((r) => r.num !== null && !r.dup);
  return rows.find((r) => Number.isInteger(r.reportNum) && r.reportNum === Number(num))
    ?? rows.find((r) => r.url && links.includes(r.url)) ?? links.map((l) => trackedRow(dataDir, l)).find(Boolean) ?? null;
}

export async function applyProposal({ job, step, runId, deps }) {
  const { runs, runWriteSequence, appendLog, dataDir, jobSearchDir, wait, busyMs, busyTries } = deps;
  const proposal = runs.proposal(runId);
  if (!proposal || !Array.isArray(proposal.steps) || proposal.steps.length === 0) return fail(step, 'The proposal file is not valid.');
  if (proposal.steps.some((s) => s.kind !== WRITE_KIND[step])) return fail(step, 'The proposal does something this step may not do, so it was not applied.');
  for (let i = 0; i < busyTries; i += 1) {
    const claim = runs.claimApply(runId);
    if (claim) return fail(step, claim);
    let seq;
    try { seq = await runWriteSequence(proposal.steps, { jobSearchDir, dataDir }); } catch { seq = { ok: false, busy: false, failedAt: 0, results: [], changed: [], failed: { message: 'The change could not run.' } }; }
    runs.finishApply(runId, seq);
    if (seq.busy) { await wait(busyMs); continue; }
    const msg = seq.ok ? proposal.sentence : (seq.failed?.message || 'The change failed.');
    try {
      appendLog({
        action: 'run-apply', args: { runId, oneClick: job.id }, sentence: proposal.sentence, tech: techLines(proposal.steps, { hideNotes: true }),
        ok: seq.ok, exit: (seq.failed || seq.results[seq.results.length - 1] || {}).code ?? null,
        durationMs: seq.results.reduce((s, r) => s + (r.durationMs || 0), 0), summary: `One click apply: ${msg}`.slice(0, 500),
      });
    } catch { /* the change itself is done; the log is bookkeeping */ }
    if (!seq.ok) return fail(step, msg, ['cvSave', 'coverSave'].includes(step) ? fixOf(seq) : null);
    const event = { type: 'write-done', step, status: 'done', message: msg };
    if (step === 'save') {
      const data = seq.results[0]?.data ?? {};
      const row = rowOf(dataDir, data.num, [job.employerUrl, job.url].filter(Boolean));
      if (!row) return fail(step, 'The report was saved, but its tracker row could not be found.');
      event.n = row.num;
      event.report = Number.isInteger(row.reportNum) ? row.reportNum : Number(data.num);
      event.markdown = runs.readFile(job.steps?.score?.runId, 'report.md') ?? '';
    }
    return event;
  }
  return fail(step, BUSY);
}

// Saves the drafted answers like the "use the drafted answers" button (the founder's own edits win, see mergeAnswers).
// When the job waits on a sign in window the file is not written: the waiting helper types as soon as the file is newer
// than its form, and nothing may be typed before the founder approves the check. Records which answers were drafted.
export function saveAnswers({ job, runId, deps }) {
  const { runs, state } = deps;
  const run = runs.get(runId);
  if (!run || run.kind !== 'apply-prefill' || run.status !== 'done') return fail('answers', 'The drafted answers are missing.');
  const merged = answersFor(job, { runs, state });
  const draft = draftOf(job, runs);
  if (!draft) return fail('answers', 'The drafted answers are missing.');
  if (draft.tooMany) return fail('answers', TOO_MANY);
  if (!merged) return fail('answers', 'The answers could not be saved: no application number.');
  try { if (!job.viaLogin) writeAnswersFile(state, merged.key, merged.file); } catch { return fail('answers', 'The answers could not be saved.'); }
  return { type: 'write-done', step: 'answers', status: 'done', message: '', count: Object.keys(merged.hashes).length, drafted: merged.hashes, warnings: Array.isArray(run.warnings) ? run.warnings.slice(0, 10) : [] };
}

// Is the result of a saving step already there (the tracker row, the CV or the cover letter PDF)? Used before a retry
// applies a proposal again, so a write that finished before a restart, or was applied by hand, is never applied twice.
// Returns the write-done event to go on with, or null.
export function savedResult({ job, step, deps }) {
  const { runs, dataDir } = deps;
  const runId = job.steps?.[{ save: 'score', cvSave: 'cv', coverSave: 'cover' }[step]]?.runId;
  const run = runId ? runs.get(runId) : null;
  if (!run?.appliedLogId) return null;
  const event = { type: 'write-done', step, status: 'done', message: 'Already saved' };
  if (step === 'save') {
    const row = rowOf(dataDir, null, [job.employerUrl, job.url].filter(Boolean));
    if (!row || !Number.isInteger(row.reportNum)) return null;
    return { ...event, n: row.num, report: row.reportNum, markdown: runs.readFile(runId, 'report.md') ?? '' };
  }
  const pdfs = Number.isInteger(Number(job.report)) ? findPdfs(dataDir, Number(job.report)) : {};
  const pdf = step === 'cvSave' ? pdfs.cv : pdfs.cover;
  if (!pdf) return null;
  const ended = Date.parse(run.endedAt ?? '');
  try { if (Number.isFinite(ended) && statSync(pdf.path).mtimeMs < ended) return null; } catch { return null; } // an older PDF is not this run's
  return event;
}

// The job fields of a continued tracker row, from its saved report (fetch, score and save count as done).
export function rowPatch(dataDir, row) {
  let markdown = '';
  try { const rel = findReport({ dataDir }, row.reportNum); markdown = rel ? readFileSync(join(dataDir, 'career', rel), 'utf8').slice(0, 200000) : ''; } catch { markdown = ''; }
  const meta = parseReportMeta(markdown);
  return {
    n: row.num, report: row.reportNum, score: scoreOf(markdown) ?? row.score, reasons: reasonsOf(markdown), company: meta.ok ? meta.company : row.company, title: meta.ok ? meta.role : row.role,
    steps: { fetch: { status: 'skipped' }, score: { status: 'skipped' }, save: { status: 'done', message: `Continued from row ${row.num}` } },
  };
}
