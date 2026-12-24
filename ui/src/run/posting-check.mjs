// The posting check the job search rules ask for (AGENTS.md): the posting guard script runs on the posting text before Claude reads it.
// It is a fixed command (the postingGuard key in scripts.mjs), run without a shell, with the text on stdin and a time limit.
// It only advises: a suspicious posting gives warnings and the cleaned text, and the job goes on. A guard that cannot run
// gives one warning and the original text. Pure apart from the one child process.
import { runScriptSync } from './exec.mjs';

const MARK = '\n--- text ---\n';

function count(v) { return Array.isArray(v) ? v.length : 0; }

// Plain sentences for the targeting signals in the findings. Hidden page furniture alone is not reported (nearly every page has it).
export function warningsOf(f) {
  const out = [];
  const lines = count(f?.instruction_shaped);
  if (lines) out.push(lines === 1 ? 'The posting has 1 line that looks like an order to an AI. Read the posting yourself before you apply.' : `The posting has ${lines} lines that look like orders to an AI. Read the posting yourself before you apply.`);
  if (count(f?.invisible?.tampering)) out.push('The posting has invisible characters hidden inside words. They were removed.');
  if (count(f?.mixed_script)) out.push('The posting has words that mix look-alike letters from other alphabets.');
  if (Number(f?.tag_chars_removed) > 0) out.push('The posting had a hidden second alphabet of invisible characters. It was removed.');
  return out;
}

// Returns { text, warnings, ran }. text is the cleaned posting (or the original when the guard could not run).
export function checkPosting(text, { jobSearchDir, dataDir } = {}) {
  const original = String(text ?? '');
  const miss = { text: original, warnings: ['The posting check could not run, so the text was read as it is.'], ran: false };
  const r = runScriptSync({ jobSearchDir, dataDir, key: 'postingGuard', input: original });
  if (!r.ok) return miss;
  try {
    const cut = r.stdout.indexOf(MARK);
    const head = cut < 0 ? r.stdout : r.stdout.slice(0, cut);
    const findings = JSON.parse(head.slice(head.indexOf('--- findings ---\n') + '--- findings ---\n'.length));
    return { text: cut < 0 ? original : r.stdout.slice(cut + MARK.length).replace(/\n$/, ''), warnings: warningsOf(findings), ran: true };
  } catch { return miss; }
}
