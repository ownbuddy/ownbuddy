// Helpers shared by every file in kinds/. Pure, run nothing.
// Values from forms are checked here, so a caller cannot make a script see a flag, a path or a list of rows.
export const MAX_VALUE = 2000;

// Wrap a value that came from a form, a row or a file. It is checked before it becomes an argument.
// prefix: text put before the value in the same argument (for "--note=" so a note may start with a dash).
export function val(value, prefix = '') {
  return Object.freeze({ value, prefix });
}

export const NUM = /^\d{1,6}$/;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{8}$/;
export const FILE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function cleanText(v, max = 500) {
  // eslint-disable-next-line no-control-regex
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, max) : '';
}

export function postingUrl(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_VALUE) return null;
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname ? v : null;
  } catch { return null; }
}

// A file inside a run folder ({ runId, file }) or a staged input folder ({ inputId, file }), named by id and a plain file name.
// Returns the same shape or null. exec-checks.mjs turns it into a path inside the state folder and checks it again before opening.
export function runFile(v) {
  if (!v || typeof v !== 'object' || !FILE_NAME.test(v.file)) return null;
  if (RUN_ID.test(v.runId)) return { runId: v.runId, file: v.file };
  if (RUN_ID.test(v.inputId)) return { inputId: v.inputId, file: v.file };
  return null;
}

// One write kind whose input is a staged file: params { input: { inputId | runId, file }, dryRun? }. The UI pipes the file to the
// ui-write command on standard input, so no path from a request reaches the script. Returns { key, args, stdinFile } or { error }.
export function stdinKind(command) {
  return (p) => {
    const input = runFile(p.input);
    if (!input) return { error: 'The input file is not valid' };
    return { key: 'uiWrite', args: [command, ...(p.dryRun ? ['--dry-run'] : []), '--json'], stdinFile: input };
  };
}
