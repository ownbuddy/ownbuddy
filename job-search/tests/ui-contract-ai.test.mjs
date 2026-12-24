// tests/ui-contract-ai.test.mjs: ui-write save-evaluation and save-cv-pdf on made-up data in a temp folder.
// save-evaluation: the report is saved and the made-up tracker gets the row. save-cv-pdf: a tiny HTML becomes a PDF in output/.
// Made-up data only (Example Co, example.com). Never touches real data.
//
// Run:  node --test tests/ui-contract-ai.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let career;
let lifeData;
// Chromium for the PDF test lives under the real home; the test's own HOME is a temp folder, so say where it is.
const BROWSERS = [join(homedir(), 'Library', 'Caches', 'ms-playwright'), join(homedir(), '.cache', 'ms-playwright')].find((p) => existsSync(p));

const REPORT = [
  '# Evaluation: Example Co — Backend Engineer',
  '',
  '**Score:** 4.2/5',
  '',
  '## Machine Summary',
  '',
  '```yaml',
  'company: Example Co',
  'role: Backend Engineer',
  'score: 4.2',
  '```',
  '',
  '## Block A',
  '',
  'Made-up summary.',
  '',
].join('\n');

function write(args, { input } = {}) {
  return spawnSync(process.execPath, [join(ROOT, 'ui-write.mjs'), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 90000, input,
    env: {
      PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: career, LANG: 'en_US.UTF-8', NO_COLOR: '1',
      JOB_SEARCH_DATA_DIR: career, OWNBUDDY_DATA_DIR: lifeData, ...(BROWSERS ? { PLAYWRIGHT_BROWSERS_PATH: BROWSERS } : {}),
    },
  });
}

before(() => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ui-contract-ai-')));
  career = join(base, 'career');
  lifeData = base;
  for (const d of ['data', 'reports', 'config', 'output', 'batch/tracker-additions']) mkdirSync(join(career, d), { recursive: true });
  mkdirSync(join(lifeData, 'ui-state', 'runs', '20261210-101500-0123abcd'), { recursive: true });
  writeFileSync(join(career, 'cv.md'), '# Example Person\n\nMade-up CV.\n');
  writeFileSync(join(career, 'config', 'profile.yml'), 'candidate:\n  full_name: Example Person\n');
  writeFileSync(join(career, 'data', 'applications.md'), [
    '# Applications Tracker', '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|', '',
  ].join('\n'));
});
after(() => rmSync(dirname(career), { recursive: true, force: true }));

const runDir = () => join(lifeData, 'ui-state', 'runs', '20261210-101500-0123abcd');

