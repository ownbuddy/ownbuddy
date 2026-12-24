// Privacy: the Claude usage meter reads only the folder the app was given, and tests never give the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get } from './helpers.mjs';
import { usageSection } from '../src/pages/career-settings-usage.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');

test('usageSection without a folder reads nothing and says the numbers are not available', async () => {
  for (const ctx of [undefined, {}, { usageRoot: null }, { usageRoot: '' }]) {
    const h = (await usageSection(ctx)).__html;
    assert.match(h, /not available here/);
    assert.doesNotMatch(h, /Last 5 hours/);
  }
});

test('the Settings page shows the meter only from the usageRoot the app was given', async () => {
  const plain = await startApp();
  const root = mkdtempSync(join(tmpdir(), 'usage-privacy-'));
  mkdirSync(join(root, 'p'), { recursive: true });
  writeFileSync(join(root, 'p', 'a.jsonl'), '');
  const given = await startApp({ usageRoot: root });
  try {
    const a = await get(plain.port, '/career/settings');
    assert.match(a.body, /not available here/);
    const b = await get(given.port, '/career/settings');
    assert.match(b.body, /Last 5 hours/);
    assert.match(b.body, /0 messages/);
  } finally { await plain.close(); await given.close(); rmSync(root, { recursive: true, force: true }); }
});

test('nothing in src imports projectsRoot, and server.mjs is where the real projects folder is named', () => {
  assert.match(readFileSync(join(UI, 'server.mjs'), 'utf8'), /usageRoot: join\(homedir\(\), '\.claude', 'projects'\)/);
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(join(UI, 'src')).filter((x) => x.endsWith('.mjs'))) {
    if (f.endsWith(join('data', 'claude-usage.mjs'))) continue; // the helper itself defines projectsRoot, and nothing imports it
    assert.doesNotMatch(readFileSync(f, 'utf8'), /projectsRoot/, f);
  }
});
