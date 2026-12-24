import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';

let app;
const rowsText = ['| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|---|',
  '| 1 | 2026-11-01 | Acme Example | example.com | Engineer | 4.2/5 | Applied | | [001](reports/001-acme-2026-11-01.md) | First note |',
  '| 2 | 2026-12-01 | Beta Example | | Analyst | 3.1/5 | Interview | | | Second |',
  '| 3 | 2026-10-01 | Cobalt Example | | Lead | N/A | Rejected | | | ' + 'x'.repeat(200) + ' |',
  '| 4 | 2026-12-05 | <script>alert(1)</script> | | Dev | 4.8/5 | Evaluated | | | |'].join('\n');

before(async () => {
  app = await startApp();
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': rowsText + '\n' });
});
after(() => app.close());

const page = async (qs = '') => (await get(app.port, '/career/applications' + qs)).body;
const trs = (b) => (b.match(/<tr>\n<td/g) ?? []).length;

test('lists all rows, count line, detail links, sub-menu, no banned words', async () => {
  const b = await page();
  assert.match(b, /4 of 4 applications/);
  assert.equal(trs(b), 4);
  assert.match(b, /href="\/career\/applications\/2"/);
  assert.match(b, /<a href="\/career"[^>]*>(?:<svg[^>]*>.*?<\/svg>)?Today<\/a>/);
  assert.match(b, /<a href="\/career\/applications" aria-current="page">Pipeline<\/a>/);
  assert.ok(!b.includes('localhost:3000'));
  assert.ok(!/job-search/i.test(b));
});

test('form is a plain GET form', async () => {
  const b = await page();
  assert.match(b, /<form method="get" action="\/career\/applications" class="filters toolbar">/);
  assert.match(b, /name="q"/);
  assert.match(b, /<button type="submit" class="btn btn-secondary btn-sm">Show<\/button>/);
  assert.match(b, /<form method="get" action="\/career\/compare"/);
  assert.match(b, /name="n" value="2"/);
  assert.match(b, /Compare selected/);
});

test('search filters and keeps the value', async () => {
  const b = await page('?q=beta');
  assert.match(b, /1 of 4 applications/);
  assert.match(b, /value="beta"/);
  assert.match(b, /Beta Example/);
  assert.ok(!b.includes('Acme Example'));
});

test('status filter selects the option', async () => {
  const b = await page('?status=interview');
  assert.match(b, /1 of 4/);
  assert.match(b, /<a href="[^"]*status=Interview" aria-current="page">Interview <span class="tab-count">1<\/span>/);
});

test('sort by score and by company', async () => {
  let b = await page('?sort=score&dir=desc');
  assert.ok(b.indexOf('Acme Example') < b.indexOf('Beta Example'));
  assert.match(b, /aria-sort="descending"/);
  b = await page('?sort=company');
  assert.ok(b.indexOf('Beta Example') < b.indexOf('Cobalt Example'));
});

test('bad input: unknown status and sort give notes, script is escaped', async () => {
  let b = await page('?status=nope&sort=zzz');
  assert.match(b, /Unknown status, showing all applications\./);
  assert.match(b, /That sort column is not known/);
  assert.match(b, /4 of 4/);
  b = await page('?q=' + encodeURIComponent('"><script>alert(2)</script>'));
  assert.ok(!b.includes('<script>alert(2)'));
  assert.match(b, /0 of 4/);
  assert.match(b, /No applications match\./);
  b = await page();
  assert.ok(!b.includes('<script>alert(1)'));
  assert.match(b, /&lt;script&gt;alert\(1\)/);
});

test('long q is cut to 100 characters', async () => {
  let b = await page('?q=' + 'a'.repeat(300));
  assert.match(b, /value="a{100}"/);
  assert.ok(!b.includes('a'.repeat(101)));
});

const bigApp = async (n, extra = {}) => {
  const many = ['| # | Date | Company | Role | Score | Status | PDF | Report |', '|---|---|---|---|---|---|---|---|'];
  for (let i = 1; i <= n; i++) many.push(`| ${i} | 2026-11-${String((i % 28) + 1).padStart(2, '0')} | Co ${String(i).padStart(3, '0')} | Role ${i % 7} | ${(3 + (i % 20) / 10).toFixed(1)}/5 | ${['Applied', 'Interview', 'Rejected'][i % 3]} | | |`);
  const a = await startApp();
  writeFiles(a.temp.dataDir, { 'career/applications.md': many.join('\n') + '\n', ...extra });
  return a;
};

