// What a restore keeps in {DATA}/.restore and {DATA}/.restore-kept, and the small file steps it is built from. Used by restore.mjs (before the
// restart) and finish.mjs (after it). Every file call goes through `fs`, so a test can stop at any one of them.
//
//   .restore/hold          while it is there, nothing else may write (made and released by the app, scripts/care/hold)
//   .restore/at-<phase>    how far it is. The phase changes by renaming this empty file: one step, needs no space
//   .restore/journal.json  written once, when everything is prepared
//   .restore/new/          the coming data
//   .restore/old/          today's data while it is being swapped
//   .restore-kept/<name>/  today's data of each finished restore. Outside .restore, which releasing the hold removes.
//                          Nothing here ever removes it
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { kindOf, STATE_KEEP_DIRS, STATE_KEEP_FILES } from './kinds.mjs';

export const RESTORE = '.restore';
export const KEPT = '.restore-kept';
export const PHASES = ['preparing', 'staged', 'ready', 'swapping', 'undoing', 'back', 'done'];

export function places(data) {
  const root = join(data, RESTORE);
  const at = (name) => join(root, name);
  return { data, root, hold: at('hold'), journal: at('journal.json'), new: at('new'), old: at('old'), kept: join(data, KEPT), at: (phase) => at(`at-${phase}`) };
}

// The lstat of a path, or null when nothing is there. Any other failure is thrown: "cannot tell" is never "not there".
export function there(fs, path) {
  try { return fs.lstatSync(path, { bigint: true }); } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return null;
    throw err;
  }
}

export function phaseOf(fs, p) {
  return [...PHASES].reverse().find((phase) => there(fs, p.at(phase))) ?? null;
}

