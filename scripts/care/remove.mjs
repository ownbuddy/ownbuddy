// Deletes one backup, only when the person asked. The folder must be in the list of the place under its exact name, a
// real folder on the same disk with no other disk inside. It is renamed to a .ownbuddy-deleting- name first, so a
// delete that is cut short is finished by cleanPlace() at a later start. Links are removed, never followed.
import * as nodeFs from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { OWNER, removeFolder } from './backup.mjs';
import { BACKUP_NAME, SUMMARY, readSummary } from './manifest.mjs';
import { headOf } from './walk.mjs';
import { guardPlace } from './place.mjs';

// Throws when a folder cannot be looked into: then it is not known what a delete would reach.
async function hasMount(dir, dev, fs) {
  for (const name of await fs.readdir(dir)) {
    const st = await fs.lstat(join(dir, name));
    if (st.isDirectory() && (st.dev !== dev || (await hasMount(join(dir, name), dev, fs)))) return true;
  }
  return false;
}

// Which folder it is: the disk, the number of the folder and what its summary says. Kept with a confirm page, so a
// yes deletes what was asked about and not another folder put under the same name. '' when there is none.
export async function identityOf(place, name, { fs = nodeFs } = {}) {
  try {
    const st = await fs.lstat(join(place, name), { bigint: true });
    if (!st.isDirectory()) return '';
    const summary = await headOf(join(place, name, SUMMARY), 1024 * 1024, fs).catch(() => '');
    return `${st.dev}:${st.ino}:${createHash('sha256').update(summary).digest('hex')}`;
  } catch { return ''; }
}

// expect: of identityOf(), when the person was asked.
// { ok: true } | { ok: false, code: 'moved' (no longer the folder asked about), 'gone' (not a backup of the list), 'mounted', 'failed' or
// 'leftover' (no longer a backup of the list, but not all of it could be removed) }
export async function removeBackup(place, name, { copyId = '', version = '', expect, fs = nodeFs, pid = process.pid, host = hostname() } = {}) {
  const no = (code) => ({ ok: false, code });
  try {
    guardPlace(place);
    if (typeof name !== 'string' || !BACKUP_NAME.test(name)) return no('gone');
    const home = await fs.lstat(place);
    if (!home.isDirectory() || !(await fs.readdir(place)).includes(name)) return no('gone');
    const dir = join(place, name);
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || (await readSummary(dir, { fs, version })).state === 'none') return no('gone');
    if (st.dev !== home.dev || (await hasMount(dir, st.dev, fs))) return no('mounted');
    if (expect !== undefined && (!expect || (await identityOf(place, name, { fs })) !== expect)) return no('moved');
    await fs.rm(join(dir, OWNER), { force: true });
    await fs.writeFile(join(dir, OWNER), JSON.stringify({ pid, copyId, host, anytime: true }), { flag: 'wx', mode: 0o600 });
    const going = join(place, `.ownbuddy-deleting-${randomBytes(8).toString('hex')}`);
    await fs.rename(dir, going);
    try { await removeFolder(going, fs); } catch {
      // Out of the list, but not gone: that is said, and the next start or backup there tries again.
      if (await fs.lstat(going).then(() => true, (err) => err?.code !== 'ENOENT')) return no('leftover');
    }
    return { ok: true };
  } catch { return no('failed'); }
}
