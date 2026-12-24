// What a new person sees here. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skillGapModel } from '../src/data/skill-gaps.mjs';
import { savedJob } from '../src/pages/career-actions.mjs';
import { plainRole } from '../src/pages/career-application-header.mjs';
import { reportKeywords } from '../src/data/cv-studio-load.mjs';
import { render as applyPage } from '../src/pages/career-apply.mjs';
import { render as studioPage } from '../src/pages/career-cv-studio.mjs';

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

test('too few scored jobs is said as such, never as "no gaps" or "no skills in your CV"', () => {
  const m = skillGapModel({ available: true, data: { error: 'Not enough data: 1/5', current: 1, threshold: 5 } });
  assert.equal(m.available, false);
  assert.equal(m.reason, 'Skill gaps show after 5 scored jobs. You have 1 so far.');
  assert.deepEqual(m.caveats, []);
});

test('the result page opens the saved job by its report, not by the report number', (t) => {
  const ctx = setup(t);
  const entry = { action: 'run-apply', output: '{"ok":true,"num":"003"}' };
  assert.match(String(savedJob(entry, ctx.dataDir)?.__html), /href="\/career\/applications\/7"[^>]*>Open the job/);
  assert.equal(savedJob({ ...entry, output: '{"num":"009"}' }, ctx.dataDir), '');
  assert.equal(savedJob({ ...entry, output: 'not json' }, ctx.dataDir), '');
  assert.equal(savedJob({ ...entry, action: 'status' }, ctx.dataDir), '');
});

test('a job without documents offers to make them where they are missing', async (t) => {
  const ctx = setup(t);
  const text = (r) => r.html ?? r.body.__html;
  const apply = text(await applyPage(ctx));
  assert.match(apply, /Tailor CV with Claude/);
  assert.match(apply, /applications\/7\/cover-draft/);
  assert.match(text(await studioPage(ctx)), /Tailor CV with Claude/);
});

test('a role never shows the settings file it came from', () => {
  assert.equal(plainRole('Senior Engineer (your target in config/profile.yml → target_roles.primary)'), 'Senior Engineer');
  assert.equal(plainRole('Engineer (Python)'), 'Engineer (Python)');
  assert.equal(plainRole('Backend engineering (none of the default AI archetypes apply)'), 'Backend engineering');
  assert.equal(plainRole('Backend Developer (your primary target in the target roles in your profile; none of the default AI archetypes apply)'), 'Backend Developer');
});

test('the coverage check of a report is not read as keywords', () => {
  const k = reportKeywords('## Keywords extracted\n- Python, Django\n\n## Keyword Coverage\n\nNot run, and this run had neither.\n\n## Next\n');
  assert.deepEqual(k, ['Python', 'Django']);
});
