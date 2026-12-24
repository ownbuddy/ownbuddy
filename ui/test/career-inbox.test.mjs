import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';

let app;
const lines = [
  '- [ ] https://boards.greenhouse.io/a/jobs/1 | Acme Example | Senior Engineer | Berlin | posted: 2026-12-08 | note: first note',
  '- [ ] https://jobs.lever.co/b/2 | Beta Example | Junior Analyst | Remote | posted: 2026-11-01',
  '- [ ] Cobalt Example [Q7] | Staff Dev | Hamburg | http://example.com/plain',
  '- [ ] <script>alert(1)</script> Co | Lead <b>x</b> | Munich',
  '- [x] https://example.com/skipped | Skipped Example | Intern | Berlin | posted: 2026-12-07',
  '- [!] https://example.com/blocked — Error: login required',
  '- [!] Blocked Example | Dev | Berlin | note: paste the text',
  '- [x] batch (x): Acme (#12); Beta (#13)',
];
before(async () => {
  app = await startApp();
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `# Pipeline\n\n## Pending\n\n${lines.join('\n')}\n\n## Processed\n\n` });
});
after(() => app.close());

const page = async (qs = '') => (await get(app.port, '/career/inbox' + qs)).body;
const trs = (b) => (b.match(/<tr><td/g) ?? []).length;
const order = (b, names) => names.map((n) => b.indexOf(n));

test('tabs with counts, open is the default, sub-menu, summary note, hidden counter', async () => {
  const b = await page();
  assert.equal(trs(b), 4);
  assert.match(b, /Open <span class="tab-count">4<\/span>/);
  assert.match(b, /Needs your help <span class="tab-count">2<\/span>/);
  assert.match(b, /Skipped <span class="tab-count">1<\/span>/);
  assert.match(b, /All <span class="tab-count">7<\/span>/);
  assert.match(b, /1 skipped line hidden/);
  assert.match(b, /1 summary line in the file was skipped/);
  assert.match(b, /<a href="\/career\/inbox" aria-current="page">Inbox<\/a>/);
  assert.match(b, /action="\/career\/do\/inbox-skip"/); // open lines now have a Skip button (B7)
});

test('tabs show their own rows', async () => {
  const bl = await page('?tab=blocked');
  assert.equal(trs(bl), 2);
  assert.match(bl, /Error: login required/);
  assert.match(bl, /paste the text/);
  const sk = await page('?tab=skipped');
  assert.equal(trs(sk), 1);
  assert.match(sk, /Skipped Example/);
  assert.match(sk, /No skipped lines are hidden/);
  assert.equal(trs(await page('?tab=all')), 7);
});

test('link only for https, with rel; tag and source shown', async () => {
  const b = await page();
  assert.match(b, /<a class="btn btn-sm btn-quiet" href="https:\/\/boards.greenhouse.io\/a\/jobs\/1" target="_blank" rel="noopener noreferrer">/);
  assert.ok(!b.includes('href="http://example.com/plain"'));
  assert.match(b, /Cobalt Example <span class="badge badge-neutral">Q7<\/span>/);
  assert.match(b, /greenhouse/);
});

test('filters: search, freshness, source, seniority, location', async () => {
  assert.equal(trs(await page('?q=beta')), 1);
  assert.equal(trs(await page('?fresh=7')), 1);
  assert.equal(trs(await page('?fresh=30')), 1);
  assert.equal(trs(await page('?fresh=any')), 4);
  assert.equal(trs(await page('?source=lever')), 1);
  assert.equal(trs(await page('?source=other')), 2);
  assert.equal(trs(await page('?seniority=staff')), 1);
  assert.equal(trs(await page('?loc=berlin')), 1);
  assert.match(await page('?fresh=99&seniority=boss&source=nope&tab=zzz'), /not known/);
});

test('sort: freshest first by default, every column both ways', async () => {
  const b = await page();
  const [a1, b1] = order(b, ['Acme Example', 'Beta Example']);
  assert.ok(a1 < b1);
  for (const col of ['company', 'role', 'location', 'age', 'source', 'note']) {
    const asc = await page(`?sort=${col}`);
    const desc = await page(`?sort=${col}&dir=desc`);
    assert.equal(trs(asc), 4);
    assert.match(desc, /aria-sort="descending"/);
  }
  const c = await page('?sort=company&dir=desc');
  const [x, y] = order(c, ['Cobalt Example', 'Acme Example']);
  assert.ok(x < y);
  assert.match(await page('?sort=bogus'), /not known/);
});

test('paging 25, 50, 100 and the pager keeps filters', async () => {
  const many = Array.from({ length: 60 }, (_, i) => `- [ ] https://example.com/j${i} | Co ${i} | Dev | Berlin`).join('\n');
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `## Pending\n\n${many}\n` });
  assert.equal(trs(await page()), 50);
  assert.equal(trs(await page('?size=25')), 25);
  assert.equal(trs(await page('?size=100')), 60);
  const p2 = await page('?size=25&page=3&loc=berlin');
  assert.equal(trs(p2), 10);
  assert.match(p2, /Showing 51 to 60 of 60/);
  assert.match(p2, /loc=berlin/);
});

test('escaping, empty states, too big', async () => {
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `## Pending\n\n${lines.join('\n')}\n` });
  const b = await page('?q=%3Cscript%3E');
  assert.ok(!b.includes('<script>alert'));
  assert.match(b, /&lt;script&gt;/);
  assert.match(await page('?q=zzzzzz'), /No lines match/);
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': '## Pending\n\n' });
  assert.match(await page(), /The inbox is empty/);
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': '# x\n' + 'a'.repeat(6 * 1024 * 1024) });
  assert.match(await page(), /too big to show/);
});

test('missing pipeline file', async () => {
  const a2 = await startApp();
  try {
    const b = (await get(a2.port, '/career/inbox')).body;
    assert.match(b, /Your inbox is empty/);
  } finally { await a2.close(); }
});

test('Pipeline header count equals the Inbox tab count and open plus needs-your-help; no repeated heading', async () => {
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `# Pipeline\n\n## Pending\n\n${lines.join('\n')}\n\n## Processed\n\n`, 'career/data/applications.md': '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-11-01 | Acme Example | | Engineer | 4.2/5 | Applied | | | |\n' });
  const p = (await get(app.port, '/career/applications')).body;
  const header = p.match(/<p class="page-sub">(\d+) in inbox/)[1];
  const tab = p.match(/Inbox <span class="tab-count">(\d+)<\/span>/)[1];
  assert.equal(header, tab);
  assert.equal(header, '6'); // 4 open + 2 needs your help, skipped excluded
  const i = await page();
  assert.equal(Number(i.match(/Open <span class="tab-count">(\d+)</)[1]) + Number(i.match(/Needs your help <span class="tab-count">(\d+)</)[1]), 6);
  assert.ok(!/<h2>Inbox<\/h2>/.test(i) && !/<h2>Pipeline<\/h2>/.test(p));
  assert.equal((i.match(/<h1>Inbox<\/h1>/g) ?? []).length, 1);
});

test('tables keep short columns on one line', async () => {
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `# Pipeline\n\n## Pending\n\n${lines.join('\n')}\n\n## Processed\n\n` });
  assert.match(await page(), /<td data-label="Age" class="nw">/);
});