test('paging at 25, 50 (default) and 100 with the pager text and kept query', async () => {
  const big = await bigApp(130);
  try {
    let b = (await get(big.port, '/career/applications')).body;
    assert.equal(trs(b), 50);
    assert.match(b, /Showing 1 to 50 of 130/);
    b = (await get(big.port, '/career/applications?size=25&page=2')).body;
    assert.equal(trs(b), 25);
    assert.match(b, /Showing 26 to 50 of 130/);
    b = (await get(big.port, '/career/applications?size=100&page=2')).body;
    assert.equal(trs(b), 30);
    assert.match(b, /Showing 101 to 130 of 130/);
    b = (await get(big.port, '/career/applications?size=7')).body;
    assert.equal(trs(b), 50);
    assert.match(b, /page size must be/);
    b = (await get(big.port, '/career/applications?page=99')).body;
    assert.match(b, /Showing 101 to 130 of 130/);
    assert.match(b, /past the end/);
    b = (await get(big.port, '/career/applications?q=co&status=applied&page=2&size=25')).body;
    assert.match(b, /href="\/career\/applications\?[^"]*status=Applied/);
  } finally { await big.close(); }
});

test('sort by every column, both ways', async () => {
  const big = await bigApp(30);
  try {
    for (const key of ['num', 'date', 'company', 'role', 'score', 'status', 'pdf', 'report']) {
      for (const dir of ['asc', 'desc']) {
        const r = await get(big.port, `/career/applications?sort=${key}&dir=${dir}`);
        assert.equal(r.status, 200);
        assert.ok(!/not known/.test(r.body), key);
        assert.match(r.body, new RegExp(`aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"`));
      }
    }
    const asc = (await get(big.port, '/career/applications?sort=company&dir=asc')).body;
    const desc = (await get(big.port, '/career/applications?sort=company&dir=desc')).body;
    assert.ok(asc.indexOf('Co 001') < asc.indexOf('Co 030'));
    assert.ok(desc.indexOf('Co 030') < desc.indexOf('Co 001'));
  } finally { await big.close(); }
});

test('min score filter keeps rows at or above it and drops unscored rows', async () => {
  let b = await page('?min=4.0');
  assert.match(b, /2 of 4 applications/);
  assert.ok(!b.includes('Beta Example') && !b.includes('Cobalt Example'));
  assert.match(b, /<option value="4.0" selected>/);
  b = await page('?min=9');
  assert.match(b, /minimum score is not known/);
  assert.match(b, /4 of 4/);
});

test('tabs show counts, All and Inbox link, in sentence case', async () => {
  const b = await page();
  assert.match(b, /All <span class="tab-count">4<\/span>/);
  assert.match(b, /Applied <span class="tab-count">1<\/span>/);
  assert.match(b, /Discarded <span class="tab-count">0<\/span>/);
  assert.match(b, /<a href="\/career\/inbox">Inbox/);
});

test('posting link comes from the report, https only, with rel noopener noreferrer', async () => {
  const mk = (n, url) => `# Report ${n}\n\n**Score:** 4.0/5\n**URL:** ${url}\n\n## A) Summary\nText.\n`;
  const tracker = ['| # | Date | Company | Role | Score | Status | PDF | Report |', '|---|---|---|---|---|---|---|---|',
    '| 1 | 2026-11-01 | Alpha Example | Dev | 4.0/5 | Applied | | [001](reports/001-alpha-2026-11-01.md) |',
    '| 2 | 2026-11-02 | Beta Example | Dev | 4.0/5 | Applied | | [002](reports/002-beta-2026-11-02.md) |',
    '| 3 | 2026-11-03 | Gamma Example | Dev | 4.0/5 | Applied | | [003](reports/003-gamma-2026-11-03.md) |',
    '| 4 | 2026-11-04 | Delta Example | Dev | 4.0/5 | Applied | | |'].join('\n') + '\n';
  const a = await startApp();
  try {
    writeFiles(a.temp.dataDir, {
      'career/applications.md': tracker,
      'career/reports/001-alpha-2026-11-01.md': mk(1, 'https://jobs.example.com/a?x=1&y=2'),
      'career/reports/002-beta-2026-11-02.md': mk(2, 'http://jobs.example.com/b'),
      'career/reports/003-gamma-2026-11-03.md': mk(3, 'javascript:alert(1)'),
    });
    const b = (await get(a.port, '/career/applications')).body;
    assert.match(b, /<a href="https:\/\/jobs\.example\.com\/a\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">Posting<\/a>/);
    assert.equal((b.match(/>Posting<\/a>/g) ?? []).length, 1);
    assert.ok(!b.includes('http://jobs.example.com') && !b.includes('javascript:alert'));
  } finally { await a.close(); }
});

