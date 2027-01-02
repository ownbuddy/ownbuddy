// The small points QA left on 28 December 2026: tasks that cannot be told apart, a job saved twice, Claude removed after it
// had worked, a topic without a name, and a profile that is damaged, still the sample, or without roles. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { titleOf } from '../src/data/asks.mjs';
import { sameJob } from '../src/data/scored.mjs';
import { scoreNeeds, sampleProfile } from '../src/data/score-ready.mjs';
import { numberWarnings, readTracker } from '../src/data/tracker.mjs';
import { buildChecklist } from '../src/data/getting-ready.mjs';
import { createSetupReads } from '../src/data/setup.mjs';
import { setupBanner } from '../src/pages/career-settings.mjs';
import { render as today } from '../src/pages/career.mjs';
import { problemPage } from '../src/pages/problem.mjs';
import { runKind as evaluate } from '../src/run/run-kinds/evaluate.mjs';
import { createActionStack } from '../src/actions/registry.mjs';
import { actions as runActions } from '../src/actions/runs.mjs';
import { MISSING } from '../src/run/providers/claude-words.mjs';
import { appLine } from '../src/look/words.mjs';
import { marking } from '../src/look/theirs.mjs';

const temps = [];
after(() => temps.forEach((t) => t.cleanup()));
const folder = (files = {}) => { const t = makeTemp(); temps.push(t); writeFiles(t.dataDir, files); return t; };
const SAMPLE = readFileSync(new URL('../../job-search/config/profile.example.yml', import.meta.url), 'utf8');
const TRACKER = '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Acme Bakery | Head  Baker | 4.0/5 | Applied | | | |\n';
const report = (company, role) => `# Evaluation: ${company} - ${role}\n\n## Machine Summary\n\n\`\`\`yaml\ncompany: "${company}"\nrole: "${role}"\nscore: 4.2\n\`\`\`\n`;
const CV = { 'career/cv.md': '# Sam Example\n\nBaker.\n' };

test('a scoring task is named by its site or its first words, and by company and role once it is done', () => {
  const run = (params, label = 'Evaluate a posting') => titleOf({ kind: 'evaluate', label, params });
  assert.equal(run({ url: 'https://www.jobs.example.com/1' }), 'Evaluate a posting: jobs.example.com');
  assert.equal(run({ posting: '\n  Head baker at Acme \nmore' }), 'Evaluate a posting: Head baker at Acme');
  assert.equal(run({}), 'Evaluate a posting');
  const fetching = run({ url: 'https://jobs.example.com/1' }, evaluate.build({ url: 'https://jobs.example.com/1' }).label);
  assert.equal(marking.run(true, () => appLine(fetching)), 'Fetch the posting text, then get the match: jobs.example.com');
  assert.ok(run({ posting: 'x'.repeat(5000) }).length < 110);
  assert.equal(marking.run(true, () => appLine('Evaluate a posting: Acme Bakery, Head Baker')), "Get a job's match: Acme Bakery, Head Baker");
  const fin = evaluate.finalize(`<<report-md>>\n${report('Acme Bakery', 'Head Baker')}\n<</report-md>>`, { params: { posting: 'x' }, today: TODAY, exitCode: 0, runId: '20261209-100000-abcdef12' });
  if (fin.proposal) assert.equal(fin.label, 'Evaluate a posting: Acme Bakery, Head Baker');
  else assert.fail(`no proposal: ${fin.message}`);
});

test('saving a score for a company and role that are there already says so, another role does not', () => {
  const { dataDir } = folder({ 'career/data/applications.md': TRACKER });
  assert.equal(sameJob(dataDir, 'ACME bakery', 'head baker').num, 7);
  assert.equal(sameJob(dataDir, 'Acme Bakery', 'Driver'), null);
  assert.equal(sameJob(dataDir, '?', 'Head Baker'), null);
  const ask = (role) => runActions['run-apply'].plan({ runId: 'r' }, { dataDir, runs: {
    proposal: () => ({ title: 't', sentence: 'Save this evaluation.', steps: [{ kind: 'saveEvaluation', params: { file: {} } }] }), readFile: () => report('Acme Bakery', role) } });
  const twice = ask('Head Baker');
  assert.match(twice.warning, /^You already have a job with this company and this role, number 7\..*This changes your files\./);
  assert.equal(twice.sentence, 'Save this evaluation.'); // kept as it is: the new look and the log read it
  assert.equal(twice.links[0].href, '/career/applications/7');
  assert.match(ask('Driver').warning, /^This changes your files\./);
  assert.equal(ask('Driver').links, undefined);
});

