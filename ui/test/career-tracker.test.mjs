import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import {
  readTracker, statusCounts, summary, progress, scoreBuckets, parseListQuery, filterRows,
  STATUS_ORDER, reportNumFromCell,
} from '../src/data/tracker.mjs';
import { latestReports, reportsSince, findReport } from '../src/data/reports.mjs';

function temp(files) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-ui-')));
  for (const [rel, text] of Object.entries(files)) {
    const full = join(base, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return { dir: base, done: () => rmSync(base, { recursive: true, force: true }) };
}

const WITH_VIA = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | Site | Engineer | 4.2/5 | Applied | x | [001](reports/001-example-2026-12-01.md) | sent |
| 2 | 2026-12-02 | Sample Ltd | Agency | Lead | N/A | responded | x | [2] | call |
| 3 | 2026-12-03 | Demo Inc | | Lead | 3.0/5 | Interview | x | | |
| 4 | 2026-12-04 | Test GmbH | | Lead | 4.8/5 | Offer | x | | |
| 5 | 2026-12-05 | Odd Corp | | Lead | 2.0/5 | Rejected | x | | |
| 6 | 2026-12-06 | Fresh Co | | Dev | 3.9/5 | Evaluated | x | | |
| 7 | 2026-12-07 | Ghost Co | | Dev | 7/5 | Ghosted | x | | |
`;

test('tracker with the Via column, parsed by header name', () => {
  const t = temp({ 'career/data/applications.md': WITH_VIA });
  const rows = readTracker(t.dir);
  t.done();
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], {
    num: 1, date: '2026-12-01', company: 'Example Co', via: 'Site', role: 'Engineer',
    score: 4.2, scoreText: '4.2/5', status: 'Applied', reportNum: 1, notes: 'sent', pdf: 'x', url: '',
  });
  assert.equal(rows[1].status, 'Responded');
  assert.equal(rows[1].score, null);
  assert.equal(rows[1].scoreText, 'N/A');
  assert.equal(rows[1].reportNum, 2);
  assert.equal(rows[6].score, null, 'score above 5 is not a score');
  assert.equal(rows[6].status, 'Ghosted');
});

test('tracker without Via, columns in another order, with Location, in career/ not career/data/', () => {
  const t = temp({
    'career/applications.md': `| Status | # | Location | Notes | Company | Role | Date |
|---|---|---|---|---|---|---|
| Applied | 12 | Berlin | hi | Example Co | Engineer | 2026-11-30 |
`,
  });
  const rows = readTracker(t.dir);
  t.done();
  assert.deepEqual(rows, [{
    num: 12, date: '2026-11-30', company: 'Example Co', via: '', role: 'Engineer',
    score: null, scoreText: '', status: 'Applied', reportNum: null, notes: 'hi', pdf: '', url: '',
  }]);
});

test('no tracker file gives null, no table gives empty', () => {
  const a = temp({});
  const b = temp({ 'career/data/applications.md': '# nothing here\n' });
  assert.equal(readTracker(a.dir), null);
  assert.deepEqual(readTracker(b.dir), []);
  a.done(); b.done();
});

test('status counts, summary, progress, buckets', () => {
  const t = temp({ 'career/data/applications.md': WITH_VIA });
  const rows = readTracker(t.dir);
  t.done();
  assert.deepEqual(statusCounts(rows).map((x) => `${x.status}:${x.count}`),
    ['Evaluated:1', 'Applied:1', 'Responded:1', 'Interview:1', 'Offer:1', 'Rejected:1', 'Ghosted:1']);
  assert.ok(STATUS_ORDER.includes('SKIP'));
  const s = summary(rows);
  assert.equal(s.total, 7);
  assert.equal(s.active, 4);
  assert.equal(s.scored, 5);
  assert.equal(s.averageText, '3.6'); // (4.2+3+4.8+2+3.9)/5 = 3.58
  assert.equal(summary([]).averageText, 'No scores yet');
  const p = progress(rows);
  assert.equal(p.base, 5);
  assert.deepEqual(p.replied, { count: 3, percent: 60 });
  assert.deepEqual(p.interviewed, { count: 2, percent: 40 });
  assert.deepEqual(p.offered, { count: 1, percent: 20 });
  assert.deepEqual(progress([]).replied, { count: 0, percent: 0 });
  const b = scoreBuckets(rows);
  assert.deepEqual(b.map((x) => x.count), [1, 1, 1, 1, 1, 2]);
  assert.equal(b[0].label, '4.5 to 5');
  assert.equal(b[0].max, 2);
});

test('bucket edges', () => {
  const mk = (score) => ({ score });
  const b = scoreBuckets([mk(4.5), mk(4.4), mk(4.0), mk(3.9), mk(3.5), mk(3.4), mk(3.0), mk(2.9), mk(0)]);
  assert.deepEqual(b.map((x) => x.count), [1, 2, 2, 2, 2, 0]);
});

const ROWS = [
  { num: 1, date: '2026-12-01', company: 'Alpha Co', via: 'Site', role: 'Engineer', score: 3, status: 'Applied', notes: 'sent' },
  { num: 2, date: '2026-12-05', company: 'beta Ltd', via: 'Agency', role: 'Lead', score: 4.5, status: 'Interview', notes: 'a.b (c)' },
  { num: 3, date: '2026-11-20', company: 'Gamma', via: '', role: 'Dev', score: null, status: 'Ghosted', notes: '' },
];

test('query: defaults, unknown status, bad sort, duplicate keys, other keys', () => {
  assert.deepEqual(parseListQuery(new URLSearchParams(''), ROWS), { q: '', status: '', sort: 'num', notes: [] });
  const u = parseListQuery(new URLSearchParams('status=Nope&sort=evil&x=1'), ROWS);
  assert.equal(u.status, '');
  assert.equal(u.sort, 'num');
  assert.equal(u.notes.length, 2);
  assert.equal(parseListQuery('status=interview', ROWS).status, 'Interview');
  assert.equal(parseListQuery('status=ghosted', ROWS).status, 'Ghosted', 'a status present in the tracker');
  assert.equal(parseListQuery('status=Hired', ROWS).status, 'Hired', 'canonical but absent');
  assert.equal(parseListQuery('q=first&q=second&sort=date&sort=score').q, 'first');
  assert.equal(parseListQuery('q=first&q=second&sort=date&sort=score').sort, 'date');
});

test('query: q is trimmed, cleaned, cut to 100, and never a regular expression', () => {
  assert.equal(parseListQuery('q=' + encodeURIComponent('  a\u0000b\u0007c \n')).q, 'abc');
  assert.equal(parseListQuery('q=' + 'x'.repeat(500)).q.length, 100);
  const script = parseListQuery('q=' + encodeURIComponent('<script>alert(1)</script>')).q;
  assert.equal(script, '<script>alert(1)</script>', 'kept as text; the page escapes it');
  assert.deepEqual(filterRows(ROWS, { q: script, status: '', sort: 'num' }), []);
  assert.deepEqual(filterRows(ROWS, { q: '.*', status: '', sort: 'num' }), []);
  assert.deepEqual(filterRows(ROWS, { q: '((', status: '', sort: 'num' }), []);
  assert.deepEqual(filterRows(ROWS, { q: 'a.b (c', status: '', sort: 'num' }).map((r) => r.num), [2]);
});

test('filter and sort', () => {
  const f = (q) => filterRows(ROWS, { q: '', status: '', sort: 'num', ...q }).map((r) => r.num);
  assert.deepEqual(f({}), [1, 2, 3]);
  assert.deepEqual(f({ q: 'BETA' }), [2]);
  assert.deepEqual(f({ q: 'agency' }), [2]);
  assert.deepEqual(f({ q: 'ghost' }), [3], 'matches status text');
  assert.deepEqual(f({ status: 'Applied' }), [1]);
  assert.deepEqual(f({ sort: 'date' }), [2, 1, 3]);
  assert.deepEqual(f({ sort: 'score' }), [2, 1, 3]);
  assert.deepEqual(f({ sort: 'company' }), [1, 2, 3]);
  assert.deepEqual(ROWS.map((r) => r.num), [1, 2, 3], 'input not reordered');
});

test('report number from a cell', () => {
  assert.equal(reportNumFromCell('[001](reports/001-x-2026-12-01.md)'), 1);
  assert.equal(reportNumFromCell('[9](reports/0042-x-2026-12-01.md)'), 42, 'target wins over text');
  assert.equal(reportNumFromCell('[0007]'), 7);
  assert.equal(reportNumFromCell('[a](../../x.md)'), null);
  assert.equal(reportNumFromCell(''), null);
  assert.equal(reportNumFromCell('x'), null);
});

const REPORTS = {
  'career/reports/001-example-2026-12-01.md': '# Example Co: Engineer\n\n**Score:** 4.2/5\n\nBody text.\n',
  'career/reports/002-sample-2026-12-02.md': '# Sample Ltd\n\nBody two.\n',
  'career/reports/007-first-2026-11-01.md': '# Old seven\n',
  'career/reports/007-second-2026-12-05.md': '# New seven\n',
  'career/reports/notes.md': '# not a report\n',
  'career/reports/12345678-big-2026-12-01.md': '# too many digits\n',
};

test('reports: list, newest first, bad names skipped', () => {
  const t = temp(REPORTS);
  const all = latestReports(t.dir, 100);
  t.done();
  assert.deepEqual(all.map((r) => r.name), [
    '007-second-2026-12-05.md', '002-sample-2026-12-02.md', '001-example-2026-12-01.md', '007-first-2026-11-01.md',
  ]);
  assert.deepEqual(all[2], { name: '001-example-2026-12-01.md', num: 1, date: '2026-12-01', title: 'Example Co: Engineer', score: '4.2/5' });
});

test('reports: latest is limited', () => {
  const files = {};
  for (let i = 1; i <= 12; i++) files[`career/reports/${String(i).padStart(3, '0')}-x-2026-12-${String(i).padStart(2, '0')}.md`] = `# R${i}\n`;
  const t = temp(files);
  const l = latestReports(t.dir);
  t.done();
  assert.equal(l.length, 10);
  assert.equal(l[0].num, 12);
  const none = temp({});
  assert.equal(latestReports(none.dir).length, 0);
  none.done();
});

