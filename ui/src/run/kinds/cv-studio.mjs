// Write kinds for cv-studio. Each kind returns { key, args } or { error }.
import { NUM, runFile } from './common.mjs';

export const KINDS = {
  // params: { report, file: { runId, file }, format?, dryRun? }. The HTML sits in a run folder; the UI pipes it to the script.
  saveStudioCv(p) {
    if (!NUM.test(String(p.report))) return { error: 'The report must be a number' };
    const file = runFile(p.file);
    if (!file) return { error: 'The CV file is not valid' };
    const format = p.format === 'letter' ? 'letter' : 'a4';
    const args = ['save-cv-pdf', '--report', String(p.report), '--name', format];
    if (p.dryRun) args.push('--dry-run');
    args.push('--json');
    return { key: 'uiWrite', args, stdinFile: file };
  },
};
