// Where the backups are (care-wiring.mjs). Without a chosen disk: one place, this computer. With one: the disk and this
// computer, where the safety copies go. { path, key, disk, code }: path is null, with a code, when it cannot be had;
// key is what care.json notes (a disk may be mounted under another path next time).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { placeOf, resolvePlace } from '../../scripts/care/place.mjs';
import { listBackups, timeOfName } from '../../scripts/care/manifest.mjs';
import { readSettings } from './run/claude.mjs';

const quiet = (fn, or) => { try { return fn(); } catch { return or; } };
const local = () => quiet(() => placeOf({ settings: {} }), null);

export function createSpots({ stateDir, version, disks }) {
  const where = () => quiet(() => placeOf({ settings: readSettings(stateDir) }), null);
  async function spots() {
    const path = where();
    if (path) return { main: { path, key: path, disk: null, code: null }, home: null };
    const r = await resolvePlace({ ...disks, settings: quiet(() => readSettings(stateDir), {}) }).catch(() => ({ ok: false, code: 'disk', disk: null }));
    return { main: { path: r.ok ? r.place : null, key: r.disk ? `disk:${r.disk.id}` : null, disk: r.disk, code: r.ok ? null : r.code }, home: local() };
  }
  // The spot that holds the backup `name`: the chosen one first.
  async function spotOf(name) {
    const { main, home } = await spots();
    const has = (path) => !!path && existsSync(join(path, name));
    if (!home || has(main.path)) return main;
    return has(home) ? { path: home, key: home, disk: null, code: null } : main;
  }
  const listAt = (path, care) => listBackups(path, { copyId: care.copyId, version: version(), damaged: Array.isArray(care.damaged) ? care.damaged : [] });
  // The list of `main` together with this computer's, newest first, each row saying where: 'disk' or 'computer'.
  async function withHome(list, home, care) {
    const own = await listAt(home, care);
    const made = (r) => (r.summary ? Date.parse(r.summary.made) : timeOfName(r.name));
    const rows = [...list.rows.map((r) => ({ ...r, where: 'disk' })), ...own.rows.map((r) => ({ ...r, where: 'computer' }))];
    return { rows: rows.sort((a, b) => made(b) - made(a)), other: list.other + own.other };
  }
  return { where, spots, spotOf, listAt, withHome };
}
