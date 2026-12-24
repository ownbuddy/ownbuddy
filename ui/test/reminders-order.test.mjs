import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, makeTemp, writeFiles, get } from './helpers.mjs';
import { readReminders } from '../src/data/reminders.mjs';

const MAP = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8');
const MAP_WITH_REMINDERS = `${MAP}\n`.replace('| **people**', '| **reminders** | Does foxtrot things | Input | Output | **Planned** in Phase 2 |\n| **people**');

const FILE = `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| | Undated first | learn | manual | open | |
| 2026-12-20 | Late one | career | manual | open | |
| 2026-12-05 | Early one | letters | manual | open | |
| by 2026-12-12 at the latest | Worded date | people | manual | open | |
| 2026-12-01 | Already finished | career | manual | done | |
| | Undated second | learn | manual | open | |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
| 2026-11-01 | Old done | career | 2026-11-02 | |
| 2026-11-20 | No done date | career | | |
| 2026-11-10 | New done | career | 2026-11-25 | |
`;

async function page(files, rootFiles) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  writeFiles(t.rootDir, rootFiles ?? { 'project/PROJECT-MAP.md': MAP });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { return (await get(app.port, '/reminders')).body; } finally { await app.close(); t.cleanup(); }
}

test('open sorted by Due, undated last in file order, done rows skipped', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': FILE });
    const { open, done } = readReminders(t.dataDir);
    assert.deepEqual(open.map((r) => r.What), ['Early one', 'Worded date', 'Late one', 'Undated first', 'Undated second']);
    assert.deepEqual(done.map((r) => r.What), ['New done', 'Old done', 'No done date']);
  } finally { t.cleanup(); }
});

test('page has no preview notice (Reminders left Preview), then the order', async () => {
  const body = await page({ 'reminders.md': FILE }, { 'project/PROJECT-MAP.md': MAP_WITH_REMINDERS });
  assert.ok(!body.includes('Preview, not tested yet'));
  assert.ok(body.indexOf('<h1>Reminders') < body.indexOf('Early one'));
  assert.ok(body.indexOf('Early one') < body.indexOf('Worded date'));
  assert.ok(body.indexOf('Worded date') < body.indexOf('Late one'));
  assert.ok(body.indexOf('Late one') < body.indexOf('Undated first'));
  assert.ok(body.indexOf('New done') < body.indexOf('Old done'));
  assert.ok(!body.includes('Already finished'));
});

test('page without a map entry has no notice at all', async () => {
  const body = await page({ 'reminders.md': FILE });
  assert.equal(body.split('class="notice"').length - 1, 0);
});

test('a file over 5 MB throws a too-big flag and the page shows the note', async () => {
  const big = FILE + 'x'.repeat(5 * 1024 * 1024 + 1);
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': big });
    const r = readReminders(t.dataDir);
    assert.equal(r.tooBig, 'reminders.md');
    assert.deepEqual(r.open, []);
  } finally { t.cleanup(); }
  const body = await page({ 'reminders.md': big });
  assert.match(body, /too big to show/);
  assert.match(body, /reminders\.md/);
});

test('missing file shows the friendly empty note', async () => {
  const body = await page({});
  assert.match(body, /No reminders file yet/);
});