test('only the rows on the current page read their report', async () => {
  const files = {};
  const many = ['| # | Date | Company | Role | Score | Status | PDF | Report |', '|---|---|---|---|---|---|---|---|'];
  for (let i = 1; i <= 60; i++) {
    const nn = String(i).padStart(3, '0');
    many.push(`| ${i} | 2026-11-01 | Co ${i} | Dev | 4.0/5 | Applied | | [${nn}](reports/${nn}-co-2026-11-01.md) |`);
    files[`career/reports/${nn}-co-2026-11-01.md`] = `# R\n\n**URL:** https://jobs.example.com/${i}\n`;
  }
  const a = await startApp();
  try {
    writeFiles(a.temp.dataDir, { 'career/applications.md': many.join('\n') + '\n', ...files });
    const b = (await get(a.port, '/career/applications')).body;
    assert.equal((b.match(/>Posting<\/a>/g) ?? []).length, 50);
    assert.ok(!b.includes('jobs.example.com/10\n') && b.includes('jobs.example.com/60'));
  } finally { await a.close(); }
});

test('CSV link keeps the query and the page is escaped', async () => {
  const b = await page('?q=beta&min=3.0');
  assert.match(b, /href="\/career\/applications\.csv\?q=beta&amp;min=3\.0"[^>]*>(?:<svg.*?<\/svg>)? Download CSV/);
});

test('no tracker shows an empty state', async () => {
  const none = await startApp();
  try {
    const r = await get(none.port, '/career/applications');
    assert.equal(r.status, 200);
    assert.match(r.body, /No applications yet/);
  } finally { await none.close(); }
});

test('the CSV and the list show the same rows in the same order for one query', async () => {
  const big = await bigApp(60);
  try {
    const qs = '?q=co&status=Applied&min=3.5&sort=company&dir=desc&size=100';
    const list = (await get(big.port, '/career/applications' + qs)).body;
    const csv = (await get(big.port, '/career/applications.csv' + qs)).body;
    const fromList = [...list.matchAll(/<td data-label="Company and role" class="c-company">.*?<strong>(?:<span class="num pre">[^<]*<\/span> )?<span>([^<]*)<\/span><\/strong>/g)].map((m) => m[1]);
    const fromCsv = csv.trim().split('\r\n').slice(1).map((l) => l.split(',')[2]);
    assert.ok(fromList.length > 3);
    assert.deepEqual(fromList, fromCsv);
    assert.match(list, /href="\/career\/applications\.csv\?q=co&amp;status=Applied&amp;min=3\.5&amp;sort=company&amp;dir=desc"/);
  } finally { await big.close(); }
});

test('opens newest first (number descending); explicit sort choices and links keep working', async () => {
  const inTable = (html) => html.slice(html.indexOf('<table')); // the Next step card above the table links to a row too
  let b = inTable(await page());
  assert.ok(b.indexOf('href="/career/applications/4"') < b.indexOf('href="/career/applications/1"'));
  assert.match(b, /aria-sort="descending"/);
  b = inTable(await page('?sort=num&dir=asc'));
  assert.ok(b.indexOf('href="/career/applications/1"') < b.indexOf('href="/career/applications/4"'));
  assert.match(b, /sort=num&amp;dir=asc|dir=asc/);
  const csv = (await get(app.port, '/career/applications.csv')).body.split('\r\n');
  assert.ok(csv[1].startsWith('4,'));
  assert.ok(!/<h2>Pipeline<\/h2>/.test(await page()));
});

test('restyle: header search and CSV, row links, badges, no inline style', async () => {
  const b = await page();
  assert.match(b, /<header class="page-head">.*<form method="get" action="\/career\/applications" class="search"/s);
  assert.match(b, /<a class="row-link" href="\/career\/applications\/1">/);
  assert.match(b, /<span class="score score-good"><span class="num">4\.2<\/span><span class="ticks" aria-hidden="true">(<i class="on"><\/i>){4}<i><\/i><\/span><span class="sr-only"> out of 5<\/span><\/span>/);
  assert.match(b, /<span class="status st-applied">/);
  assert.ok(!/style="/.test(b));
});

test('company and role both open the application page; no link for a shared or missing number', async () => {
  const b = await page();
  assert.match(b, /<td data-label="Company and role" class="c-company"><a class="row-link" href="\/career\/applications\/2">.*?Beta Example.*?<span class="role">Analyst<\/span>/s);
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': rowsText + '\n| 2 | 2026-12-02 | Dupe Example | | Tester | 3.0/5 | Applied | | | |\n| | 2026-12-03 | NoNum Example | | Tester | 3.0/5 | Applied | | | |\n' });
  const d = await page();
  assert.ok(!/href="[^"]*"[^>]*>(?:<span[^>]*>[^<]*<\/span>)*<span>(Dupe|NoNum) Example/.test(d));
  assert.match(d, /<span class="row-link">.*?NoNum Example/);
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': rowsText + '\n' });
});
