// "Can job portals read your CV?": the ATS readability card. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { atsCard, atsResult } from '../src/pages/career-ats.mjs';

const body = 'Built and ran backend services in Python and Django for a payments team, with tests, reviews and on call. '.repeat(6);
const CLEAN = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Arial}</style></head><body>
<h1>Alex Example</h1><p>alex@example.com · +49 30 1234567</p><h2>Summary</h2><p>${body}</p>
<h2>Experience</h2><p>${body}</p><h2>Education</h2><p>BSc Computer Science</p><h2>Skills</h2><p>Python, Django, PostgreSQL</p></body></html>`;
const TABLES = CLEAN.replace('<h2>Experience</h2>', '<table><tr><td>x</td></tr></table><h2>Experience</h2>').replace('Arial', 'Comic Neue');
const ROW = { num: 7, reportNum: 7, company: 'Acme', role: 'Backend Engineer' };
const s = (h) => (typeof h === 'string' ? h : h.__html);

function setup(files) {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/output/007-acme-cv-2026-12-01.pdf': '%PDF-1.4 made up', ...files });
  return t;
}

test('a clean CV scores high and says portals can read it', () => {
  const t = setup({ 'career/output/007-acme-cv-2026-12-01.html': CLEAN });
  try {
    const r = atsResult(t.dataDir, ROW);
    assert.equal(r.state, 'ok'); assert.ok(r.result.score >= 90, String(r.result.score));
    const h = s(atsCard(t.dataDir, ROW));
    assert.match(h, /Can job portals read your CV\?/); assert.match(h, /Job portals should read this CV without trouble/);
  } finally { t.cleanup(); }
});

test('a table layout and an unusual font are named in plain words, the worst first', () => {
  const t = setup({ 'career/output/007-acme-cv-2026-12-01.html': TABLES });
  try {
    const h = s(atsCard(t.dataDir, ROW));
    assert.match(h, /A portal may miss important parts of this CV/);
    assert.match(h, /Must fix<\/span> The layout uses tables/);
    assert.match(h, /Worth fixing<\/span> It uses a less common font/);
    assert.ok(h.indexOf('Must fix') < h.indexOf('Worth fixing'));
    assert.doesNotMatch(h, /&lt;table&gt;/); // the checker's technical text is not shown
  } finally { t.cleanup(); }
});

test('the edited CV is checked when the PDF was made from it; no CV gives a plain note', () => {
  const t = setup({
    'career/output/007-acme-cv-2026-12-01.pdf': '', 'career/output/007-acme-cv-2026-12-01-edited.pdf': '%PDF-1.4 edited',
    'career/output/007-acme-cv-2026-12-01.html': TABLES, 'career/output/007-acme-cv-2026-12-01-edited.html': CLEAN,
  });
  try {
    assert.equal(atsResult(t.dataDir, { ...ROW }).state, 'ok');
    assert.equal(s(atsCard(t.dataDir, { ...ROW, reportNum: 9 })).includes('Make a CV for this job first'), true);
    assert.equal(atsResult(t.dataDir, { ...ROW, reportNum: '' }).state, 'no-cv');
  } finally { t.cleanup(); }
});

test('QA fixes: our own design gives no false alarm; a huge file says it is too big', () => {
  const ours = CLEAN.replace('body{font-family:Arial}', "body{font-family:'Liberation Sans', Arial, 'Arial Unicode MS', sans-serif} .cv-consent:empty { display: none; }");
  const hidden = CLEAN.replace('body{font-family:Arial}', 'body{font-family:Arial} .kw { display: none; }');
  const odd = CLEAN.replace('body{font-family:Arial}', "body{font-family:'Comic Neue', Arial}");
  const t = setup({ 'career/output/007-acme-cv-2026-12-01.html': ours });
  try {
    const h = s(atsCard(t.dataDir, ROW));
    assert.doesNotMatch(h, /less common font|may be hidden/); assert.match(h, /Nothing to fix\./);
    writeFiles(t.dataDir, { 'career/output/007-acme-cv-2026-12-01.html': hidden });
    assert.match(s(atsCard(t.dataDir, ROW)), /Some text may be hidden/); // a real hidden rule is still reported
    writeFiles(t.dataDir, { 'career/output/007-acme-cv-2026-12-01.html': odd });
    assert.match(s(atsCard(t.dataDir, ROW)), /less common font/); // an odd first font is still reported
    writeFiles(t.dataDir, { 'career/output/007-acme-cv-2026-12-01.html': 'x'.repeat(6 * 1024 * 1024) });
    assert.match(s(atsCard(t.dataDir, ROW)), /This CV file is too big to check/);
  } finally { t.cleanup(); }
});