// Asks the disk to keep a folder's entries. Some disks cannot, which is not a fault.
export function syncDir(fs, dir) {
  const fd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(fd); } catch (err) { if (!['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(err?.code)) throw err; } finally { fs.closeSync(fd); }
}

export function setPhase(fs, p, from, to) {
  if (from) fs.renameSync(p.at(from), p.at(to));
  else fs.closeSync(fs.openSync(p.at(to), 'wx', 0o600));
  syncDir(fs, p.root);
}

export function writeAtomic(fs, file, text) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    const data = Buffer.from(text);
    for (let at = 0; at < data.length;) at += fs.writeSync(fd, data, at, data.length - at);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

// A Mac lists a name on an exFAT disk in another written form (an umlaut as two letters) and then answers a removal by
// that name with "not there" although it is. Renaming by the listed name works: it goes under a plain name first.
export const plainName = () => `.ownbuddy-going-${randomBytes(6).toString('hex')}`;
function drop(fs, path, folder) {
  const take = (p) => (folder ? fs.rmdirSync(p) : fs.unlinkSync(p));
  try { take(path); } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    if (!there(fs, path)) return;
    const plain = join(dirname(path), plainName());
    fs.renameSync(path, plain);
    take(plain);
  }
}

export const stop = (code) => Object.assign(new Error(code), { code });
// Still the folder that was looked at, at the place it is meant to be: not swapped for a link in between.
export const unmoved = (was, now, real, want) => !!now?.isDirectory() && now.dev === was.dev && now.ino === was.ino && real.normalize('NFC') === want.normalize('NFC');

// Removes a folder of our own making, one entry at a time. A link is removed, never followed, and nothing on another disk
// is touched: it stops before a folder that has another one mounted on it.
export function removeTree(fs, path, dev, want) {
  const st = there(fs, path);
  if (!st) return;
  if (want === undefined) {
    const real = fs.realpathSync(dirname(path));
    want = join(real, basename(path));
    dev = there(fs, real).dev;
  }
  if (st.dev !== dev) throw stop('mounted');
  if (!st.isDirectory()) return drop(fs, path, false);
  try { fs.chmodSync(path, 0o700); } catch { /* if it cannot, the removal says so */ }
  const names = fs.readdirSync(path);
  if (!unmoved(st, there(fs, path), fs.realpathSync(path), want)) throw stop('changed');
  for (const name of names) removeTree(fs, join(path, name), dev, join(want, name));
  drop(fs, path, true);
}

const UTF8 = (raw) => Buffer.from(raw.toString('utf8'), 'utf8').equals(raw);

export const NOISE = /^(\.ds_store|\._.*)$/i; // what a Mac adds to folders by itself

// Removes those from a folder of our own.
export function sweepNoise(fs, dir) {
  if (!there(fs, dir)?.isDirectory()) return;
  for (const name of fs.readdirSync(dir)) if (NOISE.test(name)) removeTree(fs, join(dir, name));
}

// Every entry of the data folder but .restore and .restore-kept, folders before what is in them: { rel, st, name }. Never follows a link
// and never goes into another disk (`other` is set instead). A name that is not UTF-8 is given with `bad`.
export function* entries(fs, data, rel = '', dev = there(fs, data).dev) {
  const names = fs.readdirSync(join(data, rel), { encoding: 'buffer' }).sort(Buffer.compare);
  for (const raw of names) {
    const name = raw.toString('utf8');
    if (!rel && (name === RESTORE || name === KEPT)) continue;
    const child = rel ? `${rel}/${name}` : name;
    if (!UTF8(raw)) { yield { rel: child, name, bad: true }; continue; }
    const st = there(fs, join(data, child));
    if (!st) continue;
    const other = st.isDirectory() && st.dev !== dev;
    const skip = yield { rel: child, name, st, other };
    if (st.isDirectory() && !other && !skip) yield* entries(fs, data, child, dev);
  }
}

// A fingerprint of today's data: path, size and time of every file and link. A change means the restore goes back,
// because it would be lost. Left out: logs; the folder of the restore run itself (`run`), which is written while it
// works; and what in ui-state stays today's and is taken again after the swap, so no change of it is lost.
export function digestOf(fs, data, { run = '' } = {}) {
  const hash = createHash('sha256');
  const own = run ? `ui-state/runs/${run}/` : null;
  for (const e of entries(fs, data)) {
    if (e.bad) { hash.update(`${e.rel}\0bad\n`); continue; }
    if (e.st.isDirectory() || /\.(log|tick)$/i.test(e.rel) || (own && e.rel.startsWith(own))) continue;
    const parts = e.rel.split('/');
    if (parts[0] === 'ui-state' && (STATE_KEEP_FILES.has(parts[1]) || (parts.length > 2 && STATE_KEEP_DIRS.has(parts[1])))) continue;
    if (kindOf(e.rel) === 'drop') continue;
    const what = e.st.isSymbolicLink() ? `link ${fs.readlinkSync(join(data, e.rel))}`
      : e.st.isFile() ? `file ${e.st.size} ${e.st.mtimeNs}` : 'other';
    hash.update(`${e.rel}\0${what}\n`);
  }
  return hash.digest('hex');
}

// A run's folder name, or nothing.
export const runName = (v) => typeof v === 'string' && (v === '' || (/^[\w.-]{1,100}$/.test(v) && v !== '.' && v !== '..'));

// The journal, or null when it cannot be read or is not whole.
export function readJournal(fs, p) {
  try {
    const j = JSON.parse(fs.readFileSync(p.journal, 'utf8'));
    const names = (list) => Array.isArray(list) && list.every((n) => typeof n === 'string' && n && !n.includes('/') && n !== '.' && n !== '..' && n !== RESTORE && n !== KEPT);
    return j && typeof j.id === 'string' && /^[0-9a-f]{16}$/.test(j.id) && typeof j.digest === 'string' && runName(j.run) && names(j.old) && names(j.new) && /^[\d .-]{19}$/.test(j.stamp) ? j : null;
  } catch { return null; }
}
