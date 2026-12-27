// Only one backup at a time on one data folder, also when two copies of the app use it. Each backup puts its own claim
// file in ui-state and then looks for others: whoever comes second sees the first, so two never go on together.
import * as fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pidAlive } from './backup.mjs';

const CLAIM = /^backup-(\d+)-[0-9a-f]{8}\.lock$/; // .lock: never part of a backup
const STALE = 2 * 60 * 60 * 1000; // a pid can be used again after a restart, so an old claim does not count

function others(dir, own, { isAlive, now }) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return false; }
  return names.some((name) => {
    const pid = Number(CLAIM.exec(name)?.[1]);
    if (!pid || name === own) return false;
    try {
      if (!isAlive(pid)) { fs.rmSync(join(dir, name), { force: true }); return false; }
      return Math.abs(now() - fs.statSync(join(dir, name)).mtimeMs) < STALE; // also after the clock was set back
    } catch { return false; }
  });
}

// Is a backup of this data folder being made?
export const claimed = (dataDir, { isAlive = pidAlive, now = Date.now } = {}) => others(join(dataDir, 'ui-state'), '', { isAlive, now });

// { touch(), release() }, or null when another backup is going on. touch() now and then keeps the claim fresh.
export function takeClaim(dataDir, { pid = process.pid, isAlive = pidAlive, now = Date.now } = {}) {
  const dir = join(dataDir, 'ui-state');
  const name = `backup-${pid}-${randomBytes(4).toString('hex')}.lock`;
  const file = join(dir, name);
  const touch = () => { try { const t = new Date(now()); fs.utimesSync(file, t, t); } catch { /* the copy goes on */ } };
  const release = () => { try { fs.rmSync(file, { force: true }); } catch { /* a dead pid frees it */ } };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  touch();
  if (others(dir, name, { isAlive, now })) { release(); return null; }
  return { touch, release };
}
