// ui-write rules-set [--in <file>] [--dry-run]: replace modes/_custom.md with the text of a JSON object { text, expectHash }.
// expectHash is the hash ui-read rules gave with the text the page showed. If the file is not that text any more, nothing is
// written. The text is saved byte for byte (a file that uses Windows line ends keeps them). Too big or unreadable files are
// refused and never overwritten. Keeps modes/_custom.md.bak and writes atomically under the same lock as the other writes.
import { RULES_MAX, readJsonInput, readOrNull, rulesFile, rulesProblem, textHash, writeWithBackup } from '../ui-setup-common.mjs';

const STALE = 'Your rules were changed somewhere else after this page was shown, so nothing was saved. Open the page again and redo your edit.';

// The new text with the line ends of the current file: a file that uses only \r\n keeps \r\n.
function withLineEnds(text, current) {
  const plain = text.replace(/\r\n/g, '\n');
  return current && current.includes('\r\n') && !/(^|[^\r])\n/.test(current) ? plain.replace(/\n/g, '\r\n') : plain;
}

// The error, or the text to write (null: nothing to change), for the file text found now.
function decide(current, input) {
  const problem = rulesProblem(current);
  if (problem) return { error: problem };
  if (textHash(current) !== input.expectHash) return { error: STALE };
  const next = withLineEnds(input.text, current);
  return next === (current ?? '') ? null : next;
}

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const { text, expectHash } = input.value;
  if (typeof text !== 'string') return { ok: false, error: 'text must be text' };
  if (typeof expectHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectHash)) return { ok: false, error: 'expectHash is missing' };
  if (text.length > RULES_MAX) return { ok: false, error: 'The rules are too big (the limit is 100 KB).' };
  if (text.includes('\u0000')) return { ok: false, error: 'The rules must be plain text.' };
  const fields = { text, expectHash };
  if (ctx.dryRun) {
    let current;
    try { current = readOrNull(rulesFile()); } catch { return { ok: false, error: 'The rules file could not be read' }; }
    const d = decide(current, fields);
    if (d && d.error) return { ok: false, error: d.error };
    return { ok: true, dryRun: true, changed: d !== null };
  }
  const w = writeWithBackup(rulesFile(), (current) => decide(current, fields));
  return w.ok ? { ok: true, changed: !w.unchanged, backup: w.backup } : { ok: false, error: w.error };
}
