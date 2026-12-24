// Adapted from the job-search web dashboard.
// ui-write memory-add [--in <file>] [--dry-run]: add one remembered fact { fact } to the notes block of modes/_profile.md.
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { readJsonInput, readOrNull, writeWithBackup } from '../ui-setup-common.mjs';

export const NOTES_START = '<!-- co-web-notes:start -->';
export const NOTES_END = '<!-- co-web-notes:end -->';
export const MEMORY_FACT_MAX = 300;
export const normalizeMemoryFact = (fact) => String(fact).trim().replace(/\s+/g, ' ').slice(0, MEMORY_FACT_MAX);

const lineOf = (l) => l.replace(/^\s*[-*]\s*/, '').trim().toLowerCase();

// The new text with the fact added, or null when a whole note line already says it (compared without case).
export function addFact(md, fact) {
  const want = fact.toLowerCase();
  const i = md.indexOf(NOTES_START);
  const j = md.indexOf(NOTES_END);
  if (i !== -1 && j !== -1 && j > i) {
    if (md.slice(i + NOTES_START.length, j).split('\n').some((l) => lineOf(l) === want)) return null;
    return `${md.slice(0, j)}- ${fact}\n${md.slice(j)}`;
  }
  if (md.split('\n').some((l) => lineOf(l) === want)) return null;
  const base = md.trim() ? md.replace(/\n*$/, '\n') : '# Profile customization\n';
  return `${base}\n\n## Notes from the assistant\n${NOTES_START}\n- ${fact}\n${NOTES_END}\n`;
}

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const fact = normalizeMemoryFact(input.value.fact ?? '');
  if (!fact) return { ok: false, error: 'There is no fact to remember' };
  const file = join(getJobSearchRoot(), 'modes', '_profile.md');
  if (addFact(readOrNull(file) ?? '', fact) === null) return { ok: true, changed: false, deduped: true, fact };
  const view = { before: null, after: fact };
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: true, fact, ...view };
  // The text is read again under the lock and the fact is added to that, so a note saved a moment ago is never lost.
  const w = writeWithBackup(file, (current) => addFact(current ?? '', fact));
  if (!w.ok) return { ok: false, error: w.error };
  if (w.unchanged) return { ok: true, changed: false, deduped: true, fact };
  return { ok: true, changed: true, fact, backup: w.backup, ...view };
}
