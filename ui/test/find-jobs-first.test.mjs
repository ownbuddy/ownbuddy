// What a new person sees here. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render as scanPage } from '../src/pages/career-scan.mjs';
import { render as runPage } from '../src/pages/career-run.mjs';
import { withoutMarkers } from '../src/pages/career-run.mjs';

const TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 7 | 2026-12-22 | Example Shop | Engineer | 4.3/5 | Evaluated | no | [003](reports/003-example-shop-2026-12-22.md) | |
`;

function setup(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'after-score-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  mkdirSync(join(dataDir, 'career', 'data'), { recursive: true });
  mkdirSync(join(dataDir, 'career', 'reports'));
  writeFileSync(join(dataDir, 'career', 'data', 'applications.md'), TRACKER);
  writeFileSync(join(dataDir, 'career', 'reports', '003-example-shop-2026-12-22.md'), '# Evaluation: Example Shop\n');
  return { dataDir, rootDir: join(import.meta.dirname, '..', '..'), csrf: 'x', params: { num: 7 } };
}

test('without a job boards list, Find jobs offers to make one', async (t) => {
  const ctx = { ...setup(t), query: new URLSearchParams() };
  const r = await scanPage(ctx);
  assert.match(r.html ?? r.body.__html, /action="\/career\/do\/portals-start"/);
});

test('a finished job search leads to the jobs, not to raw data', async () => {
  const run = { id: '20261222-133403-61e56e02', kind: 'scan-free', status: 'done', label: 'Free scan' };
  const runs = { get: () => run, events: () => [{ type: 'step', label: 'Using Read: /a/b/cv.md' }], readFile: () => '{"date":"x"}', files: () => [], proposal: () => null };
  const page = ((r) => r.html ?? r.body.__html)(await runPage({ runs, csrf: 'x', params: { runId: run.id } }));
  assert.match(page, /href="\/career\/scan\?tab=free&amp;run=20261222-133403-61e56e02#results"/);
  assert.doesNotMatch(page, /"date"|\{&quot;/);
  assert.match(page, /Reading your CV/);
});

test('the marks Claude writes for the app are not shown on the run page', () => {
  const t = withoutMarkers('Here is the CV.\n<<cv:start>>\n# Mia\n- Used a << b\n<<cv:end>>\n<<cv:seed>>{"title":"Dev"}\n<<report-md>>\nText');
  assert.doesNotMatch(t, /cv:|report-md|"title"/);
  assert.match(t, /# Mia\n- Used a << b/);
});
