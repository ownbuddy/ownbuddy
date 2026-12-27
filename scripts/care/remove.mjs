// Deletes one backup, only when the person asked. The folder must be in the list of the place under its exact name, a
// real folder on the same disk with no other disk inside. It is renamed to a .ownbuddy-deleting- name first, so a
// delete that is cut short is finished by cleanPlace() at a later start. Links are removed, never followed.
import * as nodeFs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { OWNER, removeFolder } from './backup.mjs';
import { BACKUP_NAME, readSummary } from './manifest.mjs';
import { guardPlace } from './place.mjs';

// Throws when a folder cannot be looked into: then it is not known what a delete would reach.
async function hasMount(dir, dev, fs) {
  for (const name of await fs.readdir(dir)) {
    const st = await fs.lstat(join(dir, name));
    if (st.isDirectory() && (st.dev !== dev || (await hasMount(join(dir, name), dev, fs)))) return true;
  }
  return false;
}

// { ok: true } | { ok: false, code: 'gone' (not a backup of the list), 'mounted' or 'failed' }
export async function removeBackup(place, name, { copyId = '', version = '', fs = nodeFs, pid = process.pid, host = hostname() } = {}) {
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
    await fs.rm(join(dir, OWNER), { force: true });
    await fs.writeFile(join(dir, OWNER), JSON.stringify({ pid, copyId, host }), { flag: 'wx', mode: 0o600 });
    const going = join(place, `.ownbuddy-deleting-${randomBytes(8).toString('hex')}`);
    await fs.rename(dir, going);
    try { await removeFolder(going, fs); } catch { /* out of the list already; a later start finishes it */ }
    return { ok: true };
  } catch { return no('failed'); }
}
