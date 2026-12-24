// Paste many jobs: the local parser. Made-up companies only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJobPaste, doubledTitle, splitLine, MAX_PASTE_JOBS, isLocalLink } from '../src/data/job-paste.mjs';

const PAGE = `Jobs where you're more likely to hear back
86 results
Staff Product Engineer (Verified job)Staff Product Engineer
Northwind Labs
Berlin (Hybrid)
4 school alumni work here
Saved
Senior Backend Engineer - Identity (Verified job)Senior Backend Engineer - Identity
Brightpay
Berlin
*
* Go, Postgres
3 connections work here
Posted 1 week ago1 week ago
Principal Engineer (Verified job)Principal Engineer
Northwind Labs
Berlin (Hybrid)
Be an early applicant
Posted 1 day ago1 day ago
Full-Stack Software EngineerFull-Stack Software Engineer
quilty.io
Berlin
1 company alumni works here
Viewed
…`;

test('a copied results page: title, company, city and age, with the page noise dropped', () => {
  const r = parseJobPaste(PAGE);
  assert.equal(r.mode, 'many');
  assert.equal(r.total, 4);
  assert.deepEqual(r.jobs.map((j) => [j.title, j.company, j.location, j.posted]), [
    ['Staff Product Engineer', 'Northwind Labs', 'Berlin (Hybrid)', ''],
    ['Senior Backend Engineer - Identity', 'Brightpay', 'Berlin', '1 week ago'],
    ['Principal Engineer', 'Northwind Labs', 'Berlin (Hybrid)', '1 day ago'],
    ['Full-Stack Software Engineer', 'quilty.io', 'Berlin', ''],
  ]);
  assert.deepEqual(r.ignored, ["Jobs where you're more likely to hear back", '86 results', '…']);
  for (const j of r.jobs) assert.equal(j.url, '');
});

test('the doubled title with and without the Verified job tag', () => {
  assert.equal(doubledTitle('Data Engineer (Verified job)Data Engineer'), 'Data Engineer');
  assert.equal(doubledTitle('Data EngineerData Engineer'), 'Data Engineer');
  assert.equal(doubledTitle('Data Engineer'), '');
  assert.equal(doubledTitle('Saved'), '');
});

test('a plain list: comma, tab, bar, " at " and dashes', () => {
  const r = parseJobPaste('Backend Engineer, Brightpay, Berlin\nData Engineer at Lumen Data (Remote)\nSRE | Coinpath | Berlin, 2 days ago\nPlatform Engineer\tFreshbox\tHamburg\nSenior Engineer - Payments - Zalto - Munich');
  assert.deepEqual(r.jobs.map((j) => [j.title, j.company, j.location, j.posted]), [
    ['Backend Engineer', 'Brightpay', 'Berlin', ''],
    ['Data Engineer', 'Lumen Data', 'Remote', ''],
    ['SRE', 'Coinpath', 'Berlin', '2 days ago'],
    ['Platform Engineer', 'Freshbox', 'Hamburg', ''],
    ['Senior Engineer - Payments', 'Zalto', 'Munich', ''],
  ]);
  assert.equal(splitLine('just words'), null);
});

test('one link alone keeps Apply for me; a text without jobs is none', () => {
  assert.deepEqual(parseJobPaste('  https://jobs.example.com/apply/1  ').mode, 'one-link');
  assert.equal(parseJobPaste('https://jobs.example.com/apply/1').url, 'https://jobs.example.com/apply/1');
  const none = parseJobPaste('hello there\nhow are you');
  assert.equal(none.mode, 'none');
  assert.equal(none.jobs.length, 0);
  assert.equal(parseJobPaste('').mode, 'none');
});

test('an alert email with LinkedIn links: one job per link, named by the lines above', () => {
  const mail = `Senior Backend Engineer
Brightpay
Berlin, Germany
https://www.linkedin.com/comm/jobs/view/4100000001/?trk=eml
Staff Engineer
Lumen Data
Remote
https://www.linkedin.com/comm/jobs/view/4100000002/?trk=eml`;
  const r = parseJobPaste(mail);
  assert.equal(r.mode, 'many');
  assert.deepEqual(r.jobs.map((j) => [j.title, j.company, j.url]), [
    ['Senior Backend Engineer', 'Brightpay', 'https://www.linkedin.com/jobs/view/4100000001'],
    ['Staff Engineer', 'Lumen Data', 'https://www.linkedin.com/jobs/view/4100000002'],
  ]);
});

test('a list of other links: each link is a job, named by its line', () => {
  const r = parseJobPaste('Backend Engineer, Brightpay https://jobs.example.com/a\nhttps://jobs.example.org/b');
  assert.equal(r.jobs.length, 2);
  assert.equal(r.jobs[0].company, 'Brightpay');
  assert.equal(r.jobs[1].url, 'https://jobs.example.org/b');
});

test('at most 50 jobs are read; the rest come back as extra; repeats count once', () => {
  const lines = Array.from({ length: 60 }, (_, i) => `Engineer ${i}, Company ${i}, Berlin`);
  lines.push('Engineer 0, Company 0, Berlin');
  const r = parseJobPaste(lines.join('\n'));
  assert.equal(r.total, 60);
  assert.equal(r.jobs.length, MAX_PASTE_JOBS);
  assert.equal(r.extra.length, 10);
});

test('links to this Mac or a home network are dropped, and ignored lines are cut short', () => {
  const p = parseJobPaste(`Backend Engineer at Zalto\thttp://192.168.1.5/admin\nPlatform Engineer at Coinpath\thttps://coinpath.example/jobs/2\n${'x'.repeat(5000)}`);
  const zalto = p.jobs.find((j) => /Zalto/.test(j.company + j.title));
  assert.ok(!zalto || zalto.url === '');
  assert.ok(p.ignored.every((l) => l.length <= 200));
  assert.equal(isLocalLink('http://localhost:4100/x'), true);
  assert.equal(isLocalLink('https://jobs.zalto.example/1'), false);
  assert.notEqual(parseJobPaste('http://127.0.0.1/job').mode, 'one-link');
});
