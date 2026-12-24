// A tab that is off leaves Home: its bills, reminders and waiting tasks. One quiet line says how many wait there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { get, makeTemp, startApp, writeFiles, TODAY } from './helpers.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { gather, buildCard } from '../src/today/today.mjs';
import { oneLine } from '../src/text.mjs';
import { plainFiles } from '../src/data/plain-files.mjs';

const FILES = {
  'reminders.md': `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-01 | Pay the example bill | expenses | manual | open | |\n| ${TODAY} | Water the plant | other | manual | open | |\n\n## Done\n\n| Due | What | Module | Done on | Note |\n|---|---|---|---|---|\n`,
};
const main = (body) => body.slice(body.indexOf('<main>'), body.indexOf('</main>'));
async function home(modules) {
  const t = makeTemp();
  writeFiles(t.dataDir, FILES);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, modules });
  try { return { home: main((await get(app.port, '/')).body), reminders: (await get(app.port, '/reminders')).body }; }
  finally { await app.close(); t.cleanup(); }
}

test('Expenses off: its bill leaves Home, one quiet line stays, Reminders still lists it', async () => {
  const r = await home({ ...ALL_ON, expenses: false });
  assert.doesNotMatch(r.home, /Pay the example bill/);
  assert.match(r.home, /Water the plant/);
  assert.match(r.home, /1 more in a tab that is off\./);
  assert.match(r.reminders, /Pay the example bill/);
});

test('all on: nothing changes', async () => {
  const r = await home(ALL_ON);
  assert.match(r.home, /Pay the example bill/);
  assert.doesNotMatch(r.home, /tab that is off/);
});

test('the Today card is built without the rows and tasks of a tab that is off', () => {
  const t = makeTemp();
  writeFiles(t.dataDir, FILES);
  const card = buildCard(gather(t.dataDir, TODAY, { ...ALL_ON, expenses: false }, [{ label: 'Sort a receipt', at: null, tab: 'expenses' }]));
  assert.doesNotMatch(JSON.stringify(card), /example bill|Sort a receipt/);
  t.cleanup();
});

test('one line texts lose Markdown marks; screens name no files', () => {
  assert.equal(oneLine('Make **one decision** about `this` *now*'), 'Make one decision about this now');
  assert.equal(oneLine('2 * 3 and a_b'), '2 * 3 and a_b');
  const said = plainFiles('See local:jds/example.md, cv.md and profile.yml.bak');
  assert.doesNotMatch(said, /\.md|\.yml|local:|\.bak/);
});
