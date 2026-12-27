// Where the backups are (care-wiring.mjs). Without a chosen disk: one place, this computer. With one: the disk and this
// computer, where the safety copies go. { path, key, disk, code }: path is null, with a code, when it cannot be had;
// key is what care.json notes (a disk may be mounted under another path next time).
import { existsSync, statfsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { diskOf, placeOf, resolvePlace } from '../../scripts/care/place.mjs';
import { listBackups, timeOfName } from '../../scripts/care/manifest.mjs';
import { chooseDisk, listDisks } from '../../scripts/care/disks.mjs';
import { readSettings, readSettingsStrict, writeSettings } from './run/claude.mjs';

const quiet = (fn, or) => { try { return fn(); } catch { return or; } };
const local = () => quiet(() => placeOf({ settings: {} }), null);
// A disk in a form field: its path holds its name, so only a mark of it goes into the page.
export const diskKey = (mount) => createHash('sha256').update(mount).digest('hex').slice(0, 12);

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
  async function withHome(list, home, care) { // list.at: where it was read
    const own = await listAt(home, care);
    const made = (r) => (r.summary ? Date.parse(r.summary.made) : timeOfName(r.name));
    // at: the folder that holds the row (health-lines.mjs looks into it).
    const rows = [...list.rows.map((r) => ({ ...r, where: 'disk', at: list.at })), ...own.rows.map((r) => ({ ...r, where: 'computer', at: home }))];
    return { rows: rows.sort((a, b) => made(b) - made(a)), other: list.other + own.other };
  }
  // What the card "Where backups go" shows. fixed: a test copy whose place is set from outside.
  async function cardPlaces() {
    if (process.env.OWNBUDDY_BACKUP_DIR) return { fixed: true };
    const settings = quiet(() => readSettings(stateDir), {});
    const chosen = diskOf(settings) ?? (settings?.backup?.place ? { id: '', name: '' } : null);
    const all = await listDisks(disks).catch(() => []);
    const mine = all.filter((d) => chosen && d.id === chosen.id); // two with one id: neither is it
    return {
      fixed: false, chosen, free: quiet(() => { const s = statfsSync(homedir()); return s.bavail * s.bsize; }, null),
      disks: all.map((d) => ({ key: diskKey(d.mount), label: d.label, fs: d.fs, writable: d.writable, size: d.size, free: d.free, refused: d.refused, chosen: mine.length === 1 && d === mine[0] })),
    };
  }

  // value: 'computer', 'keep' (the chosen disk, which is away) or a diskKey. Nothing of a backup is moved.
  // { ok: true, to: 'computer'|'disk', was: 'computer'|'disk' } | { ok: false, code: of chooseDisk, or 'settings' }
  async function choose(value) {
    try {
      const { backup } = readSettingsStrict(stateDir);
      const was = backup?.place ? 'disk' : 'computer';
      let place = null;
      if (value === 'keep') return { ok: true, to: was, was: 'computer' };
      if (value !== 'computer') {
        const disk = (await listDisks(disks)).find((d) => diskKey(d.mount) === value);
        if (!disk) return { ok: false, code: 'disk-away' };
        const made = await chooseDisk(disk.mount, disks);
        if (!made.ok) return made;
        place = made.place;
      }
      const same = place && backup?.place?.id === place.id;
      writeSettings(stateDir, { backup: { ...(backup && typeof backup === 'object' ? backup : {}), place } });
      return { ok: true, to: place ? 'disk' : 'computer', was: same ? 'computer' : was };
    } catch (err) { return { ok: false, code: err?.code === 'SETTINGS_UNREADABLE' ? 'settings' : 'write' }; }
  }

  return { where, spots, spotOf, listAt, withHome, cardPlaces, choose };
}
