// Where backups go, and the places that are refused.
import * as nodeFs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

export const PLACE_NAME = 'Ownbuddy Backups';

// The real path of a folder that may not exist yet: links are resolved as far as it exists.
function realSoFar(path) {
  const rest = [];
  for (let at = resolve(path); ; at = dirname(at)) {
    try { return join(realpathSync(at), ...rest); } catch { if (at === dirname(at)) return resolve(path); }
    rest.unshift(basename(at));
  }
}

// While tests run, only a place under the real temp folder (the same rule as guardDataFolder for data).
export function guardPlace(place, env = process.env) {
  if (!env.NODE_TEST_CONTEXT && !process.env.NODE_TEST_CONTEXT) return;
  if (!(realSoFar(place) + sep).startsWith(realSoFar(tmpdir()) + sep)) throw new Error('Refusing to use a backup place outside the temp folder while tests run');
}

// OWNBUDDY_BACKUP_DIR (test copies), else <home>/Ownbuddy Backups. Null when a disk was chosen: disks are not read yet,
// and nothing is saved anywhere else instead.
export function placeOf({ home = homedir(), env = process.env, settings } = {}) {
  let place;
  if (env.OWNBUDDY_BACKUP_DIR) place = env.OWNBUDDY_BACKUP_DIR;
  else if (settings?.backup?.place) return null;
  else place = join(home, PLACE_NAME);
  guardPlace(place, env);
  return place;
}

const id = (st) => `${st.dev}:${st.ino}`;
// Is `inner` the folder `outer` or somewhere in it? Folders are compared by disk and number, so capitals, accent forms
// and links cannot hide it.
async function within(inner, outer, fs) {
  let want;
  try { want = id(await fs.stat(outer, { bigint: true })); } catch { return false; }
  for (let at = inner; ; at = dirname(at)) {
    try { if (id(await fs.stat(at, { bigint: true })) === want) return true; } catch { /* not there yet */ }
    if (at === dirname(at)) return false;
  }
}

// { ok: true, exists } or { ok: false, code }: 'relative', 'link', 'file', 'unreadable', 'data' (no data folder),
// 'inside-data', 'data-inside' or 'inside-app' (rootDir: the Ownbuddy folder must never hold a copy of personal files).
export async function checkPlace({ place, dataDir, rootDir, fs = nodeFs }) {
  const no = (code) => ({ ok: false, code });
  if (typeof place !== 'string' || !isAbsolute(place)) return no('relative');
  let exists = true;
  try {
    const st = await fs.lstat(resolve(place)); // resolve drops a last '/', which would follow a link
    if (st.isSymbolicLink()) return no('link');
    if (!st.isDirectory()) return no('file');
  } catch (err) {
    if (err?.code === 'ENOTDIR') return no('file');
    if (err?.code !== 'ENOENT') return no('unreadable');
    exists = false;
  }
  try { await fs.stat(dataDir); } catch { return no('data'); }
  const real = realSoFar(place);
  const data = realSoFar(dataDir);
  if (await within(real, data, fs)) return no('inside-data');
  if (await within(data, real, fs)) return no('data-inside');
  if (rootDir && await within(real, realSoFar(rootDir), fs)) return no('inside-app');
  return { ok: true, exists };
}
