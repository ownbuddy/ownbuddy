// ui-read rules --json: the house rules file (modes/_custom.md) exactly as it is, and a hash of that text.
// The page sends the hash back with a save, so a save made from an old page is refused (see ui-write rules-set).
// A missing file is { exists: false, text: "" }. A file that is too big, not plain text or not a file is an error, never shown.
import { statSync } from 'node:fs';
import { RULES_MAX, readOrNull, rulesFile, rulesProblem, textHash } from '../ui-setup-common.mjs';

export async function run() {
  const file = rulesFile();
  try {
    const st = statSync(file);
    if (!st.isFile()) return { ok: false, error: 'The rules file is not a normal file' };
    if (st.size > RULES_MAX * 4) return { ok: false, error: 'The rules file is too big to edit here' };
  } catch (e) {
    if (e.code !== 'ENOENT') return { ok: false, error: 'The rules file could not be read' };
  }
  let text;
  try { text = readOrNull(file); } catch { return { ok: false, error: 'The rules file could not be read' }; }
  const problem = rulesProblem(text);
  if (problem) return { ok: false, error: problem.replace(', so it was not changed', '') };
  return { ok: true, exists: text !== null, text: text ?? '', hash: textHash(text) };
}
