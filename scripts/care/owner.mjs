// Who is putting the files back. {DATA}/.restore/hold names the server that holds (and the restore program it started),
// and that server touches the file every few seconds. A start must never clear up or swap under another one's feet: two
// servers on one data folder, or a program that outlives a killed server for a moment.
import * as nodeFs from 'node:fs';
import { join } from 'node:path';
import { RESTORE, places, there } from './journal.mjs';

export const BEAT_MS = 5000;
const STALE_MS = 60000; // no touch for this long: the process behind the number is another one by now
const FINISH_STALE_MS = 10 * 60000;

const holdFile = (data) => join(data, RESTORE, 'hold');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const isPid = (n) => Number.isInteger(n) && n > 0;

export function readOwner(dataDir, { fs = nodeFs } = {}) {
  try { const v = JSON.parse(fs.readFileSync(holdFile(dataDir), 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

// Adds to what the hold says. Never makes the hold.
export function noteOwner(dataDir, patch, { fs = nodeFs } = {}) {
  if (!fs.existsSync(holdFile(dataDir))) return false;
  fs.writeFileSync(holdFile(dataDir), JSON.stringify({ ...readOwner(dataDir, { fs }), ...patch }));
  return true;
}

export function ownedElsewhere(dataDir, { now = Date.now, isAlive = alive, pid = process.pid } = {}) {
  let touched;
  try { touched = nodeFs.statSync(holdFile(dataDir)).mtimeMs; } catch { return false; }
  if (Math.abs(now() - touched) > STALE_MS) return false; // a time far ahead is not a sign of life either
  const owner = readOwner(dataDir);
  return [owner.pid, owner.child].some((p) => isPid(p) && p !== pid && isAlive(p));
}

// Only one process finishes at a time. Returns a release function, or null when another one is at it.
export function lockFinish(dataDir, { isAlive = alive, pid = process.pid, now = Date.now } = {}) {
  const p = places(dataDir);
  if (!there(nodeFs, p.root)?.isDirectory()) return () => {};
  const file = join(p.root, 'finishing');
  for (let again = 0; again < 2; again++) {
    try {
      nodeFs.writeFileSync(file, String(pid), { flag: 'wx', mode: 0o600 });
      return () => nodeFs.rmSync(file, { force: true });
    } catch (err) {
      if (err.code !== 'EEXIST') return () => {}; // the folder cannot be written: finishRestore says so
      try {
        const other = Number(nodeFs.readFileSync(file, 'utf8'));
        if (isPid(other) && other !== pid && isAlive(other) && Math.abs(now() - nodeFs.statSync(file).mtimeMs) < FINISH_STALE_MS) return null;
        nodeFs.rmSync(file, { force: true });
      } catch { /* gone meanwhile: try again */ }
    }
  }
  return null;
}
