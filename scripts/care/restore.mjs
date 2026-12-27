// The part of a restore that runs while the app is still up: it checks the backup, saves today's data as a safety copy,
// and builds the coming data in {DATA}/.restore/new. Nothing of today's data is moved or changed here; finish.mjs does
// the swap after the restart. A backup is a file from outside. No result holds a file name or a path.
//
// Order: the app takes the hold (.restore with the file `hold` in it), prepareRestore, readyRestore, then the restart.
// On any failure the app releases the hold, which removes .restore.
import * as nodeFs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { backup, defaultRoot, pidAlive } from './backup.mjs';
import { walk, headOf, somethingToCopy, READ } from './walk.mjs';
import { kindOf, inBackup, needsHead, isCompanyList, hasParserKey, isDocument, HEAD_BYTES } from './kinds.mjs';
import { BACKUP_NAME, FILES, readSummary, checkList, nothingMore, systemError } from './manifest.mjs';
import { checkPlace, guardPlace } from './place.mjs';
import { KEPT, places, there, phaseOf, setPhase, syncDir, writeAtomic, removeTree, sweepNoise, entries, digestOf, runName } from './journal.mjs';
import { settle } from './after.mjs';

const CHUNK = 1024 * 1024;
const MARGIN = 50 * 1024 * 1024;

class Stop extends Error { constructor(code, more = {}) { super(code); this.stop = code; this.more = more; } }
const full = (err) => err?.code === 'ENOSPC' || err?.code === 'EDQUOT';
const fail = (err, other) => ({ ok: false, code: err?.stop ?? (full(err) ? 'full' : other), ...(err?.more ?? {}) });

// The last step before the restart: the next start swaps.
export function readyRestore(dataDir, { fs = nodeFs } = {}) {
  try {
    const p = places(fs.realpathSync(dataDir));
    if (phaseOf(fs, p) !== 'staged') return { ok: false, code: 'state' };
    setPhase(fs, p, 'staged', 'ready');
    return { ok: true };
  } catch (err) { return fail(err, 'write'); }
}

// .restore must be the hold and nothing else: anything more is another restore's, and is not ours to touch.
function onlyTheHold(fs, p) {
  if (!there(fs, p.root)?.isDirectory()) throw new Stop('state');
  sweepNoise(fs, p.root);
  const names = fs.readdirSync(p.root);
  if (!names.includes('hold')) throw new Stop('state');
  if (names.length > 1) throw new Stop('busy');
  if (there(fs, p.kept) && !there(fs, p.kept).isDirectory()) throw new Stop('data');
}

// After a failure: .restore holds the hold alone again.
function tidy(fs, p) {
  const made = [p.new, p.journal, `${p.journal}.tmp`, p.at('preparing'), p.at('staged')];
  for (const path of made) try { removeTree(fs, path); } catch { /* releasing the hold removes it */ }
}

// Reads a normal file (never a link) piece by piece; returns its size and SHA-256. `each` gets every piece.
function readThrough(job, file, each = () => {}) {
  const { fs, buf } = job;
  const fd = fs.openSync(file, READ);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Stop('link');
    const hash = createHash('sha256');
    let size = 0;
    for (;;) {
      job.alive();
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) return { size, h: hash.digest('hex') };
      size += n;
      hash.update(buf.subarray(0, n));
      each(buf.subarray(0, n));
    }
  } finally { fs.closeSync(fd); }
}

// A new file at `to` with the bytes of `from`. The folder must be there and nothing at `to`.
function copyFile(job, from, to) {
  const { fs } = job;
  const fd = fs.openSync(to, 'wx', 0o600);
  try {
    const read = readThrough(job, from, (piece) => { for (let at = 0; at < piece.length;) at += fs.writeSync(fd, piece, at, piece.length - at); });
    fs.fsyncSync(fd);
    return read;
  } finally { fs.closeSync(fd); }
}

// The folder for `parts` under `root`, one level at a time, never through a link or a file.
function folderFor(job, root, parts) {
  let at = root;
  for (const part of parts) {
    at = join(at, part);
    if (job.folders.has(at)) continue;
    const st = there(job.fs, at);
    if (!st) job.fs.mkdirSync(at, 0o700);
    else if (!st.isDirectory()) throw new Stop('clash');
    job.folders.add(at);
  }
  return at;
}

