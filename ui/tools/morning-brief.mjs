// Writes today's Today card: node ui/tools/morning-brief.mjs --today YYYY-MM-DD. Run by the runs manager
// (kind morning-brief) with OWNBUDDY_DATA_DIR set. Reads only local files. Prints one JSON line.
import { join } from 'node:path';
import { localToday } from '../src/dates.mjs';
import { readModules, isOn } from '../src/modules.mjs';
import { defaultPaths } from '../src/config.mjs';
import { createScriptReads } from '../src/data/script-reads.mjs';
import { readCheckIns, dueForCard } from '../src/data/cadence.mjs';
import { readTracker } from '../src/data/tracker.mjs';
import { loadRuns } from '../src/run/run-support.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { createDecisions, needsYou } from '../src/tasks/tasks.mjs';
import { gather, buildCard, saveCard } from '../src/today/today.mjs';

const dataDir = process.env.OWNBUDDY_DATA_DIR;
const at = process.argv.indexOf('--today');
const today = at > 0 && /^\d{4}-\d{2}-\d{2}$/.test(process.argv[at + 1] ?? '') ? process.argv[at + 1] : localToday();
try {
  if (!dataDir) throw new Error('The data folder is not set, so the card was not written.');
  const stateDir = join(dataDir, 'ui-state');
  const decisions = createDecisions(stateDir).all();
  const needs = loadRuns(stateDir, RUN_KINDS, () => new Date())
    .filter((r) => needsYou(r, decisions))
    .sort((a, b) => String(b.endedAt).localeCompare(String(a.endedAt)))
    .map((r) => ({ label: String(r.label || r.kind).slice(0, 120), at: r.endedAt }));
  const modules = readModules(dataDir);
  const rootDir = defaultPaths().rootDir;
  const checkIns = isOn(modules, 'career') ? await readCheckIns(createScriptReads({ rootDir, dataDir }).followupCadence, readTracker(dataDir)) : null;
  const card = buildCard(gather(dataDir, today, modules, needs, checkIns && dueForCard(checkIns)));
  saveCard(dataDir, card);
  console.log(JSON.stringify({ ok: true, date: card.date, summary: card.summary }));
} catch (e) {
  console.error(String(e?.message || e).split('\n')[0]);
  process.exit(1);
}
