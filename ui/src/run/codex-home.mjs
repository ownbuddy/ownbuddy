// Ownbuddy's own Codex folder, with its own sign in: ~/Library/Application Support/Ownbuddy/codex, open to this user only.
// CODEX_HOME is always set to it. The person's own ~/.codex and CODEX_HOME are never read or written.
// A sign in is made in a new empty folder beside it, which no locked run can write, and only its auth.json is moved in.
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

export const NOT_SAFE = 'The Ownbuddy folder for Codex is a link, or does not belong to you, so Codex was not started.';
const PARTS = ['Library', 'Application Support', 'Ownbuddy', 'codex'];

export function realHome(home) {
  const real = realpathSync(home);
  if (process.env.NODE_TEST_CONTEXT && !real.startsWith(realpathSync(tmpdir()) + sep)) throw new Error('Refusing a Codex folder outside the temp folder while tests run');
  return real;
}

// Makes the folder when needed and returns its real path. Refuses a link anywhere on the way, and another owner.
export function ownFolder(home, name = 'codex') {
  const real = realHome(home);
  let dir = real;
  for (const [i, part] of [...PARTS.slice(0, -1), name].entries()) {
    dir = join(dir, part);
    try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const s = lstatSync(dir);
    if (!s.isDirectory() || (i >= 2 && s.uid !== process.getuid())) throw new Error(NOT_SAFE); // a link is not a folder here
  }
  chmodSync(dir, 0o700);
  return dir;
}

export const signInFolder = (home) => mkdtempSync(join(ownFolder(home), '..', 'signin-'));

// Removes what a sign in left behind when Ownbuddy was closed in the middle of it: only folders made above, and only ones too
// old to be a sign in that is still open in another Ownbuddy. Makes nothing and never throws.
const OLD_MS = 60 * 60 * 1000;
export function clearSignIns(home, now = Date.now()) {
  try {
    const parent = join(realHome(home), ...PARTS.slice(0, -1));
    if (realpathSync(parent) !== parent) return; // a link on the way
    for (const e of readdirSync(parent, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^signin-[A-Za-z0-9]{6}$/.test(e.name)) continue;
      const folder = join(parent, e.name);
      if (now - lstatSync(folder).mtimeMs > OLD_MS) rmSync(folder, { recursive: true, force: true });
    }
  } catch { /* no such folder yet */ }
}

// Is there a sign in? Only looks whether the file is there.
export function hasSignIn(home) {
  try { return !!lstatSync(join(realHome(home), ...PARTS, 'auth.json'), { throwIfNoEntry: false })?.isFile(); } catch { return false; }
}

// Moves the sign in that was just made into the folder. The file is never opened.
export function keepSignIn(home, from) {
  const file = join(from, 'auth.json');
  if (!lstatSync(file).isFile()) throw new Error(NOT_SAFE);
  const to = join(ownFolder(home), 'auth.json');
  // A run could have left a folder with this name, which would block every later sign in. A sign in is always a file.
  if (lstatSync(to, { throwIfNoEntry: false })?.isDirectory()) rmSync(to, { recursive: true, force: true });
  renameSync(file, to);
}
