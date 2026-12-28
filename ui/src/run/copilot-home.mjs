// Ownbuddy's two kinds of Copilot folder. The stored sign in: ~/Library/Application Support/Ownbuddy/copilot/config.json,
// for this user only and left out of Time Machine; it is copied, never opened. The run folder: one new folder in the temp
// folder for each run or sign in, which holds everything Copilot writes and is removed afterwards. Start Copilot with its
// `work` folder as the working folder: the sweep finds a Copilot that was left running by that. ~/.copilot is never used.
import { chmodSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { ownFolder, realHome } from './codex-home.mjs';
import { isCopilotProgram } from './copilot-find.mjs';
import { askProgram } from './exec.mjs';
import { NO_SPACE, NOT_EXCLUDED, NOT_SAFE } from './providers/copilot-words.mjs';

const FILE = 'config.json';
const NEW = 'config.json.new';
const SETTINGS = JSON.stringify({ storeTokenPlaintext: true, memory: false, autoUpdate: false });
const RUN_NAME = /^ownbuddy-copilot-(\d+)-[A-Za-z0-9]{6}$/;
const OLD_MS = 60 * 60 * 1000;
const NEEDED_BYTES = 1e9; // each run unpacks about 335 MB
// The mark `tmutil addexclusion` puts on a folder. It is written with xattr, because tmutil takes longer than a program may here.
const MARK = 'com.apple.metadata:com_apple_backup_excludeItem';
const MARK_VALUE = Buffer.from('bplist00_\x10\x11com.apple.backupd\x08\0\0\0\0\0\0\x01\x01\0\0\0\0\0\0\0\x01\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x1c', 'latin1').toString('hex');

const storedPath = (home) => join(realHome(home), 'Library', 'Application Support', 'Ownbuddy', 'copilot');
const isThere = (path) => !!lstatSync(path, { throwIfNoEntry: false });
const mine = (s) => !!s && s.uid === process.getuid();

// Makes the folder when needed. Refuses a link anywhere on the way, and another owner.
export function ownCopilotFolder(home) {
  try { return ownFolder(home, 'copilot'); } catch { throw new Error(NOT_SAFE); }
}

// Where the stored sign in lies. Looks only.
export const signInPath = (home) => join(storedPath(home), FILE);

// Is there a sign in? Looks only, makes nothing.
export function hasSignIn(home) {
  try {
    const folder = storedPath(home);
    const s = lstatSync(join(folder, FILE), { throwIfNoEntry: false });
    return realpathSync(folder) === folder && !!s?.isFile() && mine(s);
  } catch { return false; }
}

// Copies a sign in file under a temporary name, 0600, then renames it.
function copyPrivate(from, folder) {
  const half = join(folder, NEW);
  rmSync(half, { recursive: true, force: true });
  copyFileSync(from, half, constants.COPYFILE_EXCL);
  chmodSync(half, 0o600);
  renameSync(half, join(folder, FILE));
}

// Marks the folder to be left out of Time Machine, and asks Time Machine whether it is.
function leaveOutOfBackups(folder, ask) {
  const env = { TMPDIR: tmpdir() };
  let said = '';
  try {
    ask('/usr/bin/xattr', ['-wx', MARK, MARK_VALUE, folder], env);
    said = ask('/usr/bin/tmutil', ['isexcluded', folder], env);
  } catch { /* said stays empty */ }
  if (!said.startsWith('[Excluded]')) throw new Error(NOT_EXCLUDED);
}

// Keeps the sign in that was just made in a run's Copilot folder. platform, ask: tests only.
export function keepSignIn(home, from, { platform = process.platform, ask = askProgram } = {}) {
  const file = join(from, FILE);
  const s = lstatSync(file, { throwIfNoEntry: false });
  if (!s?.isFile() || !mine(s)) throw new Error(NOT_SAFE);
  const folder = ownCopilotFolder(home);
  if (platform === 'darwin') leaveOutOfBackups(folder, ask);
  // A folder with this name would block every later sign in. A sign in is always a file.
  if (lstatSync(join(folder, FILE), { throwIfNoEntry: false })?.isDirectory()) rmSync(join(folder, FILE), { recursive: true, force: true });
  copyPrivate(file, folder);
}

// Removes the stored sign in, and nothing else in its folder. This does not withdraw the permission at GitHub.
export function signOut(home, sweep) {
  if (isThere(storedPath(home))) {
    const folder = ownCopilotFolder(home);
    for (const name of [FILE, NEW]) rmSync(join(folder, name), { recursive: true, force: true });
  }
  sweepRunFolders(sweep);
}

// A new run folder -> { root, home, cache, tmp, work, own }. signInOf: the person's home folder, when the run gets a copy
// of the stored sign in; a new sign in gets none. temp, free: tests only.
export function makeRunFolder({ signInOf, temp = tmpdir(), free = (dir) => { const s = statfsSync(dir); return s.bavail * s.bsize; } } = {}) {
  if (free(temp) < NEEDED_BYTES) throw new Error(NO_SPACE);
  const root = realpathSync(mkdtempSync(join(temp, `ownbuddy-copilot-${process.pid}-`)));
  try {
    const out = { root };
    for (const name of ['home', 'cache', 'tmp', 'work', 'own']) mkdirSync(out[name] = join(root, name), { mode: 0o700 });
    writeFileSync(join(out.home, 'settings.json'), SETTINGS, { mode: 0o600 });
    if (signInOf && hasSignIn(signInOf)) copyPrivate(join(storedPath(signInOf), FILE), out.home);
    return out;
  } catch (e) { removeRunFolder(root); throw e; }
}

// Never throws: what cannot be removed now is tried again at the next sweep.
export function removeRunFolder(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* the next sweep */ }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// lsof ends with 1 also when it printed what was asked for. Throws when it could not be asked at all.
function lsof(ask, args) {
  try { return ask('/usr/sbin/lsof', ['-w', ...args], { TMPDIR: tmpdir(), LC_ALL: 'C' }); } catch (e) {
    if (e.status !== 1) throw e;
    return e.out ?? '';
  }
}

// Ends every Copilot of this user that works in the folder: matched by where it works and by its program's path, never by a
// remembered number.
function endLeftOver(folder, { ask, kill, isProgram }) {
  let pid = 0;
  for (const line of lsof(ask, ['-a', '-u', String(process.getuid()), '-d', 'cwd', '-Fpn']).split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    if (line[0] !== 'n' || pid <= 1 || pid === process.pid || !(line.slice(1) + sep).startsWith(folder + sep)) continue;
    const programs = lsof(ask, ['-a', '-p', String(pid), '-d', 'txt', '-Fn']).split('\n').filter((l) => l[0] === 'n');
    if (!programs.some((l) => isProgram(l.slice(1)))) continue;
    try { kill(pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  }
}

// Removes the run folders that were left behind: of this user, not a link, whose Ownbuddy is gone or which are older than
// one hour. Never throws. The options are for tests only. Call it at start, before each run and every hour.
export function sweepRunFolders({ temp = tmpdir(), now = Date.now(), platform = process.platform, ask = askProgram, kill = (pid, signal) => process.kill(pid, signal), isProgram = isCopilotProgram } = {}) {
  let real;
  let names;
  try { real = realpathSync(temp); names = readdirSync(real); } catch { return; }
  for (const name of names) {
    const m = RUN_NAME.exec(name);
    if (!m) continue;
    try {
      const folder = join(real, name);
      const s = lstatSync(folder);
      if (!s.isDirectory() || !mine(s) || (alive(Number(m[1])) && now - s.mtimeMs <= OLD_MS)) continue;
      if (platform === 'darwin') endLeftOver(folder, { ask, kill, isProgram }); // when this fails the folder stays for now
      removeRunFolder(folder);
    } catch { /* gone, or the next sweep */ }
  }
}
