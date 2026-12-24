import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, makeTemp, writeFiles, get, TODAY } from './helpers.mjs';
import { groupReminders } from '../src/data/reminders.mjs';

const MAP = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8');

const REMINDERS = `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-01 | Overdue thing | letters | manual | open | late |
| 2026-12-09 | Today thing | career | manual | open | |
| 2026-12-12 | Three day thing | people | manual | open | |
| 2026-12-16 | Seven day thing | people | manual | open | |
| 2026-12-19 | Ten day thing | expenses | manual | open | |
| | Undated thing | learn | manual | open | |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
| 2026-11-30 | Finished thing | career | 2026-11-30 | ok |
`;

async function page(files, path, rootFiles = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP, ...rootFiles });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { return (await get(app.port, path)).body; } finally { await app.close(); t.cleanup(); }
}

test('groupReminders: boundaries at 7 and 8 days', () => {
  const rows = [['2026-12-16'], ['2026-12-17'], ['bad']].map(([d]) => ({ date: /\d/.test(d) ? d : null }));
  const g = groupReminders(rows, TODAY);
  assert.equal(g.soon.length, 1);
  assert.equal(g.later.length, 1);
  assert.equal(g.undated.length, 1);
});

test('Home groups reminders, hides the 10 day one, shows inbox and milestone', async () => {
  const body = await page({ 'reminders.md': REMINDERS }, '/', {
    'project/founder-inbox.md': '# Inbox\n\n## Open\n\n- Approve example.com plan\n\n## Answered\n\n- Old answered item\n',
    'project/status.md': '# Status\n\n## Current milestone\n\n**M9 Example milestone**\n\n## Waiting on founder\n\n- Approve the plan\n',
  });
  for (const s of ['Overdue thing', 'Today thing', 'Three day thing', 'Seven day thing', 'Undated thing',
    'Approve example.com plan', 'M9 Example milestone', 'Approve the plan', 'Built']) {
    assert.ok(body.includes(s), s);
  }
  assert.ok(!body.includes('Ten day thing'));
  assert.ok(!body.includes('Finished thing'));
  assert.ok(!body.includes('Old answered item'));
  assert.ok(body.indexOf('Overdue thing') < body.indexOf('Today thing'));
  assert.ok(body.indexOf('Today thing') < body.indexOf('Three day thing'));
  assert.ok(body.indexOf('Three day thing') < body.indexOf('Undated thing'));
  assert.match(body, /in 3 days/);
  assert.match(body, /8 days ago/);
  assert.match(body, /1 more reminder is due later/);
});

test('Home: inbox "(none)" is empty and missing files give empty states', async () => {
  const a = await page({}, '/', { 'project/founder-inbox.md': '## Open\n\n(none)\n\n## Answered\n' });
  assert.match(a, /Nothing waiting for the founder/);
  assert.match(a, /No reminders file yet/);
  assert.match(a, /No status\.md yet/);
});

test('Reminders page shows open and done lists, and empty states', async () => {
  const body = await page({ 'reminders.md': REMINDERS }, '/reminders');
  for (const s of ['Overdue thing', 'Ten day thing', 'Undated thing', 'Finished thing']) assert.ok(body.includes(s), s);
  const none = await page({}, '/reminders');
  assert.match(none, /No reminders file yet/);
});

test('reminder text is escaped', async () => {
  const body = await page({ 'reminders.md': REMINDERS.replace('Today thing', '<b>x</b>') }, '/reminders');
  assert.ok(!body.includes('<b>x</b>'));
  assert.ok(body.includes('&lt;b&gt;x&lt;/b&gt;'));
});