// Every check of the backup, before anything else happens: summary, list, sizes, checksums, nothing missing or extra.
// A disk that fails once is not the backup's fault: said as such, and nothing is noted about the backup.
async function checkBackup(job, options) {
  try { return await checked(job, options); } catch (err) { throw systemError(err) ? new Stop('unread') : err; }
}
async function checked(job, { place, name, version, incomplete }) {
  const { fs } = job;
  if (typeof name !== 'string' || !BACKUP_NAME.test(name)) throw new Stop('gone');
  const dir = join(resolve(place), name);
  if (!there(fs, dir)?.isDirectory() || !there(fs, join(dir, FILES))?.isDirectory()) throw new Stop(there(fs, dir) ? 'damaged' : 'gone');
  const { state, summary } = await readSummary(dir, { fs: fs.promises, version });
  if (state === 'newer') throw new Stop('newer');
  if (state !== 'ok' && state !== 'partial') throw new Stop(state === 'unread' ? 'unread' : 'damaged');
  if (state === 'partial' && !incomplete) throw new Stop('incomplete');
  const list = await checkList(dir, summary, { fs: fs.promises });
  if (!list.ok) throw new Stop(list.code === 'unread' ? 'unread' : 'damaged', { why: list.code });
  if (list.files.length !== summary.files || list.bytes !== summary.bytes) throw new Stop('damaged', { why: 'count' });
  try {
    const more = await nothingMore(dir, list, { fs: fs.promises, alive: job.alive });
    if (more) throw new Stop(more);
    for (const f of list.files) {
      const file = join(dir, FILES, f.p);
      const got = readThrough(job, file);
      if (got.size !== f.s || got.h !== f.h) throw new Stop('sum');
      // .pem and .key: only the content tells a private key, which is never part of a backup.
      if (needsHead(f.p) && !inBackup(kindOf(f.p, { head: await headOf(file, HEAD_BYTES, fs.promises) }))) throw new Stop('kind');
    }
  } catch (err) {
    // Only what our own checks found makes a backup damaged: a disk that fails once is not the backup's fault.
    if (systemError(err)) throw new Stop('unread');
    if (!err?.stop || err.stop === 'stopped') throw err;
    throw new Stop('damaged', { why: err.stop });
  }
  return { dir, list, summary };
}

// The files of the list that are not brought in: programs and what names them.
// The YAML reader of the job scan. Loaded only here: its package may not be installed.
export const scanYaml = async () => (await import('../../job-search/lib/yaml-document.mjs')).loadYaml;
// Why a company list is not put back: 'program' (it names one), 'unread' (it cannot be told), or '' (it is). What is
// judged must be what the list names, which the copy is checked against too: else it changed between two reads.
function listHeld(job, load, dir, f) {
  if (!load || f.s > 5 * 1024 * 1024) return 'unread';
  const pieces = [];
  const got = readThrough(job, join(dir, FILES, f.p), (piece) => pieces.push(Buffer.from(piece)));
  if (got.size !== f.s || got.h !== f.h) throw new Stop('damaged', { why: 'sum' });
  try { return hasParserKey(load(Buffer.concat(pieces).toString('utf8'))) ? 'program' : ''; } catch { return 'unread'; }
}
// A file with the program bit, here today or when it was copied, is one too.
const runs = (st) => !!st && !st.isDirectory() && !st.isSymbolicLink() && (Number(st.mode) & 0o111) !== 0;
// The files of the list that are not brought in: programs and what names them. { held, programs, lists }
async function heldBack(job, yaml, data, dir, files) {
  const held = new Set();
  const programs = [];
  let lists = '';
  let load;
  for (const f of files) {
    if (kindOf(f.p) === 'addon' || (!isDocument(f.p) && (f.x || runs(there(job.fs, join(data, f.p)))))) {
      held.add(f.p);
      programs.push(f.p);
    } else if (isCompanyList(f.p)) {
      load ??= await Promise.resolve().then(yaml).catch(() => null);
      const why = listHeld(job, load, dir, f);
      if (!why) continue;
      held.add(f.p);
      if (lists !== 'program') lists = why;
    }
  }
  return { held, programs, lists };
}

