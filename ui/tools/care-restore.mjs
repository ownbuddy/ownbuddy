// The program behind a restore run: checks the backup, makes the safety copy and builds the coming files (scripts/care).
// What to restore stands in {DATA}/ui-state/care.json (restoring). It prints numbers and fixed codes only, one JSON
// object a line. Nothing of today's files is changed here: the app swaps at its next start.
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultRoot } from '../../scripts/care/backup.mjs';
import { copyIdOf, readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { noteOwner } from '../../scripts/care/owner.mjs';
import { prepareRestore } from '../../scripts/care/restore.mjs';

const versionOf = (root) => { try { return readFileSync(join(root, 'version.txt'), 'utf8').trim(); } catch { return ''; } };

// Returns the exit code. more: options of prepareRestore(), for tests.
export async function careRestore({ dataDir, out, stopped, ...more }) {
  const { run, name, incomplete, place, safety: safetyPlace } = readCare(dataDir).restoring ?? {};
  const end = (result) => {
    if (!result.ok) {
      const { damaged = [] } = readCare(dataDir);
      writeCare(dataDir, {
        lastRestore: { at: new Date().toISOString(), ok: false, code: result.code, run, ...(result.why && { why: result.why }), ...(result.need && { need: result.need, free: result.free }) },
        ...(result.code === 'damaged' && !damaged.includes(name) && { damaged: [...damaged, name].slice(-100) }),
      });
    }
    out({ result });
    return result.ok ? 0 : 1;
  };
  if (!run || !name) return end({ ok: false, code: 'failed' });
  noteOwner(dataDir, { child: process.pid }); // a start waits for this program too, should the server go away
  if (!place || !safetyPlace) return end({ ok: false, code: 'disk' });
  const { safety, ...result } = await prepareRestore({
    dataDir, place, safetyPlace, name, incomplete: incomplete === true, runId: run, copyId: copyIdOf(dataDir), version: versionOf(defaultRoot()), stopped,
    progress: (progress) => out({ progress }), ...more,
  });
  // The name of the safety copy, for "Undo restore".
  if (result.ok && safety) writeCare(dataDir, { restoring: { ...readCare(dataDir).restoring, safetyName: safety } });
  return end(result);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  // Nothing may reach stderr: the text of a system error holds a path.
  process.on('uncaughtException', () => process.exit(1));
  process.on('unhandledRejection', () => process.exit(1));
  process.stdout.on('error', () => {});
  // No signal is caught: Stop must end this program at once, and everything it made is cleared by the app or its next start.
  const dataDir = process.env.OWNBUDDY_DATA_DIR;
  process.exitCode = dataDir ? await careRestore({ dataDir, out: (line) => process.stdout.write(`${JSON.stringify(line)}\n`) }).catch(() => 1) : 1;
}
