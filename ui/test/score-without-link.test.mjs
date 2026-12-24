// Scoring a job from its text only (an email, a PDF, a recruiter message): no link anywhere. Made-up data, fake Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { actions } from '../src/actions/ai-app.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { quickEvaluateForm } from '../src/pages/career-ai-forms.mjs';
import { render as applicationPage } from '../src/pages/career-application.mjs';
import { render as applyPage } from '../src/pages/career-apply.mjs';
import { render as helperPage } from '../src/pages/career-apply-helper.mjs';
import { render as listPage } from '../src/pages/career-applications.mjs';
import { render as comparePage } from '../src/pages/career-compare.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const RUN = '20261222-101500-0123abcd';
const POSTING = 'Example Co is looking for a Backend Engineer. Made-up text.';
const report = (url) => `# Evaluation: Example Co — Backend Engineer

**Score:** 4.2/5 | **URL:** ${url} | **Legitimacy:** Unclear

## Machine Summary

\`\`\`yaml
company: Example Co
role: Backend Engineer
score: 4.2
\`\`\`
`;
const fields = (o) => new URLSearchParams(o);

test('the box asks for a link or the text, and shows the text box openly', () => {
  const s = String(quickEvaluateForm({ csrf: 'x' }).__html);
  assert.doesNotMatch(s, /<details|required/);
  assert.match(s, /name="posting"/);
});

test('text alone is enough; neither, or a broken link, gets a plain sentence', () => {
  const a = actions['ai-evaluate'];
  assert.deepEqual(a.validate(fields({ url: '', posting: POSTING })), { args: { posting: POSTING } });
  assert.match(a.validate(fields({ url: '', posting: ' ' })).error, /link of the job posting, or the text/);
  assert.match(a.validate(fields({ url: 'javascript:alert(1)', posting: POSTING })).error, /not a web link/);
  const plan = a.plan({ posting: POSTING }, { dataDir: '/nowhere' });
  assert.match(plan.rows[0], /No link saved/);
  assert.deepEqual(plan.run.params, { posting: POSTING });
});

test('the run reads the pasted text, and a link in the answer is not kept', () => {
  const k = RUN_KINDS.evaluate;
  const b = k.build({ posting: POSTING }, { today: '2026-12-22' });
  assert.equal(b.program, 'claude');
  assert.match(b.prompt, /Posting link: none/);
  assert.ok(k.build({}, {}).error);
  const out = `<<report-md>>\n${report('https://made-up.example/invented')}<</report-md>>\nVERDICT: 4.2/5 — made up`;
  const r = k.finalize(out, { runId: RUN, params: { posting: POSTING }, today: '2026-12-22', exitCode: 0 });
  const saved = JSON.parse(r.artifacts['evaluation.json']);
  assert.equal(saved.url, '');
  assert.equal(saved.posting, POSTING);
  assert.match(saved.markdown, /\*\*URL:\*\* N\/A \(no link saved\) \| \*\*Legitimacy/);
  assert.doesNotMatch(saved.markdown, /invented/);
});

test('saving: two jobs without a link stay two rows, the same text stays one, and every page opens', async (t) => {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'no-link-')));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const career = join(dataDir, 'career');
  for (const d of ['data', 'reports', 'config', 'batch/tracker-additions']) mkdirSync(join(career, d), { recursive: true });
  writeFileSync(join(career, 'cv.md'), '# Example Person\n\nMade-up CV.\n');
  writeFileSync(join(career, 'config', 'profile.yml'), 'candidate:\n  full_name: Example Person\n');
  const tracker = join(career, 'data', 'applications.md');
  writeFileSync(tracker, '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n');
  const save = (posting) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'job-search', 'ui-write.mjs'), 'save-evaluation', '--json'], {
      cwd: join(ROOT, 'job-search'), encoding: 'utf8', timeout: 90000,
      input: JSON.stringify({ markdown: report('N/A (no link saved)'), url: '', today: '2026-12-22', posting }),
      env: { PATH: process.env.PATH, HOME: dataDir, JOB_SEARCH_DATA_DIR: career, OWNBUDDY_DATA_DIR: dataDir },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  const rows = () => readFileSync(tracker, 'utf8').split('\n').filter((l) => l.includes('Example Co'));
  save(POSTING);
  save('Example Co, a second team, also wants a Backend Engineer. Other made-up text.');
  assert.equal(rows().length, 2);
  save(POSTING);
  assert.equal(rows().length, 2);
  assert.equal(readdirSync(join(career, 'jds')).length, 2);
  assert.match(rows().join('\n'), /JD: local:jds\/\d+-example-co-pasted-[0-9a-f]{12}\.md/);
  assert.doesNotMatch(readFileSync(tracker, 'utf8'), /https?:/);

  const ctx = { dataDir, rootDir: ROOT, csrf: 'x', params: { num: 1 }, query: new URLSearchParams() };
  const text = async (page, extra = {}) => { const r = await page({ ...ctx, ...extra }); assert.notEqual(r.status, 404); return String(r.html ?? r.body.__html); };
  for (const page of [applicationPage, applyPage, listPage]) assert.match(await text(page), /No link saved/);
  assert.match(await text(helperPage, { query: fields({ n: '1' }) }), /No link saved/);
  assert.match(await text(comparePage, { query: fields([['n', '1'], ['n', '2']]) }), /No link saved/);
  const num = /\| \[(\d+)\]/.exec(rows()[0])[1];
  const jobSearchDir = mkdtempSync(join(tmpdir(), 'no-link-js-'));
  t.after(() => rmSync(jobSearchDir, { recursive: true, force: true }));
  symlinkSync(join(ROOT, 'job-search', 'cv-design.mjs'), join(jobSearchDir, 'cv-design.mjs'));
  for (const kind of ['pdf', 'cover']) {
    const built = RUN_KINDS[kind].build({ report: String(Number(num)), why: 'a', problem: 'b', approach: 'c', tone: 'direct' }, { dataDir, jobSearchDir, today: '2026-12-22' });
    assert.equal(built.program, 'claude', built.error);
  }
});

test('two words are not a job advert: no paid run is offered', () => {
  const a = actions['ai-evaluate'];
  const f = (posting) => fields({ url: '', posting });
  assert.match(a.validate(f('hi')).error, /too short to score/);
  assert.equal(a.validate(f('We look for a backend engineer. '.repeat(8))).error, undefined);
});