// What of today's data goes into the coming data: files that stay (secrets, key files, add-ons, Ownbuddy's own state), links,
// and files the backup says it could not copy. Returns { items: [{ rel, st, link }], bytes, skipped }.
async function staying(job, data, missing, held) {
  const { fs } = job;
  const missed = missing.map((m) => m.p);
  const wasMissed = (rel) => missed.some((p) => rel === p || rel.startsWith(`${p}/`));
  const items = [];
  let bytes = 0;
  let skipped = 0;
  const walkOn = entries(fs, data);
  for (let step = walkOn.next(), skip = false; !step.done; step = walkOn.next(skip)) {
    job.alive();
    const { rel, st, bad, other } = step.value;
    skip = false;
    if (bad) { skipped++; continue; }
    const head = st.isFile() && needsHead(rel) ? await headOf(join(data, rel), HEAD_BYTES, fs.promises) : undefined;
    const kind = kindOf(rel, { head });
    if (kind === 'drop') { skip = true; continue; }
    if (other) throw new Stop('mounted'); // another disk inside the data folder cannot be moved aside
    if (st.isDirectory()) { // empty folders matter in some of these (a .git folder needs them)
      if (kind === 'keep' || kind === 'addon') items.push({ rel, st, folder: true });
      continue;
    }
    const link = st.isSymbolicLink();
    if (!link && !st.isFile()) { skipped++; continue; }
    const stays = kind === 'keep' || kind === 'addon' || held.has(rel) || (!link && !isDocument(rel) && runs(st));
    if (link || stays || wasMissed(rel)) {
      items.push({ rel, st, link, keep: stays });
      if (!link) bytes += Number(st.size);
    }
  }
  return { items, bytes, skipped };
}

function bringOver(job, data, fresh, items) {
  const { fs } = job;
  let stayed = 0;
  for (const { rel, st, link, keep, folder } of items) {
    if (folder) { folderFor(job, fresh, rel.split('/')); continue; }
    const parts = rel.split('/');
    const to = join(folderFor(job, fresh, parts.slice(0, -1)), parts.at(-1));
    const taken = there(fs, to);
    if (link) { // the link itself; what is behind it is never read or written
      if (taken) throw new Stop('linked');
      fs.symlinkSync(fs.readlinkSync(join(data, rel)), to);
    } else {
      if (taken && !keep) continue; // the backup has it
      if (taken) { if (!taken.isFile()) throw new Stop('clash'); fs.unlinkSync(to); }
      copyFile(job, join(data, rel), to);
      const time = new Date(Number(st.mtimeNs / 1000000n));
      try { fs.utimesSync(to, time, time); fs.chmodSync(to, Number(st.mode) & 0o777); } catch { /* some disks keep neither */ }
    }
    stayed++;
  }
  return stayed;
}

const roomOf = (fs, dir) => { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; } };
const nearest = (fs, dir) => (there(fs, dir) || dirname(dir) === dir ? dir : nearest(fs, dirname(dir)));

