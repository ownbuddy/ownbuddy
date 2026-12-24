import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { render } from '../src/pages/home.mjs';
import { ALL_ON, DEFAULT_MODULES } from '../src/modules.mjs';

const REMINDERS = `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-01 | Overdue thing | letters | manual | open | late |
| 2026-12-09 | Today thing | career | manual | open | |
`;
const TRACKER = `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Acme | Dev | 4.0/5 | Interview | | | interview 2026-12-11 |
`;

function home(modules) {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'reminders.md': REMINDERS, 'career/data/applications.md': TRACKER });
  try {
    const ctx = { today: TODAY, dataDir: t.dataDir, rootDir: t.rootDir, projectDir: t.rootDir, hasProject: true, map: null };
    if (modules) ctx.modules = modules;
    return render(ctx).body.__html;
  } finally { t.cleanup(); }
}

test('only career on: Job hunt and Project tiles, no Reminders, Want more line', () => {
  const h = home(DEFAULT_MODULES);
  assert.match(h, /href="\/career"/);
  assert.match(h, /href="\/project"/);
  for (const p of ['/learn', '/letters', '/reminders', '/expenses', '/people']) assert.ok(!h.includes(`href="${p}"`), p);
  assert.ok(!h.includes('<h2>Reminders'));
  assert.ok(!h.includes('Add a reminder'));
  assert.ok(!h.includes('Add an expense'));
  assert.ok(!/reminder/i.test(h.match(/class="briefing">(.*?)<\/p>/s)[1]));
  assert.match(h, /Evaluate a job link/);
  assert.match(h, /Want more\? Turn on other parts in <a href="\/settings">Settings<\/a>\./);
});

test('only reminders on: no interview text, no Evaluate button, Reminders shown', () => {
  const h = home({ ...Object.fromEntries(Object.keys(ALL_ON).map((k) => [k, false])), reminders: true });
  const line = h.match(/class="briefing">(.*?)<\/p>/s)[1];
  assert.ok(!/interview/i.test(line));
  assert.match(h, /2 more in a tab that is off\./); // both reminders belong to tabs that are off
  assert.ok(!h.includes('Evaluate a job link'));
  assert.match(h, /Add a reminder/);
  assert.match(h, /href="\/reminders"/);
  assert.ok(!h.includes('href="/career"'));
});

test('no quick add button left: the bar is not drawn', () => {
  const h = home({ ...Object.fromEntries(Object.keys(ALL_ON).map((k) => [k, false])), learn: true });
  assert.ok(!h.includes('Quick add'));
});

test('all on, or modules missing: everything shows, no Want more line', () => {
  for (const h of [home(ALL_ON), home(null)]) {
    assert.ok(!h.includes('Want more?'));
    assert.match(h, /Add a reminder/);
    assert.match(h, /Add an expense/);
    assert.match(h, /Evaluate a job link/);
    assert.match(h, /href="\/people"/);
  }
});
