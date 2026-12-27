// Where the backups are (care-wiring.mjs). Without a chosen disk: one place, this computer. With one: the disk and this
// computer, where the safety copies go. { path, key, disk, code }: path is null, with a code, when it cannot be had;
// key is what care.json notes (a disk may be mounted under another path next time).
import { existsSync, readdirSync, realpathSync, statfsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { checkPlace, diskOf, placeOf, resolvePlace } from '../../scripts/care/place.mjs';
import { listBackups, timeOfName } from '../../scripts/care/manifest.mjs';
import { chooseDisk, listDisks } from '../../scripts/care/disks.mjs';
import { readSettings, readSettingsStrict, writeSettings } from './run/claude.mjs';
import { damagedKey } from './care-last.mjs';

const quiet = (fn, or) => { try { return fn(); } catch { return or; } };
const local = () => quiet(() => placeOf({ settings: {} }), null);
// A disk in a form field: its path holds its name, so only a mark of it goes into the page.
export const diskKey = (mount) => createHash('sha256').update(mount).digest('hex').slice(0, 12);

export function createSpots({ rootDir, dataDir, stateDir, version, disks }) {
  const where = () => quiet(() => placeOf({ settings: readSettings(stateDir) }), null);
  async function spots() {
    const path = where();
    if (path) return { main: { path, key: path, disk: null, code: null }, home: null };
    const r = await resolvePlace({ ...disks, settings: quiet(() => readSettings(stateDir), {}) }).catch(() => ({ ok: false, code: 'disk', disk: null }));
    return { main: { path: r.ok ? r.place : null, key: r.disk ? `disk:${r.disk.id}` : null, disk: r.disk, code: r.ok ? null : r.code }, home: local() };
  }
  // The spot of the backup `name` in the place the person pressed on. side: 'disk', 'computer' or none. Without a side
  // a name that is in both places is refused ('moved'): it is never guessed.
  async function spotOf(name, side) {
    const { main, home } = await spots();
    if (!home) return side === 'disk' ? { path: null, key: null, disk: null, code: 'gone' } : main;
    const own = { path: home, key: home, disk: null, code: null };
    if (side) return side === 'disk' ? main : own;
    const has = (path) => !!path && existsSync(join(path, name));
    if (has(main.path) && has(home)) return { path: null, key: null, disk: null, code: 'moved' };
    return has(home) ? own : main;
  }
  // The damaged names noted for one place (care-last.mjs).
  const damagedOf = (care, onDisk) => {
    const all = Array.isArray(care.damaged) ? care.damaged : [];
    return all.map((k) => k.replace(/^disk\//, '')).filter((n, i) => all[i] === damagedKey(n, onDisk));
  };
  const listAt = (path, care, onDisk = false) => listBackups(path, { copyId: care.copyId, version: version(), damaged: damagedOf(care, onDisk) });
  // The list of `main` together with this computer's, newest first, each row saying where: 'disk' or 'computer'.
  async function withHome(list, home, care) { // list.at: where it was read
    const own = await listAt(home, care);
    const made = (r) => (r.summary ? Date.parse(r.summary.made) : timeOfName(r.name));
    // at: the folder that holds the row (health-lines.mjs looks into it).
    const rows = [...list.rows.map((r) => ({ ...r, where: 'disk', at: list.at })), ...own.rows.map((r) => ({ ...r, where: 'computer', at: home }))];
    return { rows: rows.sort((a, b) => made(b) - made(a)), other: list.other + own.other };
  }
  async function placeState(care, spot) {
    const { path } = spot;
    const named = spot.disk ? { disk: { name: spot.disk.name, connected: !!path } } : {};
    if (!path) return { path: null, exists: false, gone: false, problem: spot.code ?? 'disk', ...named };
    const r = await checkPlace({ place: path, dataDir: quiet(() => realpathSync(dataDir), dataDir), rootDir });
    if (r.ok && r.exists && quiet(() => !readdirSync(path), true)) return { path, exists: true, gone: false, problem: spot.disk ? 'disk-refused' : 'unreadable', ...named };
    const problem = r.ok ? (spot.disk && !spot.disk.writable ? 'disk-readonly' : null) : r.code;
    return { path, exists: !!r.exists, gone: r.ok && !r.exists && care.lastGood?.place === spot.key, problem, ...named };
  }

  // While a backup runs the page asks again every few seconds: the folders are read once for that time, not each time.
  let kept = null;
  const all = async (place, home, care, running) => {
    const list = await listed(place, care, running);
    return home ? withHome({ ...list, at: place.path }, home, care) : list;
  };
  async function listed(place, care, running) {
    if (place.problem && place.problem !== 'disk-readonly') return { rows: [], other: 0 }; // a read-only disk can still give files back
    if (running && kept?.path === place.path) return kept.list;
    const list = await listAt(place.path, care, !!place.disk);
    kept = running ? { path: place.path, list } : null;
    return list;
  }

  // What the card "Where backups go" shows. fixed: a test copy whose place is set from outside.
  async function cardPlaces() {
    if (process.env.OWNBUDDY_BACKUP_DIR) return { fixed: true };
    const settings = quiet(() => readSettings(stateDir), {});
    const chosen = diskOf(settings) ?? (settings?.backup?.place ? { id: '', name: '' } : null);
    const all = await listDisks(disks).catch(() => []);
    const mine = all.filter((d) => chosen && d.id === chosen.id && (!chosen.uuid || d.uuid === chosen.uuid)); // two alike: neither is it
    return {
      fixed: false, chosen, free: quiet(() => { const s = statfsSync(homedir()); return s.bavail * s.bsize; }, null),
      disks: all.map((d) => ({ key: diskKey(d.mount), label: d.label, fs: d.fs, writable: d.writable, locked: d.locked, size: d.size, free: d.free, refused: d.refused, chosen: mine.length === 1 && d === mine[0] })),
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

  return { where, spots, spotOf, placeState, all, cardPlaces, choose };
}
