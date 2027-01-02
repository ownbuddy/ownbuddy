// The Settings page does not wait for the count of Claude usage: it opens, and the numbers are there on the next view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { usageSection, usageTotals } from '../src/pages/career-settings-usage.mjs';

test('a slow count does not hold the page; the next view has the numbers', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ownbuddy-usage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (let i = 0; i < 200; i += 1) { mkdirSync(join(root, `p${i}`)); writeFileSync(join(root, `p${i}`, 'a.jsonl'), '{}\n'); }
  const first = (await usageSection({ usageRoot: root, usageWaitMs: 0 })).__html;
  assert.match(first, /still counting\. Open this page again/);
  await usageTotals(root);
  assert.match((await usageSection({ usageRoot: root, usageWaitMs: 0 })).__html, /Last 5 hours/);
});
