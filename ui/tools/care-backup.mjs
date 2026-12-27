// The program behind a backup run. Where to and why stand in {DATA}/ui-state/care.json (next). It prints numbers and
// fixed codes only, one JSON object a line: { progress } while it copies, { result } at the end.
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, defaultRoot } from '../../scripts/care/backup.mjs';
import { copyIdOf, readCare, recordBackup } from '../../scripts/care/care-state.mjs';
import { takeClaim } from '../../scripts/care/claim.mjs';
import { findDisk } from '../../scripts/care/disks.mjs';

export const BUSY = 3; // exit code: another backup is being made
export const TIME_LIMIT = 6 * 60 * 60 * 1000; // the run is stopped after this long
const pause = (ms) => new Promise((go) => setTimeout(go, ms));

const versionOf = (root) => { try { return readFileSync(join(root, 'version.txt'), 'utf8').trim(); } catch { return ''; } };

// Returns the exit code. more: options of backup(), for tests; disks: of findDisk().
export async function careBackup({ dataDir, out, stopped, wait = pause, clock = Date.now, disks, ...more }) {
  const began = clock();
  // Two that start at the same moment both see each other and both step back. After a short, uneven pause one gets through.
  let claim = takeClaim(dataDir);
  for (let again = 0; !claim && again < 2; again++) { await wait(100 + Math.random() * 500); claim = takeClaim(dataDir); }
  if (!claim) { out({ result: { ok: false, code: 'busy' } }); return BUSY; }
  try {
    const care = readCare(dataDir);
    const { kind, disk } = care.next ?? {};
    let { place } = care.next ?? {};
    // A chosen disk is found now. When it is not there nothing is saved anywhere else.
    const found = disk ? await findDisk(disk, disks) : null;
    if (found?.ok) place = found.place;
    const result = found && !found.ok ? { ok: false, code: found.code } : await backup({
      dataDir, place, kind, disk, copyId: copyIdOf(dataDir), version: versionOf(defaultRoot()), stopped,
      mustExist: kind === 'weekly' && care.lastGood?.place === place, // a folder that went away is told, not made again
      progress: (progress) => { claim.touch(); out({ progress }); }, ...more,
    });
    if (result.code === 'stopped' && !stopped?.()) result.code = 'unfinished'; // nobody asked: the app went away
    // Stopped because it ran out of time: a failure, so a weekly one is told. A minute of slack for the start of this program.
    if (['stopped', 'unfinished'].includes(result.code) && clock() - began >= TIME_LIMIT - 60000) result.code = 'slow';
    recordBackup(dataDir, { by: kind, result, place: disk ? `disk:${disk.id}` : place });
    out({ result });
    return result.ok ? 0 : 1;
  } finally { claim.release(); }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  // Nothing may reach stderr: the text of a system error holds a path.
  process.on('uncaughtException', () => process.exit(1));
  process.on('unhandledRejection', () => process.exit(1));
  process.stdout.on('error', () => {}); // the app went away: the backup ends by itself (parent gone)
  let asked = false;
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { asked = true; }); // Stop: remove the half copy, then end
  const dataDir = process.env.OWNBUDDY_DATA_DIR;
  process.exitCode = dataDir ? await careBackup({ dataDir, out: (line) => process.stdout.write(`${JSON.stringify(line)}\n`), stopped: () => asked }).catch(() => 1) : 1;
}
