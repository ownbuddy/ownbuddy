// The design shown on the CV, Documents and Application pages and on the CV Studio confirm page. Made-up data, no browser, no Claude.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { readPdfDesigns, recordFor, designLine, designSentence, pdfKey } from '../src/data/pdf-designs.mjs';
import { designRow } from '../src/actions/cv-studio.mjs';

const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

const HEAD = '# pdf\tdesign\tsource\tcolour\ttext_size\tspacing\tpaper\tphoto\tdate\n';
const TSV = HEAD
  + 'output/cv-one-007.pdf\tmodern\tbuilt-in\tnormal\tnormal\tnormal\ta4\tno\t2026-12-01\n'
  + 'output/cv-one-007.pdf\tjake\tbuilt-in\tblue\tlarge\tnormal\ta4\tno\t2026-12-02\n'
  + 'output/cv-two-008.pdf\t-\t-\t-\t-\t-\ta4\tno\t2026-12-02\n'
  + 'output/cv-evil-009.pdf\t<b>x</b>\town\tred\tnormal\tnormal\ta4\tno\t2026-12-02\n'
  + 'garbage line\n\n';
const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Evaluated | yes | [007](reports/007-example-co-2026-12-01.md) | n |
| 2 | 2026-12-02 | Sample Ltd | direct | Data Engineer | 3.9/5 | Evaluated | yes | [008](reports/008-sample-ltd-2026-12-02.md) | n |
`;
const INDEX = '007\toutput/cv-one-007.pdf\t-\ta4\t2026-12-02\tcv\n008\toutput/cv-two-008.pdf\t-\ta4\t2026-12-02\tcv\n';

function folder(extra = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'ownbuddy-links-'));
  made.push(dataDir);
  const files = {
    'career/data/applications.md': TRACKER, 'career/data/pdf-index.tsv': INDEX,
    'career/output/cv-one-007.pdf': '%PDF-1.4 one', 'career/output/cv-two-008.pdf': '%PDF-1.4 two', 'career/output/cv-evil-009.pdf': '%PDF-1.4 evil',
    'career/data/pdf-designs.tsv': TSV, ...extra,
  };
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) continue;
    const p = join(dataDir, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, text);
  }
  return dataDir;
}

test('reader: last line wins, unrecorded and broken lines are tolerated', () => {
  const dataDir = folder();
  const map = readPdfDesigns(dataDir);
  assert.equal(designLine(recordFor(map, '/x/career/output/cv-one-007.pdf')), 'Classic design, blue, large text');
  assert.equal(designLine(recordFor(map, 'output/cv-two-008.pdf')), 'Design not recorded');
  assert.equal(designLine(recordFor(map, 'output/nothing.pdf')), 'Design not recorded');
  assert.equal(designLine(recordFor(map, 'output/cv-evil-009.pdf')), 'Design not recorded');
  assert.match(designSentence(recordFor(map, 'output/cv-one-007.pdf')), /^This CV was made with the Classic design, blue, large text\.$/);
  assert.equal(pdfKey('../../etc/passwd'), null);
});

test('reader: missing, empty, binary and very large files give an empty list', () => {
  assert.equal(readPdfDesigns(folder({ 'career/data/pdf-designs.tsv': null })).size, 0);
  assert.equal(readPdfDesigns(folder({ 'career/data/pdf-designs.tsv': '' })).size, 0);
  assert.equal(readPdfDesigns(folder({ 'career/data/pdf-designs.tsv': '\u0000\u0001\t\t\n\t\t\t\t\t\n' })).size, 0);
  assert.equal(readPdfDesigns(folder({ 'career/data/pdf-designs.tsv': `${HEAD}${'x'.repeat(6 * 1024 * 1024)}` })).size, 0);
  assert.equal(readPdfDesigns('/nonexistent-folder-for-test').size, 0);
});

test('the text of an existing CV does not change when the choice changes', async () => {
  const dataDir = folder();
  let chosen = 'modern';
  const designRun = async () => ({ stdout: JSON.stringify({ ok: true, usable: true, chosen, design: { name: chosen, displayName: chosen }, designs: [{ name: chosen, usable: true, layer: 'built-in' }] }) });
  const app = await startApp({ dataDir, designRun });
  try {
    const before = (await get(app.port, '/career/documents')).body;
    chosen = 'ats';
    const after2 = (await get(app.port, '/career/documents')).body;
    assert.equal(before, after2);
    assert.match(before, /Classic design, blue, large text/);
    assert.match(before, /Design not recorded/);
    assert.doesNotMatch(before, /<b>x<\/b>/);
    const cv = await get(app.port, '/career/cv');
    assert.match(cv.body, /Your CVs use the <strong>Plain<\/strong> design/);
    assert.match(cv.body, /href="\/career\/design"/);
    const one = await get(app.port, '/career/applications/1');
    assert.match(one.body, /This CV was made with the Classic design, blue, large text\./);
    const two = await get(app.port, '/career/applications/2');
    assert.match(two.body, /Design not recorded\. This CV was made before designs were recorded\./);
  } finally { await app.close(); }
});

test('CV page: broken choice, unreadable status and a failing run never break the page', async () => {
  const dataDir = folder();
  for (const out of [{ ok: true, usable: false, designs: [] }, 'not json', null]) {
    const designRun = async () => { if (out === null) throw new Error('boom'); return { stdout: typeof out === 'string' ? out : JSON.stringify(out) }; };
    const app = await startApp({ dataDir, designRun });
    try {
      const r = await get(app.port, '/career/cv');
      assert.equal(r.status, 200);
      if (typeof out === 'object' && out) assert.match(r.body, /Your chosen design cannot be used, so no new CV can be made\./);
      assert.match(r.body, /Edit your CV/);
    } finally { await app.close(); }
  }
});

test('Studio confirm row: keeps the old design, never guesses', () => {
  const dataDir = folder();
  assert.match(designRow(dataDir, 7), /keeps the design \(Classic\) but takes today's colour, text size and spacing/);
  assert.match(designRow(dataDir, 8), /was not recorded/);
  assert.match(designRow(dataDir, 99), /was not recorded/);
});
