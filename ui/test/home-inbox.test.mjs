import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, makeTemp, writeFiles, get } from './helpers.mjs';

const MAP = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8');

async function home(rootFiles) {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP, ...rootFiles });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { return (await get(app.port, '/')).body; } finally { await app.close(); t.cleanup(); }
}

test('inbox: only unindented -, * and 1. items count; nested bullets do not', async () => {
  const body = await home({
    'project/founder-inbox.md': '## Open\n\n- First item\n  - Nested detail\n* Star item\n1. Numbered item\n    - Deep nested\n\n## Answered\n\n- Old item\n',
  });
  for (const s of ['First item', 'Star item', 'Numbered item']) assert.ok(body.includes(s), s);
  assert.ok(!body.includes('Nested detail'));
  assert.ok(!body.includes('Deep nested'));
  assert.ok(!body.includes('Old item'));
});

test('a too-big status.md shows the note, not a crash', async () => {
  const body = await home({ 'project/status.md': `# Status\n${'x'.repeat(5 * 1024 * 1024 + 10)}` });
  assert.match(body, /too big to show \(over 5 MB\).*status\.md/);
  assert.match(body, /Modules/);
});

test('a too-big founder-inbox.md shows the note', async () => {
  const body = await home({ 'project/founder-inbox.md': `## Open\n${'x'.repeat(5 * 1024 * 1024 + 10)}` });
  assert.match(body, /too big to show \(over 5 MB\).*founder-inbox\.md/);
});

test('a too-big reminders.md shows the too-big note, not "No open reminders"', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP });
  writeFiles(t.dataDir, { 'reminders.md': `# Reminders\n${'x'.repeat(5 * 1024 * 1024 + 10)}` });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const body = (await get(app.port, '/')).body;
    assert.match(body, /too big to show \(over 5 MB\)[^<]*reminders\.md/);
    assert.doesNotMatch(body, /No open reminders/);
    assert.match(body, /Modules/);
  } finally { await app.close(); t.cleanup(); }
});
