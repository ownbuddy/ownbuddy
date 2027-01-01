// Finds the Claude Code program in fixed places, and keeps the founder's choice in {DATA}/ui-state/settings.json.
// The path never comes from a request: a choice is accepted only if it is one of the fixed places.
import { accessSync, existsSync, constants, linkSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createState } from '../state.mjs';

export const SETTINGS_NAME = 'settings.json';
export const MIN_LANES = 1;
export const MAX_LANES = 3;

export function candidatePaths(home = homedir(), platform = process.platform) {
  // Windows: Anthropic's installer, then npm. npm's own claude.cmd cannot start without a shell, so this is the program behind it.
  if (platform === 'win32') {
    return [join(home, '.local', 'bin', 'claude.exe'), join(home, 'AppData', 'Roaming', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')];
  }
  return [join(home, '.local', 'bin', 'claude'), join(home, '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
}

// True only for an absolute, regular, executable file.
export function usableBinary(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return false;
  try {
    const real = realpathSync(path);
    if (!statSync(real).isFile()) return false;
    accessSync(real, constants.X_OK);
    return true;
  } catch { return false; }
}

// The fixed places that hold a usable program.
export function detectClaude({ home, candidates } = {}) {
  return (candidates || candidatePaths(home)).filter(usableBinary);
}

export function readSettings(stateDir) {
  try {
    if (!existsSync(join(stateDir, SETTINGS_NAME))) return {}; // reading never makes the state folder
    const text = createState(stateDir).readText(SETTINGS_NAME);
    const v = text ? JSON.parse(text) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export const UNREADABLE_MSG = 'Your settings file could not be read, so nothing was changed. Check that settings.json in the ui-state folder is a normal file that can be read, then try again.';

// Like readSettings, but a file that exists and cannot be read or parsed throws, so a write never replaces it.
export function readSettingsStrict(stateDir) {
  if (!existsSync(join(stateDir, SETTINGS_NAME))) return {};
  try {
    const text = createState(stateDir).readText(SETTINGS_NAME);
    const v = text && text.trim() ? JSON.parse(text) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* falls through to the plain error */ }
  throw Object.assign(new Error(UNREADABLE_MSG), { code: 'SETTINGS_UNREADABLE' });
}

// The way out of a settings file that cannot be read or understood: the old file stays beside it, byte for byte, as
// settings.json.damaged-<date and time>, and a fresh empty one (Claude for everything) is swapped in. The old one is kept
// as a second name of the same file, so this needs no right to read it and never writes over an earlier copy. Throws,
// with nothing changed, when it cannot be kept (a folder or a link in its place, or a folder that cannot be written).
export function startSettingsAfresh(stateDir, now = new Date()) {
  const path = join(stateDir, SETTINGS_NAME);
  if (!lstatSync(path).isFile()) throw new Error('not a normal file');
  const stamp = now.toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '');
  let kept = `${path}.damaged-${stamp}`;
  for (let n = 2; existsSync(kept); n += 1) kept = `${path}.damaged-${stamp}-${n}`;
  linkSync(path, kept);
  createState(stateDir).writeAtomic(SETTINGS_NAME, '{}\n');
  return kept;
}

// Keeps every other key another page stored. Refuses (throws) when the file is there but cannot be read.
// No lock: read, change and write are all synchronous, so no other request can run between them.
export function writeSettings(stateDir, changes) {
  const next = { ...readSettingsStrict(stateDir), ...changes };
  createState(stateDir).writeAtomic(SETTINGS_NAME, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export function lanesFrom(settings) {
  const n = Math.floor(Number(settings?.claudeLanes));
  return Number.isFinite(n) ? Math.min(MAX_LANES, Math.max(MIN_LANES, n)) : 1;
}

// The program to run: the saved choice if it is still one of the fixed places and usable, else the first found.
// opts.claudePath is for the program that builds the manager (tests), never for a request.
export function resolveClaude({ stateDir, home, candidates, claudePath } = {}) {
  if (claudePath) return usableBinary(claudePath) ? { path: claudePath, source: 'given' } : { path: null, source: 'none' };
  const list = candidates || candidatePaths(home);
  const saved = stateDir ? readSettings(stateDir).claudePath : null;
  if (typeof saved === 'string' && list.includes(saved) && usableBinary(saved)) return { path: saved, source: 'chosen' };
  const found = detectClaude({ home, candidates: list });
  return found.length ? { path: found[0], source: 'found' } : { path: null, source: 'none' };
}