// Steps 3 to 8 of the restore. Options:
//   dataDir, place, name     the data folder, the backup place and the backup's folder name in it
//   safetyPlace              where the safety copy goes (this computer); `place` when not given
//   copyId, version          of this copy
//   runId                    the id of the restore run: its folder ui-state/runs/<id> may change meanwhile
//   incomplete               the person ticked that a not complete backup may be used
//   rootDir, fs (node:fs), now, free(dir), pid, isAlive, host, stopped(), progress     as for backup()
// Never throws. Returns
//   { ok: true, safety, files, bytes, stayed, skipped, addons, lists, leftOut, paused }
//     addons: programs of the backup not put back; lists: why the company list was not ('' when it was); leftOut: files
//     too large or unreadable; paused: saved searches came back.   safety: the name of the safety copy, null when there was
//                                                          nothing to copy
//   { ok: false, code, why?, need?, free?, safety? }      'state' (no hold), 'busy', 'data', 'gone', 'damaged' (why), 'newer', 'incomplete',
//       'unread' (could not be read just now), 'nothing' (nothing of it could be put back), 'space', 'full', 'safety' (why: of backup()), 'changed', 'linked', 'clash', 'mounted', 'stopped', 'failed'
export async function prepareRestore({ dataDir, place, safetyPlace = place, name, copyId, version = '', runId = '', incomplete = false,
  rootDir = defaultRoot(), yaml = scanYaml, fs = nodeFs, now = () => new Date(), free, pid = process.pid, isAlive = pidAlive, host, stopped, progress } = {}) {
  const parent = process.ppid;
  const gone = () => process.ppid !== parent || Boolean(stopped?.());
  const job = { fs, buf: Buffer.alloc(CHUNK), folders: new Set(), alive: () => { if (gone()) throw new Stop('stopped'); } };
  let p;
  let started = false;
  let safety = null;
  try {
    guardPlace(dataDir);
    guardPlace(place);
    guardPlace(safetyPlace);
    if (!runName(runId)) return { ok: false, code: 'failed' };
    let data;
    try { data = fs.realpathSync(dataDir); } catch { return { ok: false, code: 'data' }; }
    p = places(data);
    onlyTheHold(fs, p);
    started = true;
    setPhase(fs, p, null, 'preparing');
    const id = randomBytes(8).toString('hex');
    for (const where of [place, safetyPlace]) {
      const ok = await checkPlace({ place: where, dataDir, rootDir, fs: fs.promises });
      if (!ok.ok) throw new Stop(ok.code);
    }
    const before = digestOf(fs, data, { run: runId });
    const { dir, list, summary } = await checkBackup(job, { place, name, version, incomplete });

    // Room: the coming data next to today's, and the safety copy, each on its disk.
    const { held, programs, lists } = await heldBack(job, yaml, data, dir, list.files);
    const brought = list.files.filter((f) => !held.has(f.p));
    const stay = await staying(job, data, summary.missing, held);
    let today = 0;
    for await (const item of walk(data, { fs: fs.promises })) if (item.type === 'file') today += item.size;
    const safetyDisk = nearest(fs, resolve(safetyPlace));
    const oneDisk = there(fs, safetyDisk).dev === there(fs, data).dev;
    const coming = list.bytes + stay.bytes + MARGIN;
    for (const [disk, need] of oneDisk ? [[data, coming + today]] : [[data, coming], [safetyDisk, today + MARGIN]]) {
      const room = await (free ? free(disk) : roomOf(fs, disk));
      if (room < need) throw new Stop('space', { need, free: room });
    }

    // With nothing of the person's here there is nothing to keep safe: the app's own files get no safety copy.
    const own = await somethingToCopy(data, { fs: fs.promises });
    const saved = !own ? { ok: false, code: 'empty' } : await backup({ dataDir: data, place: safetyPlace, copyId, kind: 'safety', version, durable: true, rootDir,
      fs: fs.promises, now, free, pid, isAlive, host, stopped: gone, progress });
    if (saved.ok) safety = saved.name;
    if (saved.ok ? !saved.complete : saved.code !== 'empty') throw new Stop('safety', { why: saved.ok ? 'incomplete' : saved.code });

    fs.mkdirSync(p.new, 0o700);
    for (const folder of list.folders) if (kindOf(folder) !== 'addon') folderFor(job, p.new, folder.split('/'));
    for (const f of brought) {
      const parts = f.p.split('/');
      const to = join(folderFor(job, p.new, parts.slice(0, -1)), parts.at(-1));
      try { copyFile(job, join(dir, FILES, f.p), to); } catch (err) {
        if (err?.code === 'EEXIST') throw new Stop('damaged', { why: 'twice' }); // two names this disk sees as one
        throw err;
      }
      const got = readThrough(job, to); // the copy, not the source
      if (got.size !== f.s || got.h !== f.h) throw new Stop('damaged', { why: 'sum' });
      // A private key is told by its content: judged again on the copy that would be put back.
      if (needsHead(f.p) && !inBackup(kindOf(f.p, { head: await headOf(to, HEAD_BYTES, fs.promises) }))) throw new Stop('damaged', { why: 'kind' });
      const time = new Date(f.m);
      try { fs.utimesSync(to, time, time); } catch { /* some disks keep no times */ }
    }
    const stayed = bringOver(job, data, p.new, stay.items);
    const dropped = [];
    const leftOut = settle(fs, data, p.new, dropped);
    const skipped = stay.skipped + leftOut;
    const came = (rel) => !!there(fs, join(p.new, ...rel.split('/')));
    // Never a success that put nothing back.
    if (!brought.some((f) => !/^ui-state\//i.test(f.p) && came(f.p))) throw new Stop('nothing');
    const missing = summary.missingCount ?? 0;
    const told = { addons: programs.length, lists, leftOut, missing, paused: came('career/data/scheduled-jobs.json') };
    // Which files, for the result page. Kept in the journal and care.json only: nothing printed holds a name.
    const some = (list) => list.slice(0, 10);
    const named = { addons: some(programs), leftOut: some(dropped), missing: some(summary.missing.map((m) => m.p)) };
    for (const folder of job.folders) if (there(fs, folder)) syncDir(fs, folder);
    syncDir(fs, p.new);

    if (digestOf(fs, data, { run: runId }) !== before) throw new Stop('changed');
    const old = fs.readdirSync(data).filter((n) => n !== '.restore' && n !== KEPT && kindOf(n) !== 'drop');
    const d = now();
    const two = (n) => String(n).padStart(2, '0');
    writeAtomic(fs, p.journal, JSON.stringify({ id, name, run: runId, digest: before, old, new: fs.readdirSync(p.new), stayed, skipped, ...told, named,
      stamp: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}` }));
    setPhase(fs, p, 'preparing', 'staged');
    return { ok: true, safety, files: brought.length, bytes: list.bytes, stayed, skipped, ...told };
  } catch (err) {
    if (started) tidy(fs, p);
    return { ...fail(err, 'failed'), ...(safety ? { safety } : {}) };
  }
}
