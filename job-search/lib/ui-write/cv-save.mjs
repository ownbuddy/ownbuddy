// Adapted from the job-search web dashboard.
// ui-write cv-save [--in <file>] [--dry-run]: replace cv.md with the Markdown text from --in or standard input.
// Refuses an empty CV. Keeps cv.md.bak. Returns the old and new text (cut to 20000 characters) for the confirm page.
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { readInput, readOrNull, writeWithBackup } from '../ui-setup-common.mjs';

const SHOW = 20000;
const lines = (t) => (t ? t.split('\n').length : 0);

export async function run(ctx) {
  const input = readInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const text = input.text.replace(/\r\n/g, '\n');
  if (!text.trim()) return { ok: false, error: 'The CV is empty, so cv.md was not changed.' };
  const file = join(getJobSearchRoot(), 'cv.md');
  const old = readOrNull(file);
  const next = text.endsWith('\n') ? text : `${text}\n`;
  const stats = { before: { characters: old?.length ?? 0, lines: lines(old) }, after: { characters: next.length, lines: lines(next) } };
  const view = { before: (old ?? '').slice(0, SHOW), after: next.slice(0, SHOW) };
  if (old === next) return { ok: true, changed: false, ...stats, ...view };
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: true, ...stats, ...view };
  // The old text is read again under the lock, so what is kept in cv.md.bak is exactly what was replaced.
  const w = writeWithBackup(file, (current) => (current === next ? null : next));
  if (!w.ok) return { ok: false, error: w.error };
  if (w.unchanged) return { ok: true, changed: false, ...stats, ...view };
  return { ok: true, changed: true, backup: w.backup, ...stats, ...view };
}
