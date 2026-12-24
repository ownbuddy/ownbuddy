// One click apply, Task 7: the small hooks in the evaluate and form helper run kinds. Made-up data only. No browser starts here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { runKind as evaluate } from '../src/run/run-kinds/evaluate.mjs';
import { runKind as drive } from '../src/run/run-kinds/apply-drive.mjs';
import { runKind as fill } from '../src/run/run-kinds/apply-fill.mjs';
import { coverPdfFor, answersName } from '../src/run/run-kinds/apply-shared.mjs';

const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const RUN = '20261209-101010-abcdef12';
const RUN2 = '20261209-111111-abcdef34';
const ONE = '20261213-101500-ab12cd34';
const URL1 = 'https://jobs.example.com/apply/123';
const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Evaluated | no | [007](reports/007-example-co-2026-12-01.md) | n |
`;
const argv = (b) => b.args.map((a) => (typeof a === 'string' ? a : a.value));

function setup({ cv = false, cover = false } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  mkdirSync(join(f.dataDir, 'career', 'output'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  if (cv) writeFileSync(join(f.dataDir, 'career', 'output', 'cv-jo-007-example.pdf'), '%PDF-1.4');
  if (cover) writeFileSync(join(f.dataDir, 'career', 'output', 'cover-007-example.pdf'), '%PDF-1.4');
  const stateDir = join(f.dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, answersName('n1')), JSON.stringify({ 'Full name': 'Alex Example' }));
  return { stateDir, env: { dataDir: f.dataDir, jobSearchDir: f.jobSearchDir, stateDir, runId: RUN2 } };
}

test('evaluate: the fetch step passes oneClick and step on to the scoring run', () => {
  const meta = { runId: RUN, params: { url: 'https://example.com/jobs/1', oneClick: ONE, step: 'score', application: 7 }, exitCode: 0 };
  const r = evaluate.finalize('Backend Engineer at Example Co. Made-up text.', meta);
  assert.deepEqual(r.next, { kind: 'evaluate', params: { url: 'https://example.com/jobs/1', postingRun: RUN, application: 7, oneClick: ONE, step: 'score' } });
});

test('evaluate: without oneClick the next run is exactly as before; bad values are dropped', () => {
  const base = { runId: RUN, exitCode: 0 };
  const plain = evaluate.finalize('Text.', { ...base, params: { url: 'https://example.com/jobs/1' } });
  assert.deepEqual(plain.next, { kind: 'evaluate', params: { url: 'https://example.com/jobs/1', postingRun: RUN } });
  const bad = evaluate.finalize('Text.', { ...base, params: { url: 'https://example.com/jobs/1', oneClick: '../x', step: 'a b;c' } });
  assert.deepEqual(bad.next.params, { url: 'https://example.com/jobs/1', postingRun: RUN });
});

test('browserRun: --cover only when a cover PDF exists', () => {
  const none = setup({ cv: true });
  assert.equal(coverPdfFor(none.env, 1), null);
  const a = argv(drive.build({ url: URL1, n: '1' }, none.env));
  assert.ok(a.includes('--cv'));
  assert.ok(!a.includes('--cover'));
  const both = setup({ cv: true, cover: true });
  const b = drive.build({ url: URL1, n: '1' }, both.env);
  const v = argv(b);
  assert.equal(v[v.indexOf('--cover') + 1], coverPdfFor(both.env, 1));
  assert.match(v[v.indexOf('--cover') + 1], /cover-007-example\.pdf$/);
  assert.match(b.label, /answers and CV and cover letter will be typed and uploaded/);
  assert.ok(argv(fill.build({ url: URL1, n: '1' }, both.env)).includes('--cover'));
  assert.equal(coverPdfFor(both.env, 'x'), null);
});

test('drive with loginWait=1 needs no saved answers; fill and plain drive still do', () => {
  const { env: e, stateDir } = setup();
  rmSync(join(stateDir, answersName('n1')));
  assert.match(drive.build({ url: URL1, n: '1' }, e).error, /Save your answers/);
  assert.match(drive.build({ url: URL1, n: '1', loginWait: '0' }, e).error, /Save your answers/);
  assert.match(fill.build({ url: URL1, n: '1', loginWait: '1' }, e).error, /Save your answers/);
  const v = argv(drive.build({ url: URL1, n: '1', loginWait: '1' }, e));
  assert.equal(v[0], 'drive');
  assert.ok(v.includes('--login-wait'));
  assert.equal(v[v.indexOf('--form-out') + 1], join(stateDir, 'runs', RUN2, 'form.json'));
});

test('browserRun: a skipped cover letter passes no --cover even when an old cover PDF exists (L2)', () => {
  const both = setup({ cv: true, cover: true });
  const v = argv(drive.build({ url: URL1, n: '1', noCover: '1' }, both.env));
  assert.ok(v.includes('--cv'));
  assert.ok(!v.includes('--cover'));
  assert.ok(argv(drive.build({ url: URL1, n: '1' }, both.env)).includes('--cover'));
});

test('browserRun: expectHost becomes --expect-host; a bad value is dropped', () => {
  const { env: e } = setup();
  const v = argv(drive.build({ url: URL1, n: '1', expectHost: 'Jobs.Example.com' }, e));
  assert.equal(v[v.indexOf('--expect-host') + 1], 'jobs.example.com');
  assert.ok(!argv(drive.build({ url: URL1, n: '1', expectHost: '--out x' }, e)).includes('--expect-host'));
  assert.ok(!argv(drive.build({ url: URL1, n: '1' }, e)).includes('--expect-host'));
});

test('browserRun: a sign in window gets --approved-file and no answers, CV or cover; names that do not match refuse the start', () => {
  const both = setup({ cv: true, cover: true });
  const v = argv(drive.build({ url: URL1, n: '1', loginWait: '1' }, both.env));
  assert.equal(v[v.indexOf('--approved-file') + 1], join(both.stateDir, 'runs', RUN2, 'approved.json'));
  for (const f of ['--answers', '--cv', '--cover']) assert.ok(!v.includes(f), f);
  assert.match(drive.build({ url: URL1, n: '1', cvName: 'other.pdf' }, both.env).error, /CV file is not the one you checked/);
  assert.match(drive.build({ url: URL1, n: '1', cvName: 'cv-jo-007-example.pdf', coverName: '' }, both.env).error, /cover letter is not the one you checked/);
  assert.ok(drive.build({ url: URL1, n: '1', cvName: 'cv-jo-007-example.pdf', coverName: '', noCover: '1' }, both.env).args);
  assert.ok(drive.build({ url: URL1, n: '1', cvName: 'cv-jo-007-example.pdf', coverName: 'cover-007-example.pdf' }, both.env).args);
});
