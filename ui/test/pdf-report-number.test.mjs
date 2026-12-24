// PDFs follow the REPORT number, not the tracker number. Made-up data in a temp folder only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { render as pdfPage } from '../src/pages/career-pdf.mjs';
import { render as comparePage } from '../src/pages/career-compare.mjs';
import { render as csvPage } from '../src/pages/career-csv.mjs';
import { render as applicationsPage } from '../src/pages/career-applications.mjs';
import { render as applicationPage } from '../src/pages/career-application.mjs';
import { postingUrl } from '../src/data/posting-url.mjs';

const HEAD = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n';
// Tracker 1 has no report. Tracker 2 holds report 1, tracker 3 holds report 2.
const TRACKER = HEAD
  + '| 1 | 2026-12-01 | NoReport Co | Dev | 4/5 | Applied | - | | |\n'
  + '| 2 | 2026-12-02 | Alpha Co | Dev | 4/5 | Applied | - | [1](reports/001-alpha-2026-12-02.md) | |\n'
  + '| 3 | 2026-12-03 | Beta Co | Dev | 4/5 | Applied | - | [2](reports/002-beta-2026-12-03.md) | |\n';
const rep = (url) => `# R\n\n**URL:** ${url}\n**Score:** 4/5\n\n## A) Summary\nText.\n`;
const FILES = {
  'career/applications.md': TRACKER,
  'career/reports/001-alpha-2026-12-02.md': rep('http://alpha.example/job'),
  'career/reports/002-beta-2026-12-03.md': rep('https://beta.example/job'),
  'career/output/cv-001-alpha.pdf': '%PDF-1.4 ALPHA-CV',
  'career/output/cv-002-beta.pdf': '%PDF-1.4 BETA-CV',
  'career/output/cover-002-beta.pdf': '%PDF-1.4 BETA-COVER',
};
const setup = (extra = {}) => { const t = makeTemp(); writeFiles(t.dataDir, { ...FILES, ...extra }); return t; };
const pdf = (t, num, kind) => pdfPage({ dataDir: t.dataDir, params: { num, kind } });

test('PDF route maps tracker number to report number, never the other way', async () => {
  const t = setup();
  const a = await pdf(t, 2, 'cv');
  assert.equal(a.status, 200); assert.match(a.body.toString(), /ALPHA-CV/);
  const b = await pdf(t, 3, 'cv');
  assert.match(b.body.toString(), /BETA-CV/);
  assert.match((await pdf(t, 3, 'cover')).body.toString(), /BETA-COVER/);
  assert.equal((await pdf(t, 2, 'cover')).status, 404);
  // tracker 1 has no report: it must not get report 1's file, and 9 does not exist
  assert.equal((await pdf(t, 1, 'cv')).status, 404);
  assert.equal((await pdf(t, 9, 'cv')).status, 404);
  t.cleanup();
});

test('duplicate tracker numbers are refused', async () => {
  const t = setup({ 'career/applications.md': TRACKER + '| 2 | 2026-12-04 | Dup Co | Dev | 4/5 | Applied | - | [2](reports/002-beta-2026-12-03.md) | |\n' });
  assert.equal((await pdf(t, 2, 'cv')).status, 404);
  assert.equal((await pdf(t, 3, 'cv')).status, 200);
  t.cleanup();
});

test('application page links PDFs only through the report number', async () => {
  const t = setup();
  const none = await applicationPage({ dataDir: t.dataDir, params: { num: 1 }, today: '2026-12-09', query: new URLSearchParams() });
  assert.doesNotMatch(none.body.__html, /pdf\/cv/);
  const a = await applicationPage({ dataDir: t.dataDir, params: { num: 2 }, today: '2026-12-09', query: new URLSearchParams() });
  assert.match(a.body.__html, /applications\/2\/pdf\/cv/);
  assert.doesNotMatch(a.body.__html, /applications\/2\/pdf\/cover/);
  t.cleanup();
});

test('compare, CSV and Pipeline PDF column and sort use the report number', async () => {
  const t = setup();
  const cmp = (await comparePage({ dataDir: t.dataDir, query: new URLSearchParams('n=1&n=2&n=3') })).body.__html;
  assert.doesNotMatch(cmp, /applications\/1\/pdf/);
  assert.match(cmp, /applications\/2\/pdf\/cv/);
  assert.match(cmp, /applications\/3\/pdf\/cover/);
  assert.doesNotMatch(cmp, /http:\/\/alpha\.example/); // http posting links are not shown
  const csv = (await csvPage({ dataDir: t.dataDir, query: new URLSearchParams() })).body.trim().split('\r\n');
  const by = Object.fromEntries(csv.slice(1).map((l) => [l.split(',')[0], l.split(',')]));
  assert.equal(by['1'][7], 'no'); assert.equal(by['2'][7], 'yes'); assert.equal(by['3'][7], 'yes');
  assert.equal(by['2'][4], ''); // http link refused
  assert.equal(by['3'][4], 'https://beta.example/job');
  const list = (await applicationsPage({ dataDir: t.dataDir, query: new URLSearchParams('sort=pdf&dir=desc'), today: '2026-12-09', csrf: 'x' })).body.__html;
  assert.match(list, /NoReport Co[\s\S]*?data-label="Files" class="c-files">(?:<span[^>]*>)?No link saved(?:<\/span>)?<\/td>/);
  assert.ok(list.indexOf('NoReport Co') > list.indexOf('Alpha Co')); // rows with a PDF first
  t.cleanup();
});

test('postingUrl: row link first, https only, else the report', () => {
  const t = setup();
  assert.equal(postingUrl(t.dataDir, { url: 'https://own.example/x', reportNum: 2 }), 'https://own.example/x');
  assert.equal(postingUrl(t.dataDir, { url: 'http://own.example/x', reportNum: 2 }), 'https://beta.example/job');
  assert.equal(postingUrl(t.dataDir, { url: '', reportNum: 1 }), '');
  assert.equal(postingUrl(t.dataDir, { url: '', reportNum: null }), '');
  t.cleanup();
});