test('Claude removed after it had worked: said before the page that names a cost, with the way to Getting ready', async () => {
  const { dataDir, rootDir } = folder({ ...CV, 'career/config/profile.yml': 'target_roles:\n  primary:\n    - Baker\n' });
  const start = (gone) => {
    const runs = { list: () => [], check: () => ({ ai: { id: 'claude' } }), claudeMissing: () => gone };
    const { actions } = createActionStack({ dataDir, rootDir });
    return actions['run-start']({ dataDir, rootDir, runs, fields: new URLSearchParams({ kind: 'evaluate', posting: 'Head baker wanted' }) });
  };
  await assert.rejects(start(true), (e) => e.status === 409 && e.message === MISSING);
  assert.match((await start(false)).redirect, /^\/career\/confirm\//);
  assert.match(problemPage(409, MISSING, '/career/do/run-start').body.__html, /href="\/getting-ready"/);
});

test('a copied profile that was never changed is nobody’s: not in place, and its roles do not count', () => {
  const files = (profile) => ({ ...CV, 'career/config/profile.yml': profile });
  const sample = folder(files(`${SAMPLE.replace(/\n/g, '\r\n')}\n`)).dataDir;
  assert.equal(sampleProfile(sample), true);
  assert.equal(scoreNeeds(sample), 'roles');
  const own = folder(files(SAMPLE.replace('Jane Smith', 'Sam Example'))).dataDir;
  assert.equal(sampleProfile(own), false);
  assert.equal(scoreNeeds(own), '');
  const item = (sampleProfileNow) => buildChecklist({ doctor: { missing: [], unpersonalized: [], warnings: [] }, sampleProfile: sampleProfileNow }).items.find((i) => i.id === 'profile');
  assert.equal(item(true).done, false);
  assert.match(item(true).sentence, /replace the sample text in your profile/);
  assert.equal(item(false).done, true);
});

test('Finish your setup: a damaged profile, the sample one and missing roles each get their own sentence', async () => {
  const banner = async (profile, warnings = []) => {
    const ctx = folder({ ...CV, 'career/config/profile.yml': profile });
    await createSetupReads(ctx, { run: async () => ({ ok: true, stdout: JSON.stringify({ missing: [], unpersonalized: [], warnings }) }) }).doctor();
    return String(setupBanner(ctx).__html ?? '');
  };
  const damaged = await banner('a: [\n', ['config/profile.yml: invalid YAML at line 2']);
  assert.match(damaged, /Ownbuddy cannot read it\..*href="\/getting-ready"/);
  assert.doesNotMatch(damaged, /\.yml/);
  assert.match(await banner(SAMPLE), /Your profile is still the starting template/);
  assert.match(await banner('candidate:\n  full_name: Sam Example\n'), /Say which roles you want/);
  assert.equal(await banner('target_roles:\n  primary:\n    - Baker\n'), '');
});

test('a job list with only a title and a comment is empty, not damaged; a damaged one names no file path', () => {
  const warn = (text) => numberWarnings(readTracker(folder({ 'career/data/applications.md': text }).dataDir));
  assert.deepEqual(warn('# Applications\n\n<!-- one\nmore words\n-->\n'), []);
  for (const bad of ['# Applications\n\n<!-- x --> lost words\n', '# Applications\n\n<!-- never closed\n| # | Status |\n']) {
    assert.match(warn(bad)[0], /^Your list of jobs cannot be read/);
    assert.doesNotMatch(warn(bad)[0], /\.md|career\//);
  }
});

test('classic Today names a finished score that is not saved', async () => {
  const { dataDir } = folder(CV);
  const run = { id: '20261209-100000-aaaaaaaa', kind: 'evaluate', status: 'done', params: {}, startedAt: `${TODAY}T10:00:00Z`, hasProposal: true };
  const page = async (list) => String((await today({ dataDir, today: TODAY, csrf: 'x', query: new URLSearchParams(), runs: { list: () => list } })).body?.__html ?? '');
  assert.match(await page([run]), /A score is ready and not saved yet\.[^]*href="\/career\/runs\/20261209-100000-aaaaaaaa"/);
  assert.doesNotMatch(await page([{ ...run, appliedLogId: 'x' }]), /not saved yet/);
});
