// Write kinds for the per-application AI results. Each takes a file Claude's run left in its run folder
// ({ runId, file }); exec.mjs opens that file and pipes it to the script, so no path from a request reaches the script.
import { runFile, NUM } from './common.mjs';

const FORMATS = new Set(['a4', 'letter']);

export const KINDS = {
  // params: { file: { runId, file }, dryRun? } (file holds the JSON { markdown, url, today })
  saveEvaluation(p) {
    const file = runFile(p.file);
    if (!file) return { error: 'The evaluation file is not valid' };
    const args = ['save-evaluation'];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'uiWrite', args, stdinFile: file };
  },
  // params: { report, format?, file: { runId, file }, dryRun? } (file holds the CV HTML)
  saveCvPdf(p) {
    const file = runFile(p.file);
    if (!file) return { error: 'The CV file is not valid' };
    if (!NUM.test(String(p.report))) return { error: 'The report must be a number' };
    const format = p.format === undefined ? 'a4' : p.format;
    if (!FORMATS.has(format)) return { error: 'The page format must be a4 or letter' };
    const args = ['save-cv-pdf', '--report', String(p.report), '--name', format];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'uiWrite', args, stdinFile: file };
  },
  // params: { report, file: { runId, file }, dryRun?, check? } (file holds the cover letter payload JSON)
  // check (with dryRun) only lists what the fact check does not find.
  saveCoverPdf(p) {
    const file = runFile(p.file);
    if (!file) return { error: 'The cover letter file is not valid' };
    if (!NUM.test(String(p.report))) return { error: 'The report must be a number' };
    const args = ['save-cover-pdf', '--report', String(p.report)];
    if (p.dryRun) args.push('--dry-run', ...(p.check ? ['--check'] : []));
    args.push('--json');
    return { key: 'uiWrite', args, stdinFile: file };
  },
  // Only the person's "These are true" button uses this kind; no run can propose it.
  saveConfirmedCoverPdf(p) {
    const made = KINDS.saveCoverPdf(p);
    return made.error ? made : { ...made, args: [...made.args.slice(0, -1), '--confirmed', '--json'] };
  },
};