test('report found by link target and by link text, leading zeros, newest of two', () => {
  const t = temp(REPORTS);
  const byTarget = findReport(t.dir, { reportNum: reportNumFromCell('[x](reports/001-example-2026-12-01.md)') });
  assert.equal(byTarget.state, 'ok');
  assert.equal(byTarget.name, '001-example-2026-12-01.md');
  assert.match(byTarget.text, /Body text/);
  const byText = findReport(t.dir, { reportNum: reportNumFromCell('[0002]') });
  assert.equal(byText.name, '002-sample-2026-12-02.md');
  const dup = findReport(t.dir, { reportNum: reportNumFromCell('[7]') });
  assert.equal(dup.name, '007-second-2026-12-05.md');
  assert.equal(findReport(t.dir, { reportNum: 99 }).state, 'missing');
  assert.equal(findReport(t.dir, { reportNum: null }).state, 'none');
  t.done();
});

test('a report cell with ../../x.md never touches that path', () => {
  const t = temp({ ...REPORTS, 'x.md': '# outside secret\n' });
  const num = reportNumFromCell('[a](../../x.md)');
  assert.equal(num, null);
  assert.equal(findReport(t.dir, { reportNum: num }).state, 'none');
  // Even a hostile row object cannot name a file: only an integer number is used.
  assert.equal(findReport(t.dir, { reportNum: '../../x', report: '../../x.md' }).state, 'none');
  t.done();
});

