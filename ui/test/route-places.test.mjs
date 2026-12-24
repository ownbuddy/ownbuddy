// The new look's places: My jobs with the Journey line, Find jobs, My CV and Insights. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { journey, stageOf, readyNums, STOPS, OTHER } from '../src/data/journey.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { join } from 'node:path';

const HEAD = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n';
const line = (n, status, company = `Company ${n}`, score = '4.1/5') => `| ${n} | 2026-11-0${(n % 9) + 1} | ${company} | Engineer | ${score} | ${status} | ❌ | | |\n`;
const STATUSES = ['Evaluated', 'Speculative', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected', 'Discarded', 'SKIP'];
// 11 known statuses, one more Evaluated (ready to send), one unknown, one without a number, one with a tag in its name
const TRACKER = HEAD + STATUSES.map((s, i) => line(i + 1, s)).join('') + line(12, 'Evaluated', 'Ready Co') + line(13, 'On hold', 'Odd Co')
  + line('', 'Applied', 'No Number Co') + line(14, 'Applied', '<img src=x>');
const PIPE = '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/101 | Fabrikam | Platform Engineer\n- [!] https://example.com/jobs/102 | Contoso | Data Engineer\n';

async function open(t, files = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/data/applications.md': TRACKER, 'career/data/pipeline.md': PIPE, 'career/cv.md': '# Example Person\n\nBackend engineer.\n', ...files });
  const store = createOneClickStore({ stateDir: join(temp.dataDir, 'ui-state') });
  const job = store.create({ url: 'https://jobs.example.com/ready', company: 'Ready Co', n: 12 });
  store.update(job.id, { status: 'filled' });
  const app = await startApp({ ...temp, look: 'route', csrfToken: 'tok' });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const page = async (path) => { const r = await get(app.port, path); assert.equal(r.status, 200, path); assert.doesNotMatch(r.body, /style="/, path); return r.body; };
  return Object.assign(page, { jobId: job.id });
}
const companies = (body) => [...body.matchAll(/<li class="mj-row[^"]*">(?:<label[\s\S]*?<\/label>)?<(?:a|span) class="mj-pick"[\s\S]*?<b>([\s\S]*?)<\/b>/g)].map((m) => m[1].replace(/<[^>]*>/g, ''));
const stops = (body) => [...body.matchAll(/<a href="([^"]+)"[^>]*><b>(\d+)<\/b><span>([^<]+)<\/span><\/a>/g)].map((m) => ({ href: m[1].replaceAll('&amp;', '&'), n: Number(m[2]), label: m[3] }));

test('every row sits at one stop, so the counts add up; only a filled one click job is ready', () => {
  const rows = [...STATUSES.map((status, i) => ({ num: i + 1, status })), { num: null, status: 'Applied' }, { num: 20, status: 'On hold' }, { num: 21, status: '' }];
  const ready = readyNums([{ n: 1, status: 'filled' }, { n: 3, status: 'filled' }, { n: 2, status: 'done' }]);
  const j = journey(rows, ready);
  assert.equal(Object.values(j.counts).reduce((a, b) => a + b, 0), rows.length);
  assert.deepEqual(j.counts, { decide: 0, ready: 1, applied: 3, replied: 2, interview: 1, offer: 2, ended: 3, other: 2 });
  assert.equal(j.unnumbered, 1);
  assert.equal(stageOf({ num: 3, status: 'Applied' }, ready), 'applied'); // past Evaluated is never "ready"
  assert.deepEqual([...STOPS, OTHER].length, 8);
});

test('My jobs: each stop links a list of exactly that many rows, unknown and unnumbered rows included', async (t) => {
  const page = await open(t);
  const all = await page('/career/applications');
  const line8 = stops(all);
  assert.equal(line8.length, 8);
  assert.equal(line8.reduce((s, x) => s + x.n, 0), 15);
  assert.match(all, /1 row has no valid number/);
  for (const stop of line8) {
    const body = await page(`${stop.href}&view=list`);
    assert.equal(companies(body).length, stop.n, stop.label);
    assert.match(body, /aria-current="page"><b>/, stop.label);
  }
  assert.deepEqual(companies(await page('/career/applications?stage=ready')), ['Ready Co']);
  assert.deepEqual(companies(await page('/career/applications?status=stage%3Aother')), ['Odd Co']);
  assert.match(all, /<span class="mj-nonum">no number<\/span>/);
});

test('My jobs: old links, search, match, sort, pages and the CSV keep working; stored values stay in forms and addresses', async (t) => {
  const page = await open(t);
  const old = await page('/career/applications?status=Evaluated&sort=score&dir=desc');
  assert.deepEqual(companies(old).sort(), ['Company 1', 'Ready Co']);
  assert.match(old, /<option value="Evaluated" selected>&quot;To decide&quot; \(2\)<\/option>/);
  assert.match(old, /href="\/career\/applications\.csv\?status=Evaluated&amp;sort=score&amp;dir=desc"/);
  assert.deepEqual(companies(await page('/career/applications?q=ready&min=4.0')), ['Ready Co']);
  assert.match(await page('/career/applications?q=nothing'), /No job fits that sentence/);
  const paged = await page('/career/applications?page=2&size=25&sort=company');
  assert.match(paged, /That page is past the end/);
  assert.match(paged, /class="pager"/);
  assert.match(await page('/career/applications?status=Bogus'), /Unknown status/);
  const change = /<form method="post" action="\/career\/do\/status"[\s\S]*?<\/form>/.exec(old)[0];
  assert.match(change, /name="csrf" value="tok"><input type="hidden" name="n" value="\d+"><input type="hidden" name="back" value="\/career\/applications">/);
  assert.match(change, /<option value="SKIP">Not for me<\/option>/);
});

test('My jobs: the actions row, a preview of the chosen row, and select mode for compare and change many', async (t) => {
  const page = await open(t);
  const all = await page('/career/applications');
  for (const word of ['Fill forms for me', 'Check-ins', 'Paste their email', 'Select and compare', 'Export']) assert.ok(all.includes(word), word);
  assert.match(all, /action="\/career\/do\/paste-jobs"/);
  assert.doesNotMatch(all, /class="pick"/);
  const chosen = await page('/career/applications?show=12');
  assert.match(chosen, /<aside class="mj-peek rp-sheet"[^>]*><h2 class="private">Ready Co<\/h2>/);
  assert.ok(chosen.includes(`href="/career/one-click/${page.jobId}">Check and send`));
  const sel = await page('/career/applications?select=1');
  assert.match(sel, /<form method="get" action="\/career\/compare"/);
  assert.match(sel, /class="pick" name="n" value="1"/);
  assert.match(sel, /formaction="\/career\/selection"/);
  assert.match(sel, /id="tray-count"/);
  assert.doesNotMatch(sel, /action="\/career\/do\/status"/); // forms cannot sit inside the compare form
  assert.doesNotMatch(await page('/career/applications'), /<img src=x>/);
});

test('Find jobs: paste and match boxes on top, Hide and show again, the other ways one press away', async (t) => {
  const page = await open(t);
  const body = await page('/career/inbox');
  assert.ok(body.indexOf('action="/career/do/paste-jobs"') < body.indexOf('class="fj-list"'));
  assert.ok(body.indexOf('action="/career/do/ai-evaluate"') < body.indexOf('class="fj-list"'));
  assert.match(body, /<summary>Only get the match<\/summary>/);
  assert.match(body, /action="\/career\/do\/inbox-skip"[\s\S]*?>Hide<\/button>/);
  assert.doesNotMatch(body, />Skip<\/button>|Drop this job|Clear all/);
  for (const href of ['/career/scan', '/career/scan?tab=scheduled', '/career/portals', '/career/pitch']) assert.ok(body.includes(`href="${href}"`), href);
  for (const name of ['q', 'fresh', 'source', 'seniority', 'loc']) assert.match(body, new RegExp(`name="${name}"`), name);
  assert.match(await page('/career/inbox?tab=blocked'), /Contoso/);
  assert.match(await page('/career/inbox?sort=company&dir=desc'), /aria-sort="descending">Company/);
});

test('My CV and Insights hold what the classic pages held, plus the numbers of Today', async (t) => {
  const page = await open(t);
  const cv = await page('/career/cv');
  for (const want of ['action="/career/do/cv-save"', 'action="/career/do/cv-upload"', 'value="cv-ingest"', 'href="/career/skills"', 'href="/career/documents"', 'href="/career/settings#profile-claude"', 'id="upload"']) assert.ok(cv.includes(want), want);
  const ins = await page('/career/analytics');
  assert.match(ins, /<h1[^>]*>Insights<\/h1>/);
  for (const want of ['<h3>How far your jobs get</h3>', 'Show as a table', 'More numbers', 'Recent activity', 'Latest reports', 'id="quiet-companies"', 'href="/career/history"', 'view=advice']) assert.ok(ins.includes(want), want);
  // each number once: the classic tables that only repeated the charts are not drawn again
  assert.doesNotMatch(ins, /Jobs by stage|Rough progress|Score distribution|Where every application ended up[\s\S]*Where every application ended up/);
  assert.doesNotMatch(await page('/career/analytics?view=search'), /id="quiet-companies"/);
});

test('an empty start shows a plain message on each place', async (t) => {
  const temp = makeTemp();
  const app = await startApp({ ...temp, look: 'route' });
  t.after(async () => { await app.close(); temp.cleanup(); });
  for (const path of ['/career/applications', '/career/inbox', '/career/cv', '/career/analytics']) {
    const r = await get(app.port, path);
    assert.equal(r.status, 200, path);
    assert.doesNotMatch(r.body, /could not be built/, path);
  }
});

// The AI search results are a wide table inside a box that scrolls. Its hidden column names are absolutely placed, so the
// box must be their containing block, or they widen the whole page (both looks). A test cannot measure a page, so it
// holds the two halves together: the markup and the rule.
test('the hidden column names of a results table stay inside its scrolling box, in both looks', async (t) => {
  const temp = makeTemp();
  const id = '20261223-100000-0000a1a1';
  writeFiles(temp.dataDir, { [`ui-state/runs/${id}/results.json`]: JSON.stringify({ offers: [{ url: 'https://example.com/jobs/1', company: 'Example', title: 'Engineer', location: 'Berlin', ats: 'x' }] }) });
  const run = { id, kind: 'ai-search', status: 'done', params: {}, label: 'AI search' };
  const runs = { list: () => [run], get: (x) => (x === id ? run : null), readFile: () => null, events: () => [], files: () => [], hint: () => null, proposal: () => null };
  for (const look of ['classic', 'route']) {
    const app = await startApp({ ...temp, look, runs });
    t.after(() => app.close()); // also when an assertion fails
    const body = (await get(app.port, `/career/scan?tab=ai&run=${id}`)).body;
    assert.match(body, /<div class="table-wrap list-card"><table( class="stack scan-found")?>[\s\S]*?<th><span class="sr-only">Add<\/span><\/th>/, look);
    assert.match((await get(app.port, '/static/scan.css')).body, /^\.table-wrap\.list-card \{ position: relative; \}/m, look);
  }
  t.after(temp.cleanup); // registered after the closes
});
