// Small things QA found on run pages, offer help and plain words. Made-up data; no Claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainFiles } from '../src/data/plain-files.mjs';
import { render as runPage, withoutMarkers } from '../src/pages/career-run.mjs';
import { actions } from '../src/actions/ai-app.mjs';
import { stop } from '../src/text.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

test('plain words read right after a, an, the and no', () => {
  assert.equal(plainFiles('There is no modes/_custom.md in the data folder.'), 'There is no scoring rules in the data folder.');
  assert.equal(plainFiles('There is no `data/blacklist.md`. Read the modes/oferta.md and a cv.md.'), 'There is no list of companies to skip. Read the scoring rules and your CV.');
  assert.equal(plainFiles('No `salary-gap.mjs` ran. The `verify-facts.mjs` did.'), 'No Ownbuddy check ran. An Ownbuddy check did.');
});

test('a hint to run research no page offers is left out, and so are notes about the run itself', () => {
  assert.equal(plainFiles('Pay is fair. Run `/job-search deep` later.'), 'Pay is fair.');
  assert.equal(plainFiles('Little is known; run /job-search deep for more.'), 'Little is known.');
  assert.equal(plainFiles('The check was not run (headless, no shell). This headless run has no web access.'), 'The check was not run. This background run has no web access.');
  assert.equal(plainFiles("I couldn't save anything or run the repo's scripts in this read-only headless run. Here is the report."), 'Here is the report.');
  assert.equal(plainFiles('I could not find the salary.'), 'I could not find the salary.');
});

test('no second full stop after a question', () => {
  assert.equal(stop('What should I change?'), 'What should I change?');
  assert.equal(stop('Draft a letter'), 'Draft a letter.');
});

test('lines that carry data for the app are not shown', () => {
  assert.equal(withoutMarkers('Found:\n<<company:{"name":"Example"}>>\ndone').replace(/\n+/g, ' '), 'Found: done');
});

test('a finished run that has its own page links to it and hides the raw answer', async () => {
  const run = { id: '20261209-101500-ab12cd34', status: 'done', params: {}, cli: 'claude' };
  const runs = (kind) => ({ get: () => ({ ...run, kind }), events: () => [], readFile: () => '<<company:{"name":"Example"}>>', files: () => [] });
  for (const [kind, href] of [['company-ideas', '/career/scan?tab=companies&amp;run='], ['profile-update', '/career/settings?profileRun='], ['project-read', '/career/skills?project='], ['pitch-research', '/career/pitch?research='], ['pitch-write', '/career/pitch?pitch='], ['search-advice', '/career/analytics?view=advice&amp;run=']]) {
    const html = (await runPage({ params: { runId: run.id }, runs: runs(kind), dataDir: '/nowhere', csrf: 'x' })).body.__html;
    assert.ok(html.includes(`href="${href}${run.id}`), kind);
    assert.doesNotMatch(html, /company:\{|<h2>Result<\/h2>/, kind);
  }
});

test('offer help asks first, says where the offer goes, and then opens the notes', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Example Co | Engineer | 4.0/5 | Offer | ❌ | [3](reports/003-x.md) | |\n' });
  try {
    const fields = new URLSearchParams({ n: '7', offer: 'Salary 1 made up euro' });
    const v = actions['ai-offer'].validate(fields, { dataDir: t.dataDir });
    const plan = actions['ai-offer'].plan(v.args);
    assert.match(plan.rows.join(' '), /sent to Claude \(Anthropic\).*Nothing goes to the employer/);
    assert.deepEqual(plan.logArgs, { n: 7 });
    const started = [];
    const r = await actions['ai-offer'].confirmed({ args: v.args }, { runs: { list: () => [], start: (kind, params) => { started.push([kind, params.offer]); return { ok: true, run: { id: 'R' } }; } } });
    assert.deepEqual(started, [['offer-help', 'Salary 1 made up euro']]);
    assert.equal(r.redirect, '/career/applications/7/offer/R');
  } finally { t.cleanup(); }
});