test('a report over 5 MB gives the too-big state', () => {
  const t = temp({ 'career/reports/003-big-2026-12-03.md': '# big\n' + 'a'.repeat(5 * 1024 * 1024 + 10) });
  const r = findReport(t.dir, { reportNum: 3 });
  t.done();
  assert.deepEqual(r, { state: 'too-big', name: '003-big-2026-12-03.md' });
});

test('reportsSince: day 30 is in, day 31 is out, undated files are left out', () => {
  const today = '2026-12-09';
  const t = temp({
    'career/reports/001-in-2026-11-09.md': '# In\n',
    'career/reports/002-out-2026-11-08.md': '# Out\n',
    'career/reports/003-today-2026-12-09.md': '# Today\n',
    'career/reports/004-undated.md': '# Undated\n',
  });
  const from = '2026-11-09'; // today minus 30 days
  const got = reportsSince(t.dir, from).map((r) => r.num);
  t.done();
  assert.deepEqual(got, [3, 1]);
  assert.equal(today > from, true);
});

test('reportsSince opens only the files inside the window', () => {
  const t = temp({
    'career/reports/001-old-2026-01-01.md': '# Old\n' + 'a'.repeat(5 * 1024 * 1024 + 10), // too big, but outside the window
    'career/reports/002-new-2026-12-05.md': '# New\n',
  });
  const got = reportsSince(t.dir, '2026-11-09');
  t.done();
  assert.deepEqual(got.map((r) => r.num), [2]);
});

test('readTracker keeps the PDF and URL cells as text (any header case)', () => {
  const t = temp({ 'career/data/applications.md': '| # | Company | Status | pdf | URL |\n|---|---|---|---|---|\n| 1 | Example Co | Applied | yes | https://example.com/j/1 |\n| 2 | Other Co | Applied | | |\n' });
  const rows = readTracker(t.dir);
  t.done();
  assert.equal(rows[0].pdf, 'yes');
  assert.equal(rows[0].url, 'https://example.com/j/1');
  assert.equal(rows[1].pdf, '');
  assert.equal(rows[1].url, '');
});
