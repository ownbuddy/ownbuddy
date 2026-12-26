// What a backup copies and what it leaves out. Backup and restore ask the same function, so what a backup leaves out, a
// restore leaves as it is. 'copy': in a backup, comes back. 'keep': not in a backup, today's stays. 'drop': thrown away.
// rel is relative to the data folder, with '/' between the parts.

// Names are compared without capitals: on a Mac '.ENV' and '.env' are the same file.
const fold = (s) => s.toUpperCase().toLowerCase();

// Known password and key files, by name. A copy kept beside one (a.key.bak, token.json~) counts as the same file.
const SECRET = new Set(['.job-search.env', '.pii-token-map.json', '.netrc', '.npmrc', 'auth.json', 'token.json', 'credentials.json', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const ADDED = /(~|\.(bak|old|orig|save|copy|backup|swp|swo|tmp|\d{1,8}))+$/i;
function secretName(name) { // name: folded
  const base = name.replace(ADDED, '');
  return name.startsWith('.env') || base.endsWith('.env') || SECRET.has(name) || SECRET.has(base) || /\.(p8|p12|pfx)$/.test(base);
}
const PARTS = new Set(['node_modules', '.git']);
const STATE_KEEP_DIRS = new Set(['alerts', 'design-cache', 'jobs']); // alerts holds a program that is started
const STATE_KEEP_FILES = new Set(['launcher.pid', 'launcher.log', 'update-check.json', 'update-history.json', 'care.json', 'health.json']);
const TEMP = /\.[0-9a-f]{8}\.tmp$/;

export const HEAD_BYTES = 4096;
// .key is also the ending of Apple Keynote files, so for these two endings the content decides. Only a file that is
// clearly not a key is copied: a Keynote file is a zip. Binary and UTF-16 keys, and text before the first BEGIN, stay.
export const needsHead = (rel) => /\.(pem|key)$/i.test(rel.replace(ADDED, ''));
const notAKey = (head) => head.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' && !head.includes('-----BEGIN');

// The run folder rel lies in ('' when none), and whether that run's meta.json says it is not finished.
export function runOf(rel) {
  const p = rel.split('/');
  return p.length > 2 && fold(p[0]) === 'ui-state' && fold(p[1]) === 'runs' ? p[2] : '';
}
export function liveMeta(text) {
  try { return ['queued', 'running'].includes(JSON.parse(text).status); } catch { return false; }
}

// head: the first HEAD_BYTES of the file, for needsHead names; without it (a list of a backup) the name alone counts. live: rel is the folder of an unfinished run, or inside it.
export function kindOf(rel, { head, live = false } = {}) {
  const parts = rel.split('/').map(fold);
  const name = parts.at(-1);
  if (parts[0] === '.restore' || name === '.ds_store' || parts.some((p) => p.endsWith('.lock'))) return 'drop';
  if (parts[0] === 'ui-state' && TEMP.test(name)) return 'drop';
  if (live) return 'drop';
  if (parts.some((p) => PARTS.has(p))) return 'keep';
  if (parts.some(secretName)) return 'keep';
  if (parts[0] === 'ui-state' && parts.length > 1) {
    if (STATE_KEEP_DIRS.has(parts[1])) return 'keep';
    if (parts.length === 2 && STATE_KEEP_FILES.has(name)) return 'keep';
  }
  if (head !== undefined && needsHead(name) && !notAKey(Buffer.from(head))) return 'keep';
  return 'copy';
}
