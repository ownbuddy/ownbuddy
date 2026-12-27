// "Check again" on a damaged row (care-wiring.mjs): the whole backup is read while the app goes on, and what is noted
// about it follows what is found. A large one takes minutes, so no page waits for it.
import { join } from 'node:path';
import { verifyBackup } from '../../scripts/care/manifest.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { damagedKey, findRow } from './care-last.mjs';

export function createRecheck({ dataDir, blocked, backups, spotOf, forget, version }) {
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
    if (checks.get(key) !== 'running') {
      checks.set(key, 'running');
      verifyBackup(join(spot.path, name), { version: version() }).catch(() => 'unread').then((state) => {
        note(name, row.where === 'disk', state);
        forget();
        checks.set(key, state);
      });
    }
    return 'started';
  }

  return { recheck, checkState: (name, side) => checks.get(at(name, side)) ?? '' };
}
