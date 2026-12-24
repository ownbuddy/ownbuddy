// Read only file helpers. They never write.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

export const MAX_BYTES = 5 * 1024 * 1024;

// Thrown by readData when a file is over 5 MB. Only the base name is kept.
export class FileTooBigError extends Error {
  constructor(file, size) {
    super(`File too big: ${file}`);
    this.name = 'FileTooBigError';
    this.code = 'OWNBUDDY_TOO_BIG';
    this.file = file;
    this.size = size;
  }
}

function stripMark(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// Returns { state: 'ok', text }, { state: 'missing' } (also for a folder or an
// unreadable file) or { state: 'too-big', size }. One leading byte-order mark
// is stripped.
export function readFile(path) {
  try {
    const st = statSync(path);
    if (!st.isFile()) return { state: 'missing' };
    if (st.size > MAX_BYTES) return { state: 'too-big', size: st.size };
    return { state: 'ok', text: stripMark(readFileSync(path, 'utf8')) };
  } catch {
    return { state: 'missing' };
  }
}

// Returns the text, or null when missing. Throws FileTooBigError when over 5 MB.
export function readData(path) {
  const r = readFile(path);
  if (r.state === 'too-big') throw new FileTooBigError(basename(String(path)), r.size);
  return r.state === 'ok' ? r.text : null;
}

// Returns the text, or null when missing, unreadable or over 5 MB.
export function readText(path) {
  const r = readFile(path);
  return r.state === 'ok' ? r.text : null;
}

// Returns the sorted file names in dir that end with ext (for example '.md').
// Returns [] when the folder is missing.
export function listFiles(dir, ext = '') {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith(ext))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}


// Text of a career file: career/data/<name>, else career/<name>. null when neither exists.
// Throws FileTooBigError when the file found is over 5 MB.
export function careerFile(dataDir, name) {
  const dir = join(dataDir, 'career');
  return readData(join(dir, 'data', name)) ?? readData(join(dir, name));
}

// Runs a reader. A file over 5 MB does not throw: it gives { value: null, error }, so the page can show
// the too-big note in the parts that use that file and still draw the rest. Other errors are thrown.
export function attempt(fn) {
  try {
    return { value: fn(), error: null };
  } catch (e) {
    if (e && e.code === 'OWNBUDDY_TOO_BIG') return { value: null, error: e };
    throw e;
  }
}
