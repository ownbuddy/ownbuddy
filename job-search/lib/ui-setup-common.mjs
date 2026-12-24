// Adapted from the job-search web dashboard.
// Shared by the setup commands of ui-read.mjs and ui-write.mjs: read the input, write one user file
// with a lock, a .bak copy of the old bytes and an atomic rename, and find the profile file.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { renameSyncWithRetry } from './rename-retry.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { loadYaml } from './yaml-document.mjs';
import { getJobSearchRoot, getProfilePath } from '../path-resolver.mjs';
import { tryAcquireDirLockSync, releaseOrWarn } from './dir-lock.mjs';
import { patchProfileText } from './profile-yaml-edit.mjs';
import { withoutExample } from './profile-example-clean.mjs';

export const CODE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_INPUT = 1024 * 1024;

export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The input of a write: the --in file, else standard input. Returns { text } or { error }.
export function readInput(ctx) {
  try {
    const text = ctx.inFile ? readFileSync(ctx.inFile, 'utf8') : readFileSync(0, 'utf8');
    if (text.length > MAX_INPUT) return { error: 'The input is too big' };
    return { text };
  } catch {
    return { error: 'The input could not be read' };
  }
}

export function readJsonInput(ctx) {
  const r = readInput(ctx);
  if (r.error) return r;
  try {
    const v = JSON.parse(r.text);
    return isObj(v) ? { value: v } : { error: 'The input must be a JSON object' };
  } catch {
    return { error: 'The input is not valid JSON' };
  }
}

export const readOrNull = (file) => {
  try { return readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};

// Writes to file: lock, then read the current text UNDER the lock, copy the old bytes to <file>.bak (only the last copy),
// temp file, rename. next is the new text, or a function (current text or null) -> new text, null (nothing to change)
// or { error }. A function is what a change that depends on the file's text must pass, so a change made by someone else
// between the caller's own read and this lock is never lost.
// Returns { ok: true, backup, previous, unchanged? } or { ok: false, error }. previous is the text that was replaced.
export function writeWithBackup(file, next) {
  mkdirSync(dirname(file), { recursive: true });
  const lock = tryAcquireDirLockSync(`${file}.lock`, { staleMs: 30_000 });
  if (!lock) return { ok: false, error: 'Another change to this file is running. Try again in a moment.' };
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const previous = readOrNull(file);
    const content = typeof next === 'function' ? next(previous) : next;
    if (content === null) return { ok: true, unchanged: true, backup: null, previous };
    if (content && typeof content === 'object') return { ok: false, error: content.error || 'The change could not be made' };
    let backup = null;
    if (previous !== null) {
      backup = `${file}.bak`;
      copyFileSync(file, backup);
    }
    writeFileSync(tmp, content, 'utf8');
    renameSyncWithRetry(tmp, file);
    return { ok: true, backup: backup ? basename(backup) : null, previous };
  } catch (e) {
    rmSync(tmp, { force: true });
    return { ok: false, error: e instanceof Error ? e.message : 'The file could not be written' };
  } finally {
    releaseOrWarn(lock);
  }
}

// The profile for a merge: { file, source, base, seeded } or { error }. A missing profile is seeded from the example;
// one that exists but cannot be read as named settings is never overwritten.
export function loadProfile() {
  const root = getJobSearchRoot();
  const file = getProfilePath(root);
  let source = '';
  let base = {};
  let seeded = false;
  if (!existsSync(file)) {
    try {
      source = readFileSync(join(CODE_DIR, 'config', 'profile.example.yml'), 'utf8');
      const v = loadYaml(source);
      base = isObj(v) ? v : {};
      seeded = Object.keys(base).length > 0;
    } catch { source = ''; base = {}; }
    return { root, file, source, base, seeded };
  }
  let parsed;
  try {
    source = readFileSync(file, 'utf8');
    parsed = loadYaml(source);
  } catch {
    return { error: 'The profile file exists but is not valid YAML, so it was not changed.' };
  }
  if (!isObj(parsed)) return { error: 'The profile file must hold named settings, not a list or a single value, so it was not changed.' };
  return { root, file, source, base: parsed, seeded };
}

export function deepMerge(dst, src) {
  const out = isObj(dst) ? { ...dst } : {};
  for (const [k, v] of Object.entries(src)) out[k] = isObj(v) ? deepMerge(out[k], v) : v;
  return out;
}

// Applies a patch (section -> key -> value) to the profile text, keeping comments. The example person's own values are
// taken out first. Returns { text, before, after }.
export function patchProfile(profile, patch) {
  const start = withoutExample(profile.source, profile.base, { fresh: profile.seeded });
  const merged = deepMerge(start.base, patch);
  const text = patchProfileText(start.source, patch, merged) ?? yaml.dump(merged, { lineWidth: 100, noRefs: true });
  const pick = (doc) => Object.fromEntries(Object.entries(patch).map(([s, keys]) => [s, Object.fromEntries(Object.keys(keys).map((k) => [k, isObj(doc?.[s]) ? doc[s][k] ?? null : null]))]));
  const before = pick(start.base);
  const after = pick(merged);
  if (!profile.seeded && start.removed.length) { // an older profile that still held them: say so on the confirmation page
    before.example_details_removed = start.removed.join('\n');
    after.example_details_removed = '';
  }
  return { text, before, after };
}

// Shared tail of the two profile writers.
export function saveProfilePatch(patch, dryRun) {
  const profile = loadProfile();
  if (profile.error) return { ok: false, error: profile.error };
  const { text, before, after } = patchProfile(profile, patch);
  const changed = text !== profile.source || profile.seeded;
  if (dryRun || !changed) return { ok: true, dryRun: !!dryRun, changed, before, after };
  // The patch is applied again to the text found under the lock, so a change made since the read above is kept.
  const w = writeWithBackup(profile.file, (current) => {
    if (current === null) return text;
    let again;
    try { again = loadYaml(current); } catch { return { error: 'The profile file is not valid YAML, so it was not changed.' }; }
    if (!isObj(again)) return { error: 'The profile file must hold named settings, so it was not changed.' };
    const t = patchProfile({ ...profile, source: current, base: again, seeded: false }, patch).text;
    return t === current ? null : t;
  });
  return w.ok ? { ok: true, changed: !w.unchanged, before, after, backup: w.backup, seeded: profile.seeded } : { ok: false, error: w.error };
}

// ---- Your rules (modes/_custom.md): the shared parts of ui-read rules and ui-write rules-set ----
export const RULES_MAX = 100 * 1024; // characters; a bigger file is refused, never read into a page or overwritten
export const rulesFile = () => join(getJobSearchRoot(), 'modes', '_custom.md');
export const textHash = (text) => createHash('sha256').update(text ?? '', 'utf8').digest('hex');
// null when the text is fine to show and replace, else the plain reason it is not.
export function rulesProblem(text) {
  if (text === null) return null;
  if (text.length > RULES_MAX) return 'The rules file is too big to edit here, so it was not changed.';
  if (text.includes('\u0000') || text.includes('�')) return 'The rules file is not plain text, so it was not changed.';
  return null;
}
