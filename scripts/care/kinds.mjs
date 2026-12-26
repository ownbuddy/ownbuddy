// What a backup copies and what it leaves out. Backup and restore ask the same function, so what a backup leaves out, a
// restore leaves as it is. 'copy': in a backup, comes back. 'keep': not in a backup, today's stays. 'drop': thrown away.
// rel is relative to the data folder, with '/' between the parts.

// Names are compared without capitals: on a Mac '.ENV' and '.env' are the same file.
const fold = (s) => s.toUpperCase().toLowerCase();

const SECRET = new Set(['.env', '.job-search.env', '.pii-token-map.json']);
const PARTS = new Set(['node_modules', '.git']);
const STATE_KEEP_DIRS = new Set(['alerts', 'design-cache', 'jobs']); // alerts holds a program that is started
const STATE_KEEP_FILES = new Set(['launcher.pid', 'launcher.log', 'update-check.json', 'update-history.json', 'care.json', 'health.json']);
const TEMP = /\.[0-9a-f]{8}\.tmp$/;

export const HEAD_BYTES = 4096;
// .key is also the ending of Apple Keynote files, so for these two endings the content decides.
export const needsHead = (rel) => /\.(pem|key)$/i.test(rel);

// The run folder rel lies in ('' when none), and whether that run's meta.json says it is not finished.
export function runOf(rel) {
  const p = rel.split('/');
  return p.length > 2 && fold(p[0]) === 'ui-state' && fold(p[1]) === 'runs' ? p[2] : '';
}
export function liveMeta(text) {
  try { return ['queued', 'running'].includes(JSON.parse(text).status); } catch { return false; }
}

// head: the first HEAD_BYTES of the file, for needsHead names. live: rel is the folder of an unfinished run, or inside it.
export function kindOf(rel, { head, live = false } = {}) {
  const parts = rel.split('/').map(fold);
  const name = parts.at(-1);
  if (parts[0] === '.restore' || name === '.ds_store' || parts.some((p) => p.endsWith('.lock'))) return 'drop';
  if (parts[0] === 'ui-state' && TEMP.test(name)) return 'drop';
  if (live) return 'drop';
  if (parts.some((p) => PARTS.has(p))) return 'keep';
  if (SECRET.has(name) || name.startsWith('.env.')) return 'keep';
  if (parts[0] === 'ui-state' && parts.length > 1) {
    if (STATE_KEEP_DIRS.has(parts[1])) return 'keep';
    if (parts.length === 2 && STATE_KEEP_FILES.has(name)) return 'keep';
  }
  if (needsHead(name) && head?.includes('-----BEGIN')) return 'keep';
  return 'copy';
}
