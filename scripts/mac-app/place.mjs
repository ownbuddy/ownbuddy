// Where the Mac app and its settings live, and what is there now. Reads only: make.mjs does every change.
// OWNBUDDY_MAC_APP_DIR (a folder inside the system's temporary folder) makes a separate test app.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'app');
export const ROOT = resolve(SOURCE_DIR, '..', '..', '..');
const FORMAT = 1;

export const DEADLINE = 3 * 60 * 1000; // the maker stops itself after this
const LOCK_DEAD = DEADLINE + 60 * 1000;

// Is a maker at work? A lock older than the limit is dead whatever its pid says: after a power cut another program can
// have taken the number. A lock with no pid yet (just made, or cut off) counts until then.
export function lockHeld(support) {
  const lock = join(support, 'making');
  try {
    if (Math.abs(Date.now() - statSync(lock).mtimeMs) >= LOCK_DEAD) return false;
  } catch { return false; }
  let pid = 0;
  try { pid = Number(readFileSync(join(lock, 'pid'), 'utf8')); } catch { /* just made, or cut off */ }
  if (!(pid > 0)) return true;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

// The compile flags that are the same on every Mac. The processor is added by the maker.
export const flags = (test) => ['-O', '-swift-version', '5', ...(test ? ['-D', 'OWNBUDDY_TEST'] : [])];
export const MIN_MACOS = '13.0';

// The real path, also when the last parts do not exist yet.
export function realish(path) {
  try { return realpathSync(path); } catch {
    const up = dirname(path);
    return up === path ? path : join(realish(up), basename(path));
  }
}

export function places(env = process.env) {
  const asked = env.OWNBUDDY_MAC_APP_DIR;
  let base; let applications;
  if (asked) {
    const dir = realish(resolve(asked));
    if (!dir.startsWith(realish(tmpdir()) + sep)) throw new Error('OWNBUDDY_MAC_APP_DIR must be a folder inside the temporary folder.');
    applications = join(dir, 'Applications');
    base = join(dir, 'Application Support', 'Ownbuddy');
  } else {
    const home = env.HOME || homedir();
    applications = join(home, 'Applications');
    base = join(home, 'Library', 'Application Support', 'Ownbuddy');
  }
  return {
    test: Boolean(asked), applications, app: join(applications, 'Ownbuddy.app'),
    support: join(base, 'mac-app'), config: join(base, 'mac-app.json'),
    bundleId: asked ? 'io.ownbuddy.app.test' : 'io.ownbuddy.app',
  };
}

// The same for every copy with the same source, so an ordinary update makes nothing new.
export function sourceStamp({ srcDir = SOURCE_DIR, test = false } = {}) {
  const hash = createHash('sha256').update(JSON.stringify([FORMAT, MIN_MACOS, flags(test)]));
  for (const name of readdirSync(srcDir).filter((n) => !n.startsWith('.')).sort()) {
    const content = readFileSync(join(srcDir, name));
    hash.update(`\0${name}\0${content.length}\0`).update(content);
  }
  return hash.digest('hex');
}

const value = (plist, key) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1] ?? '';

// What has the app's name: 'none', 'ours' (a real folder with our identifier) or 'other'. A link is never ours.
export function lookAt(app, bundleId) {
  let found;
  try { found = lstatSync(app); } catch (err) { if (err.code === 'ENOENT') return { kind: 'none' }; throw err; }
  try {
    const file = join(app, 'Contents', 'Info.plist');
    if (found.isDirectory() && lstatSync(join(app, 'Contents')).isDirectory() && lstatSync(file).isFile()) {
      const plist = readFileSync(file, 'utf8');
      if (value(plist, 'CFBundleIdentifier') === bundleId) return { kind: 'ours', stamp: value(plist, 'OwnbuddyStamp') };
    }
  } catch { /* unreadable: not ours */ }
  return { kind: 'other' };
}

export function readConfig(file) {
  try {
    const config = JSON.parse(readFileSync(file, 'utf8'));
    return config && typeof config.folder === 'string' ? config : null;
  } catch { return null; }
}

// state: 'none', 'ready', 'newer', 'other-copy' or 'name-taken'. For Settings and the alerts.
export function status({ env = process.env, folder = ROOT, srcDir = SOURCE_DIR } = {}) {
  const where = places(env);
  const there = lookAt(where.app, where.bundleId);
  if (there.kind === 'none') return { state: 'none', app: where.app };
  if (there.kind === 'other') return { state: 'name-taken', app: where.app };
  const config = readConfig(where.config);
  if (config && existsSync(config.folder) && realish(config.folder) !== realish(folder)) {
    return { state: 'other-copy', app: where.app, folderName: basename(config.folder) };
  }
  return { state: there.stamp === sourceStamp({ srcDir, test: where.test }) ? 'ready' : 'newer', app: where.app };
}
