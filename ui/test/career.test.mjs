import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { makeTemp, writeFiles, startApp, get, TODAY } from './helpers.mjs';
import { addDays } from '../src/dates.mjs';

const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ago = (n) => addDays(TODAY, -n);

const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | ${ago(8)} | Example Co | Site | Engineer | 4.6/5 | Applied | x | [1](reports/001-example-${ago(5)}.md) | sent |
| 2 | ${ago(2)} | Sample Ltd | Site | Engineer | 3.5/5 | applied | x | x | |
| 3 | ${ago(20)} | Demo Inc | Site | Lead | 4.2/5 | Responded | x | x | phone call booked ${addDays(TODAY, 3)} 9:30; other |
| 4 | ${ago(40)} | Test GmbH | Site | Lead | 2.0/5 | Interview | x | x | |
| 5 | ${ago(50)} | Odd Corp | Site | Lead | N/A | Rejected | x | x | |
| 6 | ${ago(60)} | Spec Co | Site | Lead | 3.1/5 | Evaluated | x | x | |
| 7 | ${ago(60)} | Big Co | Site | Lead | 4.0/5 | Offer | x | x | |
| 8 | ${ago(60)} | Odd Two | Site | Lead | 4.0/5 | Ghosted & Gone | x | x | |
`;
const FOLLOWUPS = `| appNum | date | channel | contact | notes |
|---|---|---|---|---|
| 3 | ${ago(1)} | Email | a@example.com | asked |
`;

async function page(files, path = '/career') {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, path);
    assert.equal(r.status, 200);
    return r.body;
  } finally {
    await app.close();
    t.cleanup();
  }
}

const full = () => ({
  'career/data/applications.md': TRACKER,
  'career/data/follow-ups.md': FOLLOWUPS,
  [`career/reports/001-example-${ago(5)}.md`]:'# Evaluation: Example Report\n\n**Score:** 4.6/5\n',
});

test('old data file is gone', () => {
  assert.equal(existsSync(new URL('../src/data/career.mjs', import.meta.url)), false);
});

test('summary numbers', async () => {
  const body = plain(await page({ ...full(), 'career/data/active-interviews.md': '' }));
  assert.match(body, /8 Applications/);
  assert.match(body, /5 Active \(Applied, Responded, Assessment, Interview, Offer\)/);
  assert.match(body, /1 Interviews in the next 14 days/);
  // 7 scored rows: 25.4 / 7
  assert.match(body, /3\.6 Average score/);
});

test('pipeline links encode the status, canonical order first', async () => {
  const body = await page(full());
  assert.match(body, /href="\/career\/applications\?status=Applied"/);
  assert.match(body, /href="\/career\/applications\?status=Ghosted%20%26%20Gone"/);
  const p = plain(body);
  assert.match(p, /Evaluated 1 Applied 2 Responded 1 Interview 1 Offer 1 Rejected 1 Ghosted &amp; Gone 1/);
});

test('rough progress counts', async () => {
  const p = plain(await page(full()));
  assert.match(p, /Rough, from current status only/);
  // base: Applied x2, Responded, Interview, Offer, Rejected = 6
  assert.match(p, /Of 6 applications/);
  assert.match(p, /Got a reply 3 \(50%\)/);
  assert.match(p, /Reached interview 2 \(33%\)/);
  assert.match(p, /Reached offer 1 \(17%\)/);
});

test('interviews list with link to the application', async () => {
  const body = await page(full());
  const p = plain(body);
  assert.match(p, new RegExp(`${addDays(TODAY, 3)} Demo Inc Lead 09:30`));
  assert.match(body, /href="\/career\/applications\/3"/);
});

test('activity, buckets and latest reports with detail link', async () => {
  const body = await page(full());
  const p = plain(body);
  assert.match(p, /Follow-up sent Demo Inc \(Email\)/);
  assert.match(p, /Added Sample Ltd: Engineer/);
  assert.match(p, /Report written Report 1: Evaluation: Example Report/);
  assert.doesNotMatch(p.slice(p.indexOf('Recent activity'), p.indexOf('Score distribution')), /Odd Corp/);
  assert.match(p, /4\.5 to 5 1 .*4\.0 to 4\.4 3 .*3\.5 to 3\.9 1 .*3\.0 to 3\.4 1 .*Below 3\.0 1 .*No score 1/);
  assert.match(body, /<meter min="0" max="3" value="3">/);
  assert.match(body, /<a href="\/career\/applications\/1">Evaluation: Example Report<\/a>/);
});

test('sub menu is shown', async () => {
  const body = await page(full());
  assert.match(body, /<nav class="sec" aria-label="Job hunt"><a href="\/career" aria-current="page">Today<\/a><a href="\/career\/applications">/);
});

test('exports appLink and warningNotes', async () => {
  const m = await import('../src/pages/career.mjs');
  assert.equal(typeof m.appLink, 'function');
  assert.equal(typeof m.warningNotes, 'function');
});

test('empty data folder shows empty states', async () => {
  const p = plain(await page({}));
  assert.match(p, /Only score a job/);
  assert.match(p, /Let Claude prepare the application/);
  assert.doesNotMatch(p, /0 Applications|Nothing waiting|No interviews booked|No reports yet/); // nothing saved yet: no long page of empty boxes
});

test('no old dashboard link or old module name in the output', async () => {
  for (const files of [{}, full()]) {
    const body = await page(files);
    assert.doesNotMatch(body, /localhost:3000/);
    assert.doesNotMatch(body, /job-search/i);
  }
});

test('data text is escaped', async () => {
  const body = await page({ 'career/data/applications.md': `| # | Company | Status |\n|---|---|---|\n| 1 | <script>x</script> | <b>Applied</b> |\n` }, '/career/applications');
  assert.doesNotMatch(body, /<script>x/);
  assert.match(body, /&lt;script&gt;x/);
});
