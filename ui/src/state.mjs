// The only file in ui/src that writes files. It writes inside the UI state
// folder ({DATA}/ui-state) and nowhere else: names are checked, real paths are
// resolved, and symlinks are refused.
import {
  appendFileSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, writeFileSync,
  readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeSync,
} from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join, sep } from 'node:path';

export const LOG_NAME = 'action-log.jsonl';
export const MAX_LOG_BYTES = 5 * 1024 * 1024;
// Sub-folders of the state folder. Run folders are runs/<runId>/.
export const SUBDIRS = Object.freeze({ runs: 'runs', inputs: 'inputs', cvStudio: 'cv-studio' });
export const RUN_ID_RE = /^\d{8}-\d{6}-[0-9a-f]{8}$/;
export const KEEP_RUNS = 300;
export const KEEP_INPUTS = 200;

// The one id helper: sorts by time, same shape for runs and staged input folders.
export function newId(now = () => new Date()) {
  const d = now();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(4).toString('hex')}`;
}
const NAME_RE = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const NOTE_KEYS = new Set(['note', 'notes']);

export class StateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StateError';
  }
}

export function isValidName(name) {
  return typeof name === 'string' && NAME_RE.test(name) && !name.includes('..');
}

// Free text the founder typed (notes) is kept as its length only.
export function scrubArgs(args) {
  if (Array.isArray(args)) return args.map(scrubArgs);
  if (args && typeof args === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(args)) {
      if (NOTE_KEYS.has(k.toLowerCase()) && typeof v === 'string') out[`${k}Length`] = v.length;
      else out[k] = scrubArgs(v);
    }
    return out;
  }
  return args;
}

function rotatedName(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? `${name.slice(0, i)}.1${name.slice(i)}` : `${name}.1`;
}

export function createState(stateDir, { maxLogBytes = MAX_LOG_BYTES } = {}) {
  if (typeof stateDir !== 'string' || stateDir === '') throw new StateError('No state folder');
  let realDir = null;

  // Makes the folder on first use and returns its real path.
  function root() {
    if (realDir) return realDir;
    try {
      if (lstatSync(stateDir).isSymbolicLink()) throw new StateError('State folder is a symlink');
    } catch (e) {
      if (e instanceof StateError) throw e;
      if (e.code !== 'ENOENT') throw e;
    }
    mkdirSync(stateDir, { recursive: true });
    realDir = realpathSync(stateDir);
    return realDir;
  }

  // Checked full path for a plain file name inside the state folder.
  function target(name) {
    if (!isValidName(name)) throw new StateError('Bad file name');
    const dir = root();
    const path = join(dir, name);
    let st = null;
    try { st = lstatSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st) {
      if (st.isSymbolicLink()) throw new StateError('Refusing a symlink');
      if (!st.isFile()) throw new StateError('Not a plain file');
      const real = realpathSync(path);
      if (!real.startsWith(dir + sep)) throw new StateError('Path outside the state folder');
    }
    return path;
  }

  function append(name, text) {
    const path = target(name);
    appendFileSync(path, text, { mode: 0o600 });
  }

  // Write a temp file next to the target, then rename it over the target.
  function writeAtomic(name, text) {
    const path = target(name);
    const tmp = join(root(), `${name}.${randomUUID().slice(0, 8)}.tmp`);
    let fd = null;
    try {
      fd = openSync(tmp, 'wx', 0o600);
      writeSync(fd, text);
      fsyncSync(fd);
      closeSync(fd);
      fd = null;
      renameSync(tmp, path);
    } catch (e) {
      if (fd !== null) closeSync(fd);
      try { unlinkSync(tmp); } catch { /* nothing to clean */ }
      throw e;
    }
  }

  // A read never makes the folder: no state folder yet means nothing was saved.
  function readText(name) {
    if (!isValidName(name)) throw new StateError('Bad file name');
    if (!realDir) {
      try { lstatSync(stateDir); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    }
    const path = target(name);
    try { return readFileSync(path, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  // Append one line to the action log. Rotates first when the file would pass
  // the cap. Returns the stored entry (with its id and time).
  function appendLog(entry) {
    const stored = {
      id: randomUUID(),
      time: new Date().toISOString(),
      ...entry,
    };
    if ('args' in stored) stored.args = scrubArgs(stored.args);
    const line = `${JSON.stringify(stored)}\n`;
    const path = target(LOG_NAME);
    let size = 0;
    try { size = statSync(path).size; } catch { /* new file */ }
    if (size > 0 && size + Buffer.byteLength(line) > maxLogBytes) {
      renameSync(path, target(rotatedName(LOG_NAME)));
    }
    append(LOG_NAME, line);
    return stored;
  }

  function allEntries() {
    const out = [];
    for (const name of [rotatedName(LOG_NAME), LOG_NAME]) {
      const text = readText(name);
      if (!text) continue;
      for (const line of text.split('\n')) {
        if (!line) continue;
        try { out.push(JSON.parse(line)); } catch { /* skip a damaged line */ }
      }
    }
    return out;
  }

  // One page of the log, newest first. Pages start at 1.
  function readLogPage({ page = 1, pageSize = 50 } = {}) {
    const size = Math.max(1, Math.min(500, Math.floor(Number(pageSize)) || 50));
    const entries = allEntries().reverse();
    const pages = Math.max(1, Math.ceil(entries.length / size));
    const p = Math.min(pages, Math.max(1, Math.floor(Number(page)) || 1));
    return { entries: entries.slice((p - 1) * size, p * size), page: p, pages, total: entries.length };
  }

  function getLogEntry(id) {
    if (typeof id !== 'string') return null;
    return allEntries().find((e) => e.id === id) || null;
  }

  // Checked folder of one run, made on first use. Plain folders only, never a symlink.
  function runDir(runId, sub = SUBDIRS.runs) {
    if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) throw new StateError('Bad run id');
    const base = join(root(), sub);
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const dir = join(base, runId);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (lstatSync(base).isSymbolicLink() || lstatSync(dir).isSymbolicLink()) throw new StateError('Refusing a symlink');
    if (!realpathSync(dir).startsWith(realpathSync(base) + sep)) throw new StateError('Path outside the state folder');
    return dir;
  }

  // Atomic write of one plain file inside a run folder.
  function writeIn(runId, name, text, sub = SUBDIRS.runs) {
    if (!isValidName(name)) throw new StateError('Bad file name');
    const dir = runDir(runId, sub);
    const path = join(dir, name);
    let st = null;
    try { st = lstatSync(path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st && (st.isSymbolicLink() || !st.isFile())) throw new StateError('Refusing a symlink or folder');
    const tmp = join(dir, `${name}.${randomUUID().slice(0, 8)}.tmp`);
    try {
      writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
      renameSync(tmp, path);
    } catch (e) {
      try { unlinkSync(tmp); } catch { /* nothing to clean */ }
      throw e;
    }
    return path;
  }

  // Keeps the newest `keep` run folders (the id sorts by time). UI bookkeeping only. Returns the removed ids.
  function pruneRuns(keep = KEEP_RUNS, sub = SUBDIRS.runs, spare = () => false) {
    if (!realDir) {
      try { lstatSync(stateDir); } catch { return []; }
    }
    const base = join(root(), sub);
    let names;
    try { names = readdirSync(base).filter((n) => RUN_ID_RE.test(n)).sort(); } catch { return []; }
    const old = names.slice(0, Math.max(0, names.length - keep)).filter((n) => !spare(n));
    for (const n of old) {
      const p = join(base, n);
      if (!lstatSync(p).isSymbolicLink()) rmSync(p, { recursive: true, force: true });
    }
    return old;
  }

  // Staged input files (the text a confirmed change pipes to its script) live in inputs/, pruned on their own,
  // so they never push real runs out.
  function writeInput(id, name, text) {
    const path = writeIn(id, name, text, SUBDIRS.inputs);
    try { pruneRuns(KEEP_INPUTS, SUBDIRS.inputs); } catch { /* bookkeeping only */ }
    return path;
  }

  // Removes one file of a run or of a staged input as soon as it is not needed (an uploaded CV).
  function dropFile(id, name, sub = SUBDIRS.runs) {
    if (!isValidName(name)) throw new StateError('Bad file name');
    rmSync(join(runDir(id, sub), name), { force: true });
  }
  const dropInput = (id, name) => dropFile(id, name, SUBDIRS.inputs);

  return { runDir, writeIn, writeInput, dropFile, dropInput, pruneRuns, append, writeAtomic, readText, appendLog, readLogPage, getLogEntry, allEntries };
}
