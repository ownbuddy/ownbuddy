// Small checks used by exec.mjs (kept apart to keep that file short). No child process here.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { runFile } from './kinds/common.mjs';

export const MAX_STDIN = 2 * 1024 * 1024;

// The allow-list entry may demand arguments. argv is the final list of strings.
export function checkEntryArgs(entry, argv) {
  if (Array.isArray(entry.requiredArgs) && !argv.some((a) => entry.requiredArgs.includes(a))) {
    return `This script needs one of: ${entry.requiredArgs.join(', ')}`;
  }
  if (Array.isArray(entry.firstArg) && !entry.firstArg.includes(argv[0])) return 'This command is not on the list';
  return null;
}

// A write kind may name a file inside a run folder ({ runId, file }). The UI opens it and pipes it to the
// script, so no path from a request ever reaches the script. Returns { text } or { error }.
// encoding null gives the bytes (an uploaded PDF), with its own size limit.
export function readRunFile(dataDir, ref, { encoding = 'utf8', max = MAX_STDIN } = {}) {
  const f = runFile(ref);
  if (!f) return { error: 'Bad input file' };
  try {
    const stateDir = realpathSync(join(dataDir, 'ui-state'));
    const path = join(stateDir, f.inputId ? 'inputs' : 'runs', f.inputId ?? f.runId, f.file);
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile() || st.size > max) return { error: 'Bad input file' };
    if (!realpathSync(path).startsWith(stateDir + sep)) return { error: 'Input file is outside the state folder' };
    return { text: readFileSync(path, encoding) };
  } catch {
    return { error: 'The input file could not be read' };
  }
}
