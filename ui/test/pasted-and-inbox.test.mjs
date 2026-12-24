// Pasted links show names, "Found in your CV" holds only CV words, and a scored job is not paid for twice. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { named, siteOf } from '../src/data/paste-names.mjs';
import { quotesInCv, foundInCv } from '../src/data/cv-quotes.mjs';
import { scoredRow } from '../src/data/scored.mjs';
import { leaveShortlist, readShortlist, writeShortlist } from '../src/data/shortlist.mjs';
import { createState } from '../src/state.mjs';
import { actions } from '../src/actions/ai-app.mjs';
import { raiseView } from '../src/pages/paste-raise.mjs';

const URL1 = 'https://job-boards.greenhouse.io/example/jobs/1';
const CV = '# Mia Example\n\n- Built the order service in **Python**, Django and PostgreSQL, 2 million orders a month\n';
const data = (files) => { const t = makeTemp(); writeFiles(t.dataDir, files); return t.dataDir; };

test('a pasted link is never an empty place: the site name first, then the names of the evaluation', () => {
  const it = { title: '', company: '', url: URL1, employerUrl: '', scoreRun: '' };
  assert.equal(siteOf(URL1), 'greenhouse.io');
  assert.deepEqual([named(it).company, named(it).title], ['greenhouse.io', 'Job from a link']);
  const runs = { readFile: () => '# Evaluation: Example Co - Backend Engineer\n\n## Machine Summary\n\n```yaml\ncompany: Example Co\nrole: Backend Engineer\nscore: 3.0\n```\n' };
  const done = named({ ...it, scoreRun: 'r1' }, runs);
  assert.deepEqual([done.company, done.title], ['Example Co', 'Backend Engineer']);
});

test('only quotes that are in the CV are shown, never words of the advert', () => {
  assert.deepEqual(quotesInCv('"Built the order service… 2 million orders a month" (cv.md). Already met.', CV), ['Built the order service… 2 million orders a month']);
  assert.deepEqual(quotesInCv('Listed as a duty ("Maintain identity and access management"). Not in cv.md.', CV), []);
  const dataDir = data({ 'career/cv.md': CV });
  assert.equal(foundInCv(dataDir, 'Not in cv.md.'), 'Nothing found in your CV.');
  const item = { i: 0, company: 'Example Co', title: 'Dev', value: 3, breakdown: { dims: [], why: '', questions: [{ key: 'go', requirement: 'Go', signal: '"Backend Engineer (Go)"', evidence: '' }] } };
  const page = raiseView({ id: 'x', items: [item] }, item, { dataDir, csrf: 't' }).__html;
  assert.match(page, /Found in your CV<\/span>Nothing found in your CV\./);
  assert.doesNotMatch(page, /Backend Engineer \(Go\)/);
});

test('a link that was scored is said so, with a link to the job, before a new paid run', () => {
  const dataDir = data({
    'career/data/applications.md': '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 4 | 2026-12-01 | Example Co | Dev | 3.1/5 | Evaluated | | | | ' + URL1 + ' |\n',
  });
  assert.equal(scoredRow(dataDir, URL1).href, '/career/applications/4');
  assert.equal(scoredRow(dataDir, 'https://example.com/other'), null);
  const plan = actions['ai-evaluate'].plan({ url: URL1 }, { dataDir });
  assert.match(plan.sentence, /You already scored this job: application 4, Example Co/);
  assert.equal(plan.links[0].href, '/career/applications/4');
  assert.equal(actions['ai-evaluate'].plan({ url: 'https://example.com/other' }, { dataDir }).links, undefined);
});

test('a saved evaluation takes its job off the shortlist', () => {
  const dataDir = data({});
  const state = createState(join(dataDir, 'ui-state'));
  writeShortlist(state, [{ url: URL1, company: 'Example Co', role: 'Dev' }, { url: 'https://example.com/2', company: 'B', role: 'Dev' }]);
  leaveShortlist(dataDir, JSON.stringify({ ok: true, url: URL1 }));
  assert.deepEqual(readShortlist(state).map((i) => i.url), ['https://example.com/2']);
  leaveShortlist(dataDir, 'not json');
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'ui-state', 'shortlist.json'), 'utf8')).items.length, 1);
});
