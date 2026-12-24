// One click apply: turns a finished run into the event the planner (one-click-plan.mjs) expects.
// Reads only files the run left in its own run folder (through the runs manager). Starts nothing, writes nothing.
// Everything it reads (report, employer answer, form) is data: it is parsed, never obeyed.
import { parseReportMeta } from './envelopes.mjs';
import { scoreOf, reasonsOf } from './one-click-plan.mjs';
import { readFormFile } from './run-kinds/apply-shared.mjs';

// The steps in the order they run. A step that starts clears the ones after it.
export const ORDER = ['employer', 'fetch', 'score', 'save', 'cv', 'cvSave', 'cover', 'coverSave', 'read', 'draft', 'answers', 'check', 'fill'];
export const RESTART = 'The app was restarted while this step ran';
// The write each saving step may apply. A proposal with any other kind is refused.
export const WRITE_KIND = { save: 'saveEvaluation', cvSave: 'saveCvPdf', coverSave: 'saveCoverPdf' };

// The run kind and its params give the step. A scoring run has postingRun (set by the fetch run) or pasted posting text.
export function stepOf(kind, params) {
  switch (kind) {
    case 'employer-check': return 'employer';
    case 'evaluate': return params?.postingRun || params?.posting ? 'score' : 'fetch';
    case 'pdf': return 'cv';
    case 'cover': return 'cover';
    case 'apply-read': return 'read';
    case 'apply-prefill': return 'draft';
    case 'apply-drive': return 'fill';
    default: return null;
  }
}

const json = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };

function employerNote(r) {
  if (r.verdict === 'employer_url') return 'This link is already at the employer';
  if (r.match === 'exact') return 'Found at the employer (exact title)';
  if (r.match === 'origin') return 'Found at the employer (the posting links there)';
  if (r.match) return 'Found at the employer (similar title)';
  return '';
}

// -> { event, note, fields } or the event alone. fields are job fields to save before the planner looks at the job.
export function runToEvent(run, { runs, stateDir }) {
  const step = stepOf(run.kind, run.params);
  const base = { type: 'run-done', step, runId: run.id, status: 'done', message: run.error || run.message || '' };
  const out = (event, extra = {}) => ({ event: { ...base, ...event }, ...extra });
  const failed = (message) => out({ status: 'failed', message });
  if (run.status === 'interrupted') return out({ status: 'interrupted' });
  if (run.status === 'cancelled') return failed('The run was cancelled.');
  if (run.status !== 'done') {
    if (step === 'fetch') {
      const code = run.exitCode;
      return out({ status: 'failed', result: { exitCode: code, miss: code === 1 || code === 0 } });
    }
    return out({ status: 'failed' });
  }
  switch (step) {
    case 'employer': {
      const r = json(runs.readFile(run.id, 'employer.json') ?? '');
      if (!r) return failed('The employer check returned no readable result.');
      const near = Array.isArray(r.near) ? r.near : [];
      const message = r.verdict === 'found' && !r.employerUrl ? 'The employer check found the job but gave no link to it.' : '';
      return out({ message, result: { ...r, nearest: near, title: near[0]?.title ?? '' } }, { note: employerNote(r) });
    }
    case 'fetch': return out({ result: { exitCode: run.exitCode ?? 0, miss: false } });
    case 'score': {
      const markdown = runs.readFile(run.id, 'report.md') ?? '';
      const meta = parseReportMeta(markdown);
      const fields = {};
      if (meta.ok) { fields.company = meta.company; fields.title = meta.role; }
      const score = scoreOf(markdown);
      if (score !== null) fields.score = score;
      fields.reasons = reasonsOf(markdown);
      return out({ result: { report: Boolean(run.hasProposal) } }, { fields });
    }
    case 'cv': return run.hasProposal ? out({}) : failed(run.message || 'No CV PDF was proposed.');
    case 'cover':
      if (run.hasProposal) return out({});
      return /^No cover letter/i.test(run.message || '') ? out({ result: { skip: run.message } }) : failed(run.message || 'No cover letter PDF was proposed.');
    case 'read': {
      const form = readFormFile(stateDir, run.id);
      if (!form) return failed('The form could not be read.');
      const block = form.block && typeof form.block === 'object' ? form.block
        : (!Array.isArray(form.fields) || form.fields.length === 0 ? { code: 'no-form', message: 'No form fields were found on this page.' } : null);
      return out({ result: { block } });
    }
    default: return out({});
  }
}
