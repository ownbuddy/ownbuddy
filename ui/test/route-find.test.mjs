// New look, Find jobs: one name per place, found roles as cards, a long list of job sites with adding at the top, and
// the sentence that names where the list is changed. The classic look keeps its pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { marking } from '../src/look/theirs.mjs';
import { appLine } from '../src/look/words.mjs';
import { render as scan } from '../src/pages/career-scan.mjs';
import { actions as portals } from '../src/actions/portals.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { routeSites } from '../src/pages/route/job-sites.mjs';
import { html } from '../src/html.mjs';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { copyJobSearch, fakeDesign } from './reach-world.mjs';

const tabsOf = (body) => [...body.matchAll(/<a href="\/career\/scan\?tab=([a-z]+)"[^>]*>([^<]*)/g)].map((m) => `${m[1]}:${m[2].trim()}`);

test('search: no inner tab repeats a main tab, found roles are cards, classic as before', async (t) => {
  const { dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  writeFiles(dataDir, { 'career/data/scan-history.tsv': `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\nhttps://example.com/1\t${new Date().toISOString().slice(0, 10)}\tgreenhouse\tEngineer\tExamplia\tadded\tBerlin\n` });
  const page = async (look, tab) => (await scan({ look, dataDir, rootDir, csrf: 'x', query: new URLSearchParams({ tab }) })).body.__html;
  const fresh = await page('route', 'fresh');
  assert.deepEqual(tabsOf(fresh), ['free:Free scan', 'ai:AI search', 'companies:Companies', 'fresh:Earlier finds']); // "Free scan" is renamed by the frame
  assert.match(fresh, /<table class="stack scan-found">/);
  assert.match(fresh, /<td data-label="Company">Examplia<\/td><td data-label="Role">/);
  assert.deepEqual(tabsOf(await page('route', 'scheduled')), []);
  const old = await page('classic', 'fresh');
  assert.equal(tabsOf(old).length, 5);
  assert.doesNotMatch(old, /data-label|class="stack"/);
});

test('job sites: add is at the top, the list is searched and paged, every company stays reachable', () => {
  const companies = Array.from({ length: 202 }, (_, i) => ({ name: `Company ${i + 1}`, host: 'example.com' }));
  const parts = { companyRow: (_c, c, _h, i) => html`<tr data-i="${i}"><td>${c.name}</td></tr>`, startForm: () => '', addForm: () => html`<form id="add"></form>`, filtersForm: () => '', healthText: () => '' };
  const page = (query) => routeSites({ query: new URLSearchParams(query) }, { companies }, null, parts).__html;
  const first = page({});
  assert.ok(first.indexOf('Add a company') < first.indexOf('Company 1'), 'adding comes before the list');
  assert.equal(first.match(/<tr data-i=/g).length, 25);
  assert.match(first, /Companies \(202\)/);
  assert.match(first, /href="\/career\/portals\?page=2"/);
  assert.match(page({ page: '9' }), /Company 202/);
  const found = page({ q: 'company 20' });
  assert.match(found, /4 companies found/); // 20, 200, 201, 202
  assert.match(found, /<tr data-i="201">/);
  assert.match(page({ q: 'nothing like it' }), /No company matches\./);
});

test('the confirm sentence for a new list names Job sites', () => {
  const line = 'A new list with well known companies and their public job boards. You can change the words, places and companies any time under More, Portals.';
  assert.match(marking.run(true, () => appLine(line)), /under Find jobs, Job sites\.$/);
  assert.equal(appLine(line), line);
});

test('search results: cards with labels and sort links on a phone, the classic table as before', async (t) => {
  const { dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  const id = '20261224-100000-0000000a';
  mkdirSync(join(dataDir, 'ui-state', 'runs', id), { recursive: true });
  writeFiles(dataDir, { [`ui-state/runs/${id}/results.json`]: JSON.stringify({ kind: 'scan-free', offers: [{ url: 'https://example.com/jobs/1', company: 'Examplia', title: 'Engineer', location: 'Berlin' }] }) });
  const runs = { get: () => ({ id, kind: 'scan-free', status: 'done' }), list: () => [] };
  const page = async (look) => (await scan({ look, dataDir, rootDir, csrf: 'x', runs, query: new URLSearchParams({ tab: 'free', run: id }) })).body.__html;
  const fresh = await page('route');
  assert.match(fresh, /<table class="stack scan-found">/);
  for (const label of ['Choose', 'Company', 'Role', 'Place', 'Posted', 'Source']) assert.ok(fresh.includes(`data-label="${label}"`), label);
  assert.match(fresh, /class="ci-sort scan-sort"><span>Sort by<\/span>[\s\S]*?sort=title/);
  assert.doesNotMatch(await page('classic'), /data-label|scan-sort|class="stack/);
});

test('job sites: a name that is too long is refused with its words, never cut', () => {
  const name = `Examplia ${'Holding '.repeat(12)}GmbH`;
  const got = portals['portals-add-url'].validate(new URLSearchParams({ name, url: 'https://example.com/careers' }), { dataDir: '/nowhere' });
  assert.ok(got.error.includes(name), got.error);
  assert.match(got.error, /the most is 80\. Nothing was added\./);
});

test('CV look: the new look loads every design picture with the page', async (t) => {
  const { dataDir, rootDir, cleanup } = makeTemp();
  t.after(cleanup);
  copyJobSearch(rootDir);
  for (const look of ['route', 'classic']) {
    const app = await startApp({ dataDir, rootDir, look, designRun: fakeDesign() });
    t.after(() => app.close()); // also when an assertion fails
    const { body } = await get(app.port, '/career/design');
    assert.ok(body.includes('class="d-paper"'), 'the gallery has pictures');
    assert.equal(/loading="lazy"/.test(body), look === 'classic', look);
  }
});
