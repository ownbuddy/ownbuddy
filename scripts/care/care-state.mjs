// {DATA}/ui-state/care.json: last good backup, last try, last result, this copy's id, damaged backups. It is never part
// of a backup. Written by rename, so a reader sees the old file or the new one.
import * as nodeFs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const COPY_ID = /^[0-9a-f]{16}$/;
export const careFile = (dataDir) => join(dataDir, 'ui-state', 'care.json');

const text = (v) => typeof v === 'string';
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const time = (v) => text(v) && !Number.isNaN(Date.parse(v));
const day = (v) => text(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && time(`${v}T12:00:00Z`);
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (v, rules) => object(v) && Object.entries(rules).every(([key, ok]) => ok(v[key]));
const FIELDS = {
  next: (v) => has(v, { place: text, kind: text }),
  started: (v) => has(v, { run: text, by: text, at: time }),
  lastTry: day,
  lastGood: (v) => has(v, { at: time, day, name: text, place: text, complete: (c) => typeof c === 'boolean', files: count, bytes: count }),
  lastResult: (v) => has(v, { at: time, by: text }) && (v.ok === true ? has(v, { name: text, complete: (c) => typeof c === 'boolean', files: count, bytes: count }) : v.ok === false && text(v.code)),
  weeklyFailed: (v) => has(v, { at: time, code: text }),
  copyId: (v) => text(v) && COPY_ID.test(v),
  damaged: (v) => Array.isArray(v) && v.every(text),
  restoring: (v) => has(v, { name: text, at: time }),
  lastRestore: (v) => has(v, { at: time, ok: (b) => typeof b === 'boolean' }),
  restoredOn: day,
  placeSince: time, // when another backup place was chosen
};
const NUMBERS = ['missingCount', 'missingFolders', 'links', 'git', 'need', 'free']; // may be left out, never anything else

// A file that was edited or half broken can be good JSON and still hold anything. A field that is not what it should be
// is left out, so nothing that reads it has to look again.
function clean(value) {
  const out = { ...value };
  for (const [key, ok] of Object.entries(FIELDS)) if (key in out && out[key] !== null && !ok(out[key])) delete out[key];
  for (const key of ['lastGood', 'lastResult']) {
    if (!out[key]) continue;
    out[key] = { ...out[key] };
    for (const n of NUMBERS) if (n in out[key] && !count(out[key][n])) delete out[key][n];
  }
  return out;
}

// The saved object, or {} when there is none or it cannot be read.
export function readCare(dataDir, { fs = nodeFs } = {}) {
  try {
    const value = JSON.parse(fs.readFileSync(careFile(dataDir), 'utf8'));
    return object(value) ? clean(value) : {};
  } catch { return {}; }
}

// Adds `patch` to what is saved and returns the whole.
export function writeCare(dataDir, patch, { fs = nodeFs } = {}) {
  const value = { ...readCare(dataDir, { fs }), ...patch };
  const file = careFile(dataDir);
  fs.mkdirSync(join(dataDir, 'ui-state'), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
  return value;
}

// The random id that marks the backups and unfinished folders of this copy. Made once.
export function copyIdOf(dataDir, { fs = nodeFs } = {}) {
  const saved = readCare(dataDir, { fs }).copyId;
  if (COPY_ID.test(saved)) return saved;
  return writeCare(dataDir, { copyId: randomBytes(8).toString('hex') }, { fs }).copyId;
}

const two = (n) => String(n).padStart(2, '0');
export const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; // the local day

// Endings of a weekly backup that are not a failure: the person stopped it, there was nothing to copy, another one ran.
const NO_FAILURE = new Set(['stopped', 'empty', 'busy']);

// Saves how a backup ended. by: 'hand' or 'weekly'. result: of backup(), or { ok: false, code }. A backup that is not
// complete counts for the weekly date, and the weekly failure stays until a complete one. A try that was stopped, had
// nothing to copy or met another one does not take the place of a failure before it: no backup has worked since.
export function recordBackup(dataDir, { by, result, place = '', now = new Date() }) {
  const at = now.toISOString();
  // A clock set back during a backup must not date its end before the press, or "Backup done" is never said.
  const { started, lastResult: before } = readCare(dataDir);
  const pressed = Date.parse(started?.at ?? '') || 0;
  if (!result.ok && NO_FAILURE.has(result.code) && before?.ok === false && !NO_FAILURE.has(before.code)) return writeCare(dataDir, { started: null });
  const patch = { lastResult: { at: new Date(Math.max(now.getTime(), pressed)).toISOString(), by, ...result }, started: null };
  if (result.ok) {
    const { name, complete, files, bytes, links } = result;
    patch.lastGood = { at, day: dayOf(now), name, place, complete, files, bytes, by, ...(links ? { links } : {}) };
    if (complete) patch.weeklyFailed = null;
    else if (by === 'weekly') patch.weeklyFailed = { at, code: 'incomplete' };
  } else if (by === 'weekly' && !NO_FAILURE.has(result.code)) patch.weeklyFailed = { at, code: result.code };
  return writeCare(dataDir, patch);
}