test('save-evaluation --dry-run changes nothing', () => {
  const file = join(runDir(), 'evaluation.json');
  writeFileSync(file, JSON.stringify({ markdown: REPORT, url: 'https://example.com/jobs/1', today: '2026-12-10' }));
  const r = write(['save-evaluation', '--in', file, '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.changed, false);
  assert.deepEqual(readdirSync(join(career, 'reports')), []);
});

test('save-evaluation refuses a report with no score, and a bad date', () => {
  const file = join(runDir(), 'bad.json');
  writeFileSync(file, JSON.stringify({ markdown: REPORT.replace('score: 4.2', 'score: lots').replace('**Score:** 4.2/5', ''), today: '2026-12-10' }));
  const r = write(['save-evaluation', '--in', file, '--json']);
  assert.equal(r.status, 1);
  assert.match(JSON.parse(r.stdout).error, /score/);
  writeFileSync(file, JSON.stringify({ markdown: REPORT, today: 'tomorrow' }));
  assert.equal(write(['save-evaluation', '--in', file, '--json']).status, 1);
});

test('save-evaluation saves the report and the tracker gets the row (input from stdin too)', () => {
  const r = write(['save-evaluation', '--json'], { input: JSON.stringify({ markdown: REPORT, url: 'https://example.com/jobs/1', today: '2026-12-10' }) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.changed, true);
  assert.equal(out.reportFile, `${out.num}-example-co-2026-12-10.md`);
  assert.ok(existsSync(join(career, 'reports', out.reportFile)));
  const tracker = readFileSync(join(career, 'data', 'applications.md'), 'utf8');
  assert.match(tracker, /Example Co/);
  assert.match(tracker, /Backend Engineer/);
  assert.match(tracker, /4\.2\/5/);
});

test('save-cv-pdf refuses a report that does not exist and a CV that was cut off', () => {
  const file = join(runDir(), 'cv.html');
  writeFileSync(file, '<!DOCTYPE html><html><body><p>Made-up CV</p></body></html>');
  const none = write(['save-cv-pdf', '--report', '999', '--in', file, '--json']);
  assert.equal(none.status, 1);
  assert.match(JSON.parse(none.stdout).error, /No report 999/);
  writeFileSync(file, '<html><body><p>cut off');
  const cut = write(['save-cv-pdf', '--report', '1', '--in', file, '--json']);
  assert.equal(cut.status, 1);
  assert.match(JSON.parse(cut.stdout).error, /cut off/);
});

test('save-cv-pdf never replaces a PDF of the same name: the next one gets -2, then -3', () => {
  const file = join(runDir(), 'cv.html');
  writeFileSync(file, '<!DOCTYPE html><html><body><p>Made-up CV</p></body></html>');
  const num = readdirSync(join(career, 'reports')).find((f) => f.endsWith('.md')).slice(0, 3);
  const name = () => JSON.parse(write(['save-cv-pdf', '--report', num, '--in', file, '--dry-run', '--json']).stdout).pdf;
  const first = name();
  assert.match(first, /^output\/cv-.+-\d{4}-\d{2}-\d{2}\.pdf$/);
  mkdirSync(join(career, 'output'), { recursive: true });
  writeFileSync(join(career, first), 'earlier pdf');
  assert.equal(name(), first.replace(/\.pdf$/, '-2.pdf'));
  writeFileSync(join(career, first.replace(/\.pdf$/, '-2.pdf')), 'second pdf');
  assert.equal(name(), first.replace(/\.pdf$/, '-3.pdf'));
  assert.equal(readFileSync(join(career, first), 'utf8'), 'earlier pdf');
  rmSync(join(career, first));
  rmSync(join(career, first.replace(/\.pdf$/, '-2.pdf')));
  writeFileSync(join(career, first.replace(/\.pdf$/, '.html')), 'kept html'); // a kept HTML whose PDF was deleted still takes the name
  assert.equal(name(), first.replace(/\.pdf$/, '-2.pdf'));
  rmSync(join(career, first.replace(/\.pdf$/, '.html')));
});

test('save-cv-pdf makes a PDF in output/ from a tiny HTML (dry run first)', { skip: BROWSERS ? false : 'no Chromium installed for Playwright' }, () => {
  const file = join(runDir(), 'cv.html');
  writeFileSync(file, '<!DOCTYPE html><html><head><meta charset="utf-8"><title>CV</title></head><body><h1>Example Person</h1><p>Made-up tailored CV.</p></body></html>');
  const num = readdirSync(join(career, 'reports')).find((f) => f.endsWith('.md')).slice(0, 3);
  const dry = write(['save-cv-pdf', '--report', num, '--in', file, '--dry-run', '--json']);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.equal(JSON.parse(dry.stdout).changed, false);
  assert.deepEqual(readdirSync(join(career, 'output')), []);
  const r = write(['save-cv-pdf', '--report', num, '--name', 'a4', '--in', file, '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.match(out.pdf, /^output\/cv-example-person-\d{3}-example-co-\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.ok(readFileSync(join(career, out.pdf)).subarray(0, 4).toString() === '%PDF');
  assert.equal(out.html, out.pdf.replace(/\.pdf$/, '.html')); // the HTML is kept beside the PDF for CV Studio
  assert.match(readFileSync(join(career, out.html), 'utf8'), /Made-up tailored CV\./);
  assert.deepEqual(readdirSync(career).filter((n) => n.startsWith('.ui-pdf')), []); // the scratch folder is its own and is removed
});

// ---- save-cover-pdf ----
const COVER = {
  candidate: { name: 'Example Person', email: 'person@example.com', location: 'Example City' },
  letter: { role_title: 'Backend Engineer', company: 'Example Co', city: 'Example City', date: '2026-12-10',
    opening: 'I am writing about the Backend Engineer role.', profile_intro: 'I build small, steady services.',
    closing: 'Thank you for reading.' },
  user_inputs: ['made up'],
};
const reportNum = () => readdirSync(join(career, 'reports')).find((f) => f.endsWith('.md')).slice(0, 3);

test('save-cover-pdf refuses a missing report, a bad payload and a payload with no body', () => {
  const file = join(runDir(), 'cover-payload.json');
  writeFileSync(file, JSON.stringify(COVER));
  const none = write(['save-cover-pdf', '--report', '999', '--in', file, '--json']);
  assert.equal(none.status, 1);
  assert.match(JSON.parse(none.stdout).error, /No report 999/);
  writeFileSync(file, 'not json');
  assert.match(JSON.parse(write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--json']).stdout).error, /not valid JSON/);
  writeFileSync(file, JSON.stringify({ candidate: { name: 'X' }, letter: {} }));
  assert.match(JSON.parse(write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--json']).stdout).error, /needs the candidate name/);
});

test('save-cover-pdf --dry-run writes nothing and returns the planned standard name', () => {
  const file = join(runDir(), 'cover-payload.json');
  writeFileSync(file, JSON.stringify({ ...COVER, letter: { ...COVER.letter, output_path: '/tmp/elsewhere.pdf' } }));
  const before = readdirSync(join(career, 'output'));
  const r = write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.changed, false);
  assert.match(out.pdf, /^output\/\d{3}-example-co-cover-example-person-\d{4}-\d{2}-\d{2}\.pdf$/);
  assert.deepEqual(readdirSync(join(career, 'output')), before);
});

test('save-cover-pdf makes the cover PDF; an output_path in the payload is ignored; findPdfs sees it as cover', { skip: BROWSERS ? false : 'no Chromium installed for Playwright' }, async () => {
  const file = join(runDir(), 'cover-payload.json');
  const elsewhere = join(dirname(career), 'elsewhere.pdf');
  writeFileSync(file, JSON.stringify({ ...COVER, output_path: elsewhere, template: '../../etc/x', letter: { ...COVER.letter, output_path: elsewhere } }));
  const r = write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.pdf, /^output\/\d{3}-example-co-cover-example-person-/);
  assert.ok(readFileSync(join(career, out.pdf)).subarray(0, 4).toString() === '%PDF');
  assert.equal(existsSync(elsewhere), false);
  assert.deepEqual(readdirSync(career).filter((n) => n.startsWith('.ui-cover')), []);
  const { findPdfs } = await import(join(ROOT, '..', 'ui', 'src', 'data', 'pdfs.mjs'));
  const found = findPdfs(lifeData, Number(reportNum()));
  assert.equal(found.cover?.name, out.pdf.replace(/^output\//, ''));
  // a second save never replaces the first
  const again = JSON.parse(write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--json']).stdout);
  assert.match(again.pdf, /-2\.pdf$/);
});

test('a letter body keeps its own paragraphs, lists and line breaks, and makes a PDF', async () => {
  const { buildHtml } = await import(join(ROOT, 'generate-cover-letter.mjs'));
  const payload = { candidate: COVER.candidate, letter: { role_title: 'Backend Engineer', body: 'Dear team,\n\nFirst <part>.\n\n- One thing\n- Two things\n\nKind regards,\nExample Person' } };
  const html = buildHtml(payload, join(ROOT, 'templates', 'cover-letter-template.html'));
  assert.match(html, /<p>Dear team,<\/p>\s*<p>First &lt;part&gt;\.<\/p>\s*<ul class="achievements">\s*<li>One thing<\/li>\s*<li>Two things<\/li>\s*<\/ul>\s*<p>Kind regards,<br>Example Person<\/p>/);
  assert.doesNotMatch(html, /<p>\s*<\/p>|<p><p>/);
  const file = join(runDir(), 'cover-payload.json');
  writeFileSync(file, JSON.stringify(payload));
  const r = write(['save-cover-pdf', '--report', reportNum(), '--in', file, '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('the letter check lists what the CV does not show; posting, answers and a confirmation can back it', () => {
  const file = join(runDir(), 'cover-payload.json');
  const body = 'Since 2021. I build services.\n\nThe 7 office days suit me. I made 3 teams. I have 9 years of experience.';
  const run = (extra, ...flags) => {
    writeFileSync(file, JSON.stringify({ candidate: COVER.candidate, letter: { role_title: 'Backend Engineer', body }, ...extra }));
    return write(['save-cover-pdf', '--report', reportNum(), '--in', file, ...flags, '--json']);
  };
  const listed = (extra) => JSON.parse(run(extra, '--dry-run', '--check').stdout).unsupported.sort();
  assert.deepEqual(listed({}), ['3 teams', '7 days', '9 years']);
  const own = { number_sources: { posting: '7 office days a month. 9 years of experience.', answers: 'I made 3 teams.' } };
  assert.deepEqual(listed(own), ['9 years']); // a posting number never backs the person's own past
  // strict without the flag, even when the payload claims a confirmation; with it, only what was listed
  for (const [extra, flags] of [[{ ...own, confirmed_facts: ['9 years'] }, []], [{ ...own, confirmed_facts: ['1 years'] }, ['--confirmed']]]) {
    const r = run(extra, ...flags);
    assert.equal(r.status, 1, r.stdout);
    assert.match(JSON.parse(r.stdout).error, /Fact check failed/);
  }
  if (BROWSERS) assert.equal(run({ ...own, confirmed_facts: ['9 years'] }, '--confirmed').status, 0);
});

test('cleanPayload keeps only the known keys', async () => {
  const { cleanPayload } = await import(join(ROOT, 'lib', 'ui-write', 'save-cover-pdf.mjs'));
  const c = cleanPayload({ output_path: 'x', template: 'y', candidate: { name: 'A', evil: 1 }, letter: { opening: 'o', output_path: 'z', achievements: [{ lead: 'l', impact: 'i', x: 1 }, 'bad'] }, country: 'DEU' });
  assert.deepEqual(c, { candidate: { name: 'A' }, letter: { opening: 'o', achievements: [{ lead: 'l', impact: 'i' }] } });
});

test('a saved evaluation takes its link out of Pending in the Inbox, and only that line', () => {
  const pipeline = join(career, 'data', 'pipeline.md');
  writeFileSync(pipeline, '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/77?utm_source=x | Inbox Co | Developer\n- [ ] https://example.com/jobs/78 | Other Co | Developer\n\n## Processed\n');
  const r = write(['save-evaluation', '--json'], { input: JSON.stringify({ markdown: REPORT.replace(/Example Co/g, 'Inbox Co'), url: 'https://example.com/jobs/77', today: '2026-12-10' }) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).url, 'https://example.com/jobs/77');
  const [pending, processed] = readFileSync(pipeline, 'utf8').split('## Processed');
  assert.doesNotMatch(pending, /jobs\/77/);
  assert.match(pending, /- \[ \] https:\/\/example\.com\/jobs\/78/);
  assert.match(processed, /- \[x\] #\d+ \| https:\/\/example\.com\/jobs\/77 \| Inbox Co \| Backend Engineer \| 4\.2\/5/);
});
