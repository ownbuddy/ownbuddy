// Where the backups are (care-wiring.mjs). Without a chosen disk: one place, this computer. With one: the disk and this
// computer, where the safety copies go. { path, key, disk, code }: path is null, with a code, when it cannot be had;
// key is what care.json notes (a disk may be mounted under another path next time).
import { existsSync, realpathSync, statfsSync } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { checkPlace, diskOf, placeOf, resolvePlace } from '../../scripts/care/place.mjs';
import { listBackups, timeOfName } from '../../scripts/care/manifest.mjs';
import { chooseDisk, listDisks, lookAtDisk, within } from '../../scripts/care/disks.mjs';
import { readSettings, readSettingsStrict, writeSettings } from './run/claude.mjs';
import { damagedKey } from './care-last.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';

const quiet = (fn, or) => { try { return fn(); } catch { return or; } };
const local = () => quiet(() => placeOf({ settings: {} }), null);
// A disk in a form field: its path holds its name, so only a mark of it goes into the page.
export const diskKey = (mount) => createHash('sha256').update(mount).digest('hex').slice(0, 12);

export function createSpots({ rootDir, dataDir, stateDir, version, disks }) {
  // wait: no page waits longer for a disk. keep: for so long one answer serves. The rest goes to listDisks.
  const { wait = 2000, keep = process.env.NODE_TEST_CONTEXT ? 0 : 3000, ...io } = disks;
  const fs = io.fs ?? fsp;
  const asking = { ...io, pending: new Map() }; // pending: the looks under way, by mount (disks.mjs)
  const where = () => quiet(() => placeOf({ settings: readSettings(stateDir) }), null);
  const none = () => ({ rows: [], other: 0 });

  // Everything that reads the chosen disk, in one go: where it is, whether it can be used, and what is on it.
  async function readChosen(settings, copyId) {
    const r = await resolvePlace({ ...asking, settings });
    const key = r.disk ? `disk:${r.disk.id}` : null;
    if (!r.ok) return { main: { path: null, key, disk: r.disk, code: r.code }, state: null, list: none(), found: null };
    const path = r.place;
    const check = await checkPlace({ place: path, dataDir: quiet(() => realpathSync(dataDir), dataDir), rootDir, fs });
    const shut = check.ok && check.exists && await fs.readdir(path).then(() => false, () => true);
    const problem = shut ? 'disk-refused' : check.ok ? (r.disk.writable ? null : 'disk-readonly') : check.code;
    // A read-only disk can still give files back.
    const list = !problem || problem === 'disk-readonly' ? await listBackups(path, { fs, copyId, version: version() }) : none();
    return { main: { path, key, disk: r.disk, code: null }, state: { exists: shut || !!check.exists, ok: check.ok && !shut, problem }, list, found: r.found };
  }
  // One look at a time for each disk. While it has not answered, nothing else is started for it: every asker gets
  // "still looking".
  const views = new Map();
  async function chosenView(settings) {
    const want = diskOf(settings);
    const care = quiet(() => readCare(dataDir), {});
    const at = JSON.stringify(settings.backup.place);
    const key = JSON.stringify([care.lastResult?.at, care.copyId]);
    let view = views.get(at);
    if (!view || (view.done && (view.key !== key || Date.now() - view.at >= keep))) {
      const made = { key, started: Date.now(), done: false };
      made.promise = readChosen(settings, care.copyId).catch(() => ({ main: { path: null, key: null, disk: want, code: 'disk-away' }, state: null, list: none(), found: null }))
        .finally(() => { made.done = true; made.at = Date.now(); });
      views.set(at, view = made);
    }
    return (await within(view, wait)) ?? { main: { path: null, key: want && `disk:${want.id}`, disk: want, code: 'disk-looking' }, state: null, list: none(), found: null };
  }
  const forget = () => { for (const [at, v] of views) if (v.done) views.delete(at); };

  async function spots() {
    const path = where();
    if (path) return { main: { path, key: path, disk: null, code: null }, home: null };
    const settings = quiet(() => readSettings(stateDir), {});
    if (!diskOf(settings)) return { main: { path: null, key: null, disk: null, code: 'disk' }, home: local() };
    const v = await chosenView(settings);
    return { main: { ...v.main, view: v }, home: local() };
  }
  // Before a press works on a disk: the same short look again, as it may have stopped answering since the page loaded.
  const looks = new Map(); // by path; one that has not answered is not asked again
  async function answering(spot) {
    if (!spot.disk || !spot.path) return spot;
    let asked = looks.get(spot.path);
    if (!asked) {
      const promise = lookAtDisk(spot.path, spot.disk.id, { fs }).then(async (r) => (r.ok ? (await fs.readdir(spot.path), '') : r.code))
        .catch(() => 'disk-away').finally(() => looks.delete(spot.path));
      looks.set(spot.path, asked = { started: Date.now(), promise });
    }
    const code = (await within(asked, wait)) ?? 'disk-looking';
    if (!code) return spot;
    forget();
    return { ...spot, path: null, code };
  }
  // null when the place of `side` can be worked on now, else its code.
  async function ready(side) {
    if (side !== 'disk') return null;
    const spot = await spotOf('', side);
    return spot.path ? null : spot.code ?? 'gone';
  }

  // The spot of the backup `name` in the place the person pressed on. side: 'disk', 'computer' or none. Without a side
  // a name that is in both places is refused ('moved'): it is never guessed.
  async function spotOf(name, side) {
    const { main, home } = await spots();
    if (!home) return side === 'disk' ? { path: null, key: null, disk: null, code: 'gone' } : main;
    const own = { path: home, key: home, disk: null, code: null };
    if (side) return side === 'disk' ? answering(main) : own;
    const onDisk = !!main.view?.list.rows.some((r) => r.name === name);
    const here = existsSync(join(home, name));
    if (onDisk && here) return { path: null, key: null, disk: null, code: 'moved' };
    return here ? own : answering(main);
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
    const seen = spot.view?.state;
    let found = seen;
    if (!seen) {
      const r = await checkPlace({ place: path, dataDir: quiet(() => realpathSync(dataDir), dataDir), rootDir });
      const shut = r.ok && r.exists && await fsp.readdir(path).then(() => false, () => true);
      found = { exists: shut || !!r.exists, ok: r.ok && !shut, problem: shut ? 'unreadable' : r.ok ? null : r.code };
    }
    return { path, exists: found.exists, gone: found.ok && !found.exists && care.lastGood?.place === spot.key, problem: found.problem, ...named };
  }

  // While a backup runs the page asks again every few seconds: the folders are read once for that time, not each time.
  let kept = null;
  const all = async (place, home, care, running, spot) => {
    if (!home) return listed(place, care, running);
    const seen = spot.view?.list ?? none();
    const damaged = damagedOf(care, true);
    const rows = seen.rows.map((r) => (damaged.includes(r.name) ? { ...r, state: 'damaged' } : r));
    return withHome({ rows, other: seen.other, at: place.path }, home, care);
  };
  async function listed(place, care, running) {
    if (place.problem) return none();
    if (running && kept?.path === place.path) return kept.list;
    const list = await listAt(place.path, care);
    kept = running ? { path: place.path, list } : null;
    return list;
  }

  // The one look for every disk, when the person pressed for it (or saves a choice).
  const lookAll = () => listDisks({ ...asking, wait }).catch(() => []);

  // What the card "Where backups go" shows. fixed: a test copy whose place is set from outside. Without `look` no disk
  // is read but the chosen one: the others may be asleep, and a Mac may ask for access.
  async function cardPlaces({ look = false } = {}) {
    if (process.env.OWNBUDDY_BACKUP_DIR) return { fixed: true };
    const settings = quiet(() => readSettings(stateDir), {});
    const chosen = diskOf(settings) ?? (settings?.backup?.place ? { id: '', name: '' } : null);
    const seen = diskOf(settings) ? await chosenView(settings) : null;
    const all = look ? await lookAll() : seen?.found ? [{ ...seen.found, label: seen.found.name }] : [];
    const mine = all.filter((d) => chosen && d.id === chosen.id && (!chosen.uuid || d.uuid === chosen.uuid)); // two alike: neither is it
    return {
      fixed: false, chosen, looked: look, waiting: all.waiting ?? 0, searching: seen?.main.code === 'disk-looking',
      free: quiet(io.homeFree ?? (() => { const s = statfsSync(homedir()); return s.bavail * s.bsize; }), null), // homeFree: for tests
      disks: all.map((d) => ({ key: diskKey(d.mount), label: d.label, name: d.name, fs: d.fs, writable: d.writable, locked: d.locked, size: d.size, free: d.free, refused: d.refused, chosen: mine.length === 1 && d === mine[0] })),
    };
  }

  // value: 'computer', 'keep' (the chosen disk, which is away) or a diskKey. Nothing of a backup is moved.
  // { ok: true, to: 'computer'|'disk', was: 'computer'|'disk' } | { ok: false, code: of chooseDisk, 'disk-looking' or 'settings' }
  async function choose(value) {
    try {
      const { backup } = readSettingsStrict(stateDir);
      const was = backup?.place ? 'disk' : 'computer';
      let place = null;
      if (value === 'keep') return { ok: true, to: was, was: 'computer' };
      if (value !== 'computer') {
        const all = await lookAll();
        const disk = all.find((d) => diskKey(d.mount) === value);
        if (!disk) return { ok: false, code: all.waiting ? 'disk-looking' : 'disk-away' };
        const made = await within({ started: Date.now(), promise: chooseDisk(disk.mount, asking) }, wait);
        if (!made?.ok) return made ?? { ok: false, code: 'disk-looking' };
        place = made.place;
      }
      const same = place && backup?.place?.id === place.id;
      writeSettings(stateDir, { backup: { ...(backup && typeof backup === 'object' ? backup : {}), place } });
      forget();
      // Another place: what did not work before is not news, and a weekly backup is due there.
      if (!same && (place || backup?.place)) writeCare(dataDir, { weeklyFailed: null, lastTry: null, placeSince: new Date().toISOString() });
      return { ok: true, to: place ? 'disk' : 'computer', was: same ? 'computer' : was };
    } catch (err) { return { ok: false, code: err?.code === 'SETTINGS_UNREADABLE' ? 'settings' : 'write' }; }
  }

  return { where, spots, spotOf, ready, placeState, all, cardPlaces, choose, forget };
}
