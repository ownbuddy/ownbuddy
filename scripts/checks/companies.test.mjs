// Tests for the tracker company name rule. Run: node --test 'scripts/checks/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadContext } from './context.mjs';
import { COMPANY_STOPLIST, buildCompanies, parseTrackerCompanies } from './rules.mjs';
import { scanDiff } from './scan.mjs';

const TRACKER = `# Applications

| # | Date | Status | Role | Company |
|---|------|--------|------|---------|
| 1 | 2026-01-01 | Applied | Engineer | Acmecorp |
| 2 | 2026-01-02 | Applied | Engineer | Google |
| 3 | 2026-01-03 | Applied | Engineer | Zed |
| 4 | 2026-01-04 | Applied | Engineer | Betaworks |
| 5 | 2026-01-05 | Applied | Engineer | 7ZEHN3° |
`;

const diffOf = (file, text) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -0,0 +1 @@\n+${text}\n`;

// Builds a fake data folder (with or without a tracker) and loads the context from it.
function fakeContext({ tracker = TRACKER, allow } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'companies-'));
  const saved = process.env.OWNBUDDY_DATA_DIR;
  const savedJs = process.env.JOB_SEARCH_DATA_DIR;
  process.env.OWNBUDDY_DATA_DIR = dir;
  delete process.env.JOB_SEARCH_DATA_DIR;
  try {
    mkdirSync(join(dir, 'career', 'data'), { recursive: true });
    if (tracker !== null) writeFileSync(join(dir, 'career', 'data', 'applications.md'), tracker);
    if (allow !== undefined) writeFileSync(join(dir, 'career', 'check-allow-companies.txt'), allow);
    return loadContext(dir);
  } finally {
    if (saved === undefined) delete process.env.OWNBUDDY_DATA_DIR; else process.env.OWNBUDDY_DATA_DIR = saved;
    if (savedJs !== undefined) process.env.JOB_SEARCH_DATA_DIR = savedJs;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the Company column is found by header, wherever it is', () => {
  assert.deepEqual(parseTrackerCompanies(TRACKER), ['Acmecorp', 'Google', 'Zed', 'Betaworks', '7ZEHN3°']);
  assert.deepEqual(parseTrackerCompanies('| Company | Role |\n|---|---|\n| Foocorp | x |\n'), ['Foocorp']);
  assert.deepEqual(parseTrackerCompanies('| Role | Status |\n|---|---|\n| Foocorp | x |\n'), []);
});

test('a commit adding a tracker company is blocked, with file and line', () => {
  const ctx = fakeContext();
  const f = scanDiff(diffOf('docs/spec.md', 'Row 7 Acmecorp rejected'), ctx);
  assert.equal(f.length, 1);
  assert.equal(f[0].file, 'docs/spec.md');
  assert.equal(f[0].line, 1);
  assert.equal(f[0].value, 'Acmecorp');
  assert.equal(scanDiff(diffOf('docs/spec.md', 'with 7ZEHN3° here'), ctx).length, 1);
});

test('matching is whole word and case sensitive', () => {
  const ctx = fakeContext();
  assert.equal(scanDiff(diffOf('a.md', 'Acmecorporation and acmecorp'), ctx).length, 0);
  assert.equal(scanDiff(diffOf('a.md', '(Acmecorp), done'), ctx).length, 1);
});

test('stop-list words, short names and the allow file are not blocked', () => {
  const ctx = fakeContext({ allow: '# founder additions\nBetaworks\n' });
  for (const w of ['Google', 'Zed', 'Betaworks']) assert.equal(scanDiff(diffOf('a.md', `see ${w}`), ctx).length, 0, w);
  assert.ok(['Company', 'Google', 'Amazon', 'Microsoft', 'Apple', 'Meta', 'Ashby', 'Lever', 'Greenhouse', 'Workday', 'Personio', 'Remote', 'Enter', 'LinkedIn', 'Notion', 'Linear', 'Stripe', 'GitHub', 'OpenAI', 'Anthropic'].every((w) => COMPANY_STOPLIST.includes(w)));
  assert.deepEqual(buildCompanies(['Zed', 'Remote', 'Foocorp']).map((c) => c.name), ['Foocorp']);
});

test('no tracker means the rule is skipped silently', () => {
  const ctx = fakeContext({ tracker: null });
  assert.deepEqual(ctx.companies, []);
  assert.equal(scanDiff(diffOf('a.md', 'Acmecorp'), ctx).length, 0);
});

test('upstream job-search files are not scanned for company names', () => {
  const ctx = fakeContext();
  assert.equal(scanDiff(diffOf('job-search/templates/portals.example.yml', 'name: Acmecorp'), ctx).length, 0);
});
