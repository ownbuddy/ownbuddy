// Tests for the Compare, CSV and PDF pages. Made-up data in a temp folder only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { parseCsv } from '../src/csv.mjs';
import { csvCell, toCsv } from '../src/data/csv-export.mjs';

const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | Alpha, Inc | Engineer | 4.5/5 | Applied | - | [1](reports/001-alpha-2026-12-01.md) | has "quotes" |
| 2 | 2026-12-02 | Beta Co | Analyst | 3.2/5 | Evaluated | - | [2](reports/002-beta-2026-12-02.md) | |
| 3 | 2026-12-03 | =HYPERLINK("x") | +Lead | 4.0/5 | Applied | - | | |
| 4 | 2026-12-04 | Delta | Dev | 3.8/5 | Rejected | - | | |
`;
const REPORT = (url) => `# Alpha report\n\n**URL:** ${url}\n**Score:** 4.5/5\n**Archetype:** Builder\n**Legitimacy:** High\n\n## A) Summary\nA fine role.\n`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

async function app(extra = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/applications.md': TRACKER,
    'career/reports/001-alpha-2026-12-01.md': REPORT('https://example.com/job/1'),
    'career/reports/002-beta-2026-12-02.md': REPORT('javascript:alert(1)'),
    ...extra,
  });
  const a = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  return { ...a, dataDir: t.dataDir, done: async () => { await a.close(); t.cleanup(); } };
}

function raw(port, path) {
  return import('node:http').then(({ request }) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { Host: `localhost:${port}` }, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail); req.end();
  }));
}

test('csvCell guards formulas and quotes', () => {
  for (const c of ['=1+1', '+1', '-1', '@x', '\tx', '\rx']) assert.ok(csvCell(c).replace(/^"/, '').startsWith("'"), c);
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(4), '4');
  assert.equal(toCsv(['A', 'B'], [[1, 'x,y']]), 'A,B\r\n1,"x,y"\r\n');
});

test('CSV: all rows, quoting, formula guard, posting link only https', async () => {
  const a = await app();
  const r = await get(a.port, '/career/applications.csv');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/csv/);
  assert.match(r.headers['content-disposition'], /^attachment; filename="my-jobs\.csv"$/);
  const rows = parseCsv(r.body);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((x) => x.number), ['4', '3', '2', '1']); // newest first
  assert.equal(rows[3].company, 'Alpha, Inc');
  assert.equal(rows[3]['posting link'], 'https://example.com/job/1');
  assert.equal(rows[2]['posting link'], ''); // javascript: link dropped
  assert.equal(rows[1].company, `'=HYPERLINK("x")`);
  assert.equal(rows[1].role, "'+Lead");
  assert.ok(!r.body.split('\r\n').some((l) => /^[=+@]/.test(l)));
  await a.done();
});

test('CSV: same filter and sort as the query, across pages', async () => {
  const a = await app();
  const names = async (qs) => parseCsv((await get(a.port, `/career/applications.csv${qs}`)).body).map((x) => x.number);
  assert.deepEqual(await names('?status=Applied'), ['3', '1']);
  assert.deepEqual(await names('?min=4'), ['3', '1']);
  assert.deepEqual(await names('?min=4.5'), ['1']);
  assert.deepEqual(await names('?q=beta'), ['2']);
  assert.deepEqual(await names('?sort=score&dir=desc'), ['1', '3', '4', '2']);
  assert.deepEqual(await names('?sort=company&dir=desc&size=25&page=2'), ['4', '2', '1', '3']);
  assert.deepEqual(await names('?sort=bogus&status=Nope'), ['4', '3', '2', '1']);
  await a.done();
});

test('CSV: more rows than one page all come out', async () => {
  const lines = Array.from({ length: 130 }, (_, i) => `| ${i + 1} | 2026-12-01 | Co${i + 1} | Dev | 4.0/5 | Applied | - | | |`);
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/applications.md': `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n${lines.join('\n')}\n` });
  const a = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  const r = await get(a.port, '/career/applications.csv?size=25&page=3');
  assert.equal(parseCsv(r.body).length, 130);
  await a.close(); t.cleanup();
});

test('CSV: no tracker gives only the header line', async () => {
  const a = await startApp();
  const r = await get(a.port, '/career/applications.csv');
  assert.equal(r.status, 200);
  assert.equal(r.body.trim().split('\r\n').length, 1);
  await a.close();
});

test('PDF: 200 end to end with the right headers, 404 when missing', async () => {
  const a = await app({ 'career/output/cv-alpha-001.pdf': PDF, 'career/output/cover-001-alpha.pdf': PDF });
  const r = await raw(a.port, '/career/applications/1/pdf/cv');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/pdf');
  assert.equal(r.headers['content-disposition'], 'inline; filename="cv-alpha-001.pdf"');
  assert.equal(r.headers['content-security-policy'], "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'none'");
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.ok(r.body.equals(PDF));
  const c = await raw(a.port, '/career/applications/1/pdf/cover');
  assert.equal(c.status, 200);
  assert.equal((await raw(a.port, '/career/applications/2/pdf/cv')).status, 404);
  assert.equal((await raw(a.port, '/career/applications/1/pdf/other')).status, 404);
  await a.done();
});

test('PDF: a file that is not a PDF is not served', async () => {
  const a = await app({ 'career/output/cv-x-001.pdf': 'plain text, not a pdf' });
  assert.equal((await raw(a.port, '/career/applications/1/pdf/cv')).status, 404);
  await a.done();
});

test('Compare: 0, 1, 2, 3 and 4 numbers', async () => {
  const a = await app({ 'career/output/cv-alpha-001.pdf': PDF });
  const page = (qs) => get(a.port, `/career/compare${qs}`);
  for (const qs of ['', '?n=1']) {
    const r = await page(qs);
    assert.equal(r.status, 200);
    assert.match(r.body, /at least 2/);
  }
  const two = (await page('?n=1&n=2')).body;
  assert.match(two, /Alpha, Inc/); assert.match(two, /Beta Co/);
  assert.match(two, /href="https:\/\/example\.com\/job\/1" target="_blank" rel="noopener noreferrer"/);
  assert.ok(!two.includes('javascript:'));
  assert.match(two, /Builder/); assert.match(two, /\/career\/applications\/1\/pdf\/cv/);
  const three = (await page('?n=1&n=2&n=3')).body;
  assert.match(three, /=HYPERLINK/); assert.match(three, /No report could be read/);
  const four = (await page('?n=1&n=2&n=3&n=4')).body;
  assert.match(four, /at most 3/); assert.ok(!four.includes('Beta Co'));
  const odd = (await page('?n=1&n=99&n=abc&n=1')).body;
  assert.match(odd, /Fewer than 2/);
  const gone = (await page('?n=1&n=2&n=99')).body;
  assert.match(gone, /Not found in the tracker: 99/);
  await a.done();
});

test('Compare: html in data is escaped', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/applications.md': `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | <script>x</script> | <b>r</b> | 4/5 | Applied | - | | |\n| 2 | 2026-12-01 | B | R | 4/5 | Applied | - | | |\n` });
  const a = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  const r = await get(a.port, '/career/compare?n=1&n=2');
  assert.ok(!r.body.includes('<script>x'));
  assert.match(r.body, /&lt;script&gt;/);
  await a.close(); t.cleanup();
});
