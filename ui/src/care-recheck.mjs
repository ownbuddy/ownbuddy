// "Check again" on a damaged row (care-wiring.mjs): the whole backup is read while the app goes on, and what is noted
// about it follows what is found. A large one takes minutes, so no page waits for it.
import { join } from 'node:path';
import { verifyBackup } from '../../scripts/care/manifest.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { damagedKey, findRow } from './care-last.mjs';

// stall: after this long without a step forward the check is given up: a disk may stop answering half way.
export function createRecheck({ dataDir, blocked, backups, spotOf, forget, version, fs, stall = 60_000 }) {
  const stuck = new Set(); // given up, and the read has not come back: no second one is started
  const checks = new Map(); // 'side/name' -> 'running' | what was found; two places can hold one name
  const at = (name, side) => `${side ?? ''}/${name}`;

  function note(name, onDisk, state) {
    if (state !== 'ok' && state !== 'damaged') return;
    const key = damagedKey(name, onDisk);
    const others = (readCare(dataDir).damaged ?? []).filter((n) => n !== key);
    try { writeCare(dataDir, { damaged: state === 'damaged' ? [...others, key].slice(-100) : others }); } catch { /* found again next time */ }
  }

  // 'started', 'busy', 'gone' or a disk code. side: the place pressed on.
  async function recheck(name, side) {
    if (blocked()) return 'busy';
    const { rows } = await backups();
    const row = findRow(rows, name, side);
    const spot = await spotOf(name, row?.where ?? side);
    if (!spot.path) return spot.code ?? 'gone';
    if (!row) return 'gone';
    const key = at(name, row.where);
    if (stuck.has(key)) return 'unread';
    if (checks.get(key) !== 'running') {
      checks.set(key, 'running');
      read(key, join(spot.path, name)).then((state) => {
        note(name, row.where === 'disk', state);
        forget();
        checks.set(key, state);
      });
    }
    return 'started';
  }

  function read(key, dir) {
    let step = Date.now();
    let timer;
    const given = new Promise((ok) => {
      timer = setInterval(() => { if (Date.now() - step >= stall) { stuck.add(key); ok('unread'); } }, Math.ceil(stall / 4));
      timer.unref?.();
    });
    const done = verifyBackup(dir, { fs, version: version(), alive: () => { step = Date.now(); } }).catch(() => 'unread').finally(() => stuck.delete(key));
    return Promise.race([done, given]).finally(() => clearInterval(timer));
  }

  return { recheck, checkState: (name, side) => checks.get(at(name, side)) ?? '' };
}
