// What a new person sees here. Made-up data only.
import { LANGS } from '../src/run/run-kinds/notes-transcribe.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDoctor } from '../src/data/setup.mjs';
import { LANGUAGES } from '../src/actions/notes.mjs';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { todayCard } from '../src/pages/today-card.mjs';
import { buildCard, saveCard } from '../src/today/today.mjs';
import { ALL_ON } from '../src/modules.mjs';

test('the setup check leaves out the note about other command line tools', () => {
  const s = summarizeDoctor({ warnings: ['Playwright MCP check skipped for CLI: copilot', 'Something real'] });
  assert.deepEqual(s.warnings, ['Something real']);
});

test('the form and the recording job know the same languages', () => {
  assert.deepEqual([...LANGS].sort(), Object.keys(LANGUAGES).sort());
});

test("Home: a reminder added after the morning card was written shows in today's card", () => {
  const t = makeTemp();
  try {
    saveCard(t.dataDir, buildCard({ today: TODAY, overdue: [], dueToday: [], upcoming: [], interviews: [], followUps: [], needs: [], reminders: true, career: true }));
    writeFiles(t.dataDir, { 'reminders.md': `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| ${TODAY} | Call the landlord | other | manual | open | |\n` });
    const h = todayCard({ today: TODAY, dataDir: t.dataDir, csrf: 'tok', runs: { list: () => [] } }, { modules: ALL_ON, live: '' }).__html;
    assert.match(h, /Call the landlord/);
    assert.doesNotMatch(h, /Nothing needs you today/);
  } finally { t.cleanup(); }
});
