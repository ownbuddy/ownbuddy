// Run kind "backup": copy all the person's files into a new dated folder (ui/tools/care-backup.mjs, scripts/care).
// build() is the one way in, for the button, the weekly timer and "Try again": it writes where to and why into care.json.
// params.by is 'hand' or 'weekly'. Labels, events and messages hold no file, folder or disk name.
import { diskOf, guardPlace, placeOf } from '../../../../scripts/care/place.mjs';
import { copyIdOf, readCare, recordBackup, writeCare } from '../../../../scripts/care/care-state.mjs';
import { claimed } from '../../../../scripts/care/claim.mjs';
import { readSettings, readSettingsStrict } from '../claude.mjs';
import { TIME_LIMIT } from '../../../tools/care-backup.mjs';
import { held, HELD } from '../hold-state.mjs';

export const RUNNING = 'A backup is already running.';
const FAILED = 'The backup did not work. Open Settings, Backups to see why.';

export const runKind = {
  name: 'backup',
  lane: 'care', // its own lane: no task waits for a backup, and a backup waits for no task
  single: RUNNING, // a second one is refused, not queued
  timeoutMs: TIME_LIMIT,
  build(params, env) {
    const by = params?.by === 'weekly' ? 'weekly' : 'hand';
    guardPlace(env.dataDir); // while tests run, never the real data
    if (held(env.dataDir)) return { error: HELD };
    if (claimed(env.dataDir)) return { error: RUNNING };
    let settings;
    // Where backups go stands in this file: when it cannot be read, nothing is saved anywhere.
    try { settings = readSettingsStrict(env.stateDir); } catch {
      recordBackup(env.dataDir, { by, result: { ok: false, code: 'settings' } });
      return { error: FAILED };
    }
    const place = placeOf({ settings });
    const disk = place ? null : diskOf(settings); // where it is, the program asks
    if (!place && !disk) {
      recordBackup(env.dataDir, { by, result: { ok: false, code: 'disk' } });
      return { error: FAILED };
    }
    copyIdOf(env.dataDir);
    writeCare(env.dataDir, { next: { place: place ?? '', kind: by, ...(disk && { disk }) }, started: { run: env.runId, by, at: new Date().toISOString() }, ...(by === 'hand' && { lastTry: env.today }) }); // weekly: its tick saved the day
    return { program: 'node', key: 'careBackup', args: [], label: 'Backup', writes: 'A new copy of your files in the backup folder. Nothing is changed or removed.', contacts: ['none'] };
  },
  failMessage: (code) => (code === 3 ? RUNNING : FAILED),
  finalize(output) {
    let r = null;
    for (const line of String(output ?? '').split('\n')) {
      try { r = JSON.parse(line).result ?? r; } catch { /* not a full line */ }
    }
    if (!r?.ok) return { error: FAILED };
    const links = Number(r.links) ? ` The files behind ${Number(r.links)} ${r.links === 1 ? 'shortcut' : 'shortcuts'} are not in it.` : '';
    const folders = Number(r.missingFolders) || 0;
    const some = (n, one) => (n ? `${n} ${n === 1 ? one : `${one}s`}` : '');
    const missed = [some(Number(r.missingCount) - folders, 'file'), some(folders, 'folder')].filter(Boolean).join(' and ');
    return { message: `${r.complete ? `Backup done. ${Number(r.files)} files.` : `Backup not complete. ${missed} could not be copied.`}${links}` };
  },
};

// Run kind "restore": check a backup, make the safety copy and build the coming files (ui/tools/care-restore.mjs). What
// to restore stands in care.json (restoring), written by care-wiring.mjs after it took the hold: without the hold it does
// not start, so "Try again" on the Tasks page leads back to the Backups page.
export const restoreKind = {
  name: 'restore',
  lane: 'care',
  single: 'Your files are already being put back.',
  timeoutMs: TIME_LIMIT,
  build(params, env) {
    guardPlace(env.dataDir);
    const { restoring } = readCare(env.dataDir);
    if (!held(env.dataDir) || !restoring || restoring.run) return { error: 'Open Settings, Backups to put your files back.' };
    // Both places are told to the program, as for a backup: it gets a clean environment of its own.
    // The safety copy stays on this computer: an outside disk can be pulled out.
    const place = placeOf({ settings: readSettings(env.stateDir) });
    const safety = placeOf({ settings: {} });
    // For a backup on a disk, care-wiring.mjs has put its place there.
    writeCare(env.dataDir, { restoring: { ...restoring, run: env.runId, ...(place && { place }), ...(safety && { safety }) } });
    return { program: 'node', key: 'careRestore', args: [], label: 'Put files back', writes: 'Your files, from the backup you chose. Your files of today are kept.', contacts: ['none'] };
  },
  failMessage: () => 'Your files were not changed. Open Settings, Backups to see why.',
  finalize(output) {
    let r = null;
    for (const line of String(output ?? '').split('\n')) {
      try { r = JSON.parse(line).result ?? r; } catch { /* not a full line */ }
    }
    return r?.ok ? { message: 'Checked and ready. Ownbuddy restarts now.' } : { error: 'Your files were not changed. Open Settings, Backups to see why.' };
  },
};
