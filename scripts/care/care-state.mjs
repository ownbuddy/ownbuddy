// {DATA}/ui-state/care.json: last good backup, last try, last result, this copy's id, damaged backups. It is never part
// of a backup. Written by rename, so a reader sees the old file or the new one.
import * as nodeFs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const COPY_ID = /^[0-9a-f]{16}$/;
export const careFile = (dataDir) => join(dataDir, 'ui-state', 'care.json');

// The saved object, or {} when there is none or it cannot be read.
export function readCare(dataDir, { fs = nodeFs } = {}) {
  try {
    const value = JSON.parse(fs.readFileSync(careFile(dataDir), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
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
// complete counts for the weekly date, and the weekly failure stays until a complete one.
export function recordBackup(dataDir, { by, result, place = '', now = new Date() }) {
  const at = now.toISOString();
  const patch = { lastResult: { at, by, ...result }, started: null };
  if (result.ok) {
    const { name, complete, files, bytes } = result;
    patch.lastGood = { at, day: dayOf(now), name, place, complete, files, bytes, by };
    if (complete) patch.weeklyFailed = null;
    else if (by === 'weekly') patch.weeklyFailed = { at, code: 'incomplete' };
  } else if (by === 'weekly' && !NO_FAILURE.has(result.code)) patch.weeklyFailed = { at, code: result.code };
  return writeCare(dataDir, patch);
}
