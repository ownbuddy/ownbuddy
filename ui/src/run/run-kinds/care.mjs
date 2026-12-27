// Run kind "backup": copy all the person's files into a new dated folder (ui/tools/care-backup.mjs, scripts/care).
// build() is the one way in, for the button, the weekly timer and "Try again": it writes where to and why into care.json.
// params.by is 'hand' or 'weekly'. Labels, events and messages hold no file, folder or disk name.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { guardPlace, placeOf } from '../../../../scripts/care/place.mjs';
import { copyIdOf, recordBackup, writeCare } from '../../../../scripts/care/care-state.mjs';
import { claimed } from '../../../../scripts/care/claim.mjs';
import { readSettings } from '../claude.mjs';
import { TIME_LIMIT } from '../../../tools/care-backup.mjs';

export const RUNNING = 'A backup is already running.';
export const HELD = 'Your files are being put back. Wait for that to finish.';
const FAILED = 'The backup did not work. Open Settings, Backups to see why.';

export const held = (dataDir) => existsSync(join(dataDir, '.restore', 'hold'));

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
    const place = placeOf({ settings: readSettings(env.stateDir) });
    if (!place) {
      recordBackup(env.dataDir, { by, result: { ok: false, code: 'disk' } });
      return { error: FAILED };
    }
    copyIdOf(env.dataDir);
    writeCare(env.dataDir, { next: { place, kind: by }, started: { run: env.runId, by, at: new Date().toISOString() }, ...(by === 'hand' && { lastTry: env.today }) }); // weekly: its tick saved the day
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
