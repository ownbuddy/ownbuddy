import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findPdf, findPdfs } from '../src/data/pdfs.mjs';

function setup(index, files = []) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-pdf-')));
  mkdirSync(join(base, 'career', 'output'), { recursive: true });
  mkdirSync(join(base, 'career', 'data'), { recursive: true });
  for (const f of files) writeFileSync(join(base, 'career', 'output', f), '%PDF-1.4 fake');
  if (index !== null) writeFileSync(join(base, 'career', 'data', 'pdf-index.tsv'), index);
  return { base, done: () => rmSync(base, { recursive: true, force: true }) };
}
const row = (...c) => c.join('\t') + '\n';

test('index hit for cv and cover, padded and plain numbers', () => {
  const t = setup('# header\n' + row('012', 'output/cv-a-012-acme.pdf', 'output/x.html', 'a4', '2026-12-01', 'cv')
    + row('12', 'output/cover-acme.pdf', 'output/y.html', 'a4', '2026-12-02', 'cover'), ['cv-a-012-acme.pdf', 'cover-acme.pdf']);
  const r = findPdfs(t.base, 12);
  assert.equal(r.cv.name, 'cv-a-012-acme.pdf');
  assert.equal(r.cover.name, 'cover-acme.pdf');
  assert.ok(r.cv.path.startsWith(join(t.base, 'career', 'output')));
  t.done();
});

test('row without kind column is a cv', () => {
  const t = setup(row('7', 'output/cv-seven.pdf', 'h', 'a4', 'd'), ['cv-seven.pdf']);
  assert.equal(findPdf(t.base, 7, 'cv').name, 'cv-seven.pdf');
  assert.equal(findPdf(t.base, 7, 'cover'), null);
  t.done();
});

test('name fallback finds by report number token and kind', () => {
  const t = setup(null, ['cv-jo-045-acme-2026-12-09.pdf', 'cover-045-acme.pdf', 'cv-jo-046-other.pdf', 'cv-jo-acme-2026-12-09.pdf', 'notes.txt']);
  const r = findPdfs(t.base, 45);
  assert.equal(r.cv.name, 'cv-jo-045-acme-2026-12-09.pdf');
  assert.equal(r.cover.name, 'cover-045-acme.pdf');
  assert.equal(findPdfs(t.base, 9).cv, null); // a date part is not a report number
  assert.equal(findPdfs(t.base, 12).cv, null);
  t.done();
});

test('../ and other shapes in the index are refused', () => {
  const t = setup(row('3', 'output/../secret.pdf', 'h', 'a4', 'd', 'cv') + row('4', '/etc/x.pdf', 'h', 'a4', 'd', 'cv')
    + row('6', 'output/..%2f.pdf', 'h', 'a4', 'd', 'cv')
    + row('8', 'output/a.txt', 'h', 'a4', 'd', 'cv'), ['a.txt']);
  writeFileSync(join(t.base, 'career', 'secret.pdf'), 'x');
  for (const n of [3, 4, 6, 8]) assert.equal(findPdf(t.base, n, 'cv'), null);
  t.done();
});

test('a symlink pointing outside output is refused, in index and fallback', () => {
  const t = setup(row('9', 'output/cv-link-009.pdf', 'h', 'a4', 'd', 'cv'));
  writeFileSync(join(t.base, 'outside.pdf'), 'x');
  symlinkSync(join(t.base, 'outside.pdf'), join(t.base, 'career', 'output', 'cv-link-009.pdf'));
  assert.equal(findPdf(t.base, 9, 'cv'), null);
  symlinkSync(join(t.base, 'outside.pdf'), join(t.base, 'career', 'output', 'cv-link-010.pdf'));
  assert.equal(findPdf(t.base, 10, 'cv'), null);
  t.done();
});

test('a symlink that stays inside output is allowed', () => {
  const t = setup(null, ['real-011.pdf']);
  symlinkSync(join(t.base, 'career', 'output', 'real-011.pdf'), join(t.base, 'career', 'output', 'cv-011.pdf'));
  assert.ok(findPdf(t.base, 11, 'cv'));
  t.done();
});

test('a refused index row falls back to the name search', () => {
  const t = setup(row('13', 'output/../x.pdf', 'h', 'a4', 'd', 'cv'), ['cv-013-co.pdf']);
  assert.equal(findPdf(t.base, 13, 'cv').name, 'cv-013-co.pdf');
  t.done();
});

test('nothing found, bad input, missing folders', () => {
  const t = setup('');
  assert.deepEqual(findPdfs(t.base, 99), { cv: null, cover: null });
  assert.equal(findPdf(t.base, 'x', 'cv'), null);
  assert.equal(findPdf(t.base, '../1', 'cv'), null);
  assert.equal(findPdf(t.base, 1, 'other'), null);
  assert.deepEqual(findPdfs(join(t.base, 'nope'), 1), { cv: null, cover: null });
  t.done();
});

test('index paths in subfolders are found, up to 4 folders deep', () => {
  const t = setup(row('20', 'output/send/acme/cv-20.pdf', 'h', 'a4', 'd', 'cv')
    + row('21', 'output/send/cv-by-role/cover-21.pdf', 'h', 'a4', 'd', 'cover')
    + row('22', 'output/a/b/c/d/cv-22.pdf', 'h', 'a4', 'd', 'cv')
    + row('23', 'output/a/b/c/d/e/cv-23.pdf', 'h', 'a4', 'd', 'cv'));
  for (const [d, f] of [['send/acme', 'cv-20.pdf'], ['send/cv-by-role', 'cover-21.pdf'], ['a/b/c/d', 'cv-22.pdf'], ['a/b/c/d/e', 'cv-23.pdf']]) {
    mkdirSync(join(t.base, 'career', 'output', d), { recursive: true });
    writeFileSync(join(t.base, 'career', 'output', d, f), 'x');
  }
  assert.equal(findPdf(t.base, 20, 'cv').name, 'cv-20.pdf');
  assert.ok(findPdf(t.base, 20, 'cv').path.endsWith(join('output', 'send', 'acme', 'cv-20.pdf')));
  assert.equal(findPdf(t.base, 21, 'cover').name, 'cover-21.pdf');
  assert.ok(findPdf(t.base, 22, 'cv'));
  assert.equal(findPdf(t.base, 23, 'cv'), null); // 5 folders
  t.done();
});

test('bad folder segments are refused', () => {
  const t = setup(row('30', 'output/send/../cv-30.pdf', 'h', 'a4', 'd', 'cv')
    + row('31', 'output/my folder/cv-31.pdf', 'h', 'a4', 'd', 'cv')
    + row('32', 'output/send//cv-32.pdf', 'h', 'a4', 'd', 'cv')
    + row('33', 'output/./send/cv-33.pdf', 'h', 'a4', 'd', 'cv')
    + row('34', 'output/send\\..\\..\\x/cv-34.pdf', 'h', 'a4', 'd', 'cv')
    + row('35', 'output/a%2f..%2fb/cv-35.pdf', 'h', 'a4', 'd', 'cv'));
  mkdirSync(join(t.base, 'career', 'output', 'send'), { recursive: true });
  mkdirSync(join(t.base, 'career', 'output', 'my folder'), { recursive: true });
  for (const f of ['cv-30.pdf', 'cv-33.pdf']) writeFileSync(join(t.base, 'career', 'output', f), 'x');
  writeFileSync(join(t.base, 'career', 'output', 'my folder', 'cv-31.pdf'), 'x');
  writeFileSync(join(t.base, 'career', 'output', 'send', 'cv-32.pdf'), 'x');
  for (const n of [30, 31, 32, 33, 34, 35]) assert.equal(findPdf(t.base, n, 'cv'), null);
  t.done();
});

test('a symlinked folder pointing outside output is refused', () => {
  const t = setup(row('40', 'output/send/cv-40.pdf', 'h', 'a4', 'd', 'cv'));
  mkdirSync(join(t.base, 'outside'));
  writeFileSync(join(t.base, 'outside', 'cv-40.pdf'), 'x');
  symlinkSync(join(t.base, 'outside'), join(t.base, 'career', 'output', 'send'));
  assert.equal(findPdf(t.base, 40, 'cv'), null);
  t.done();
});

test('a refused, too long draft is never found as the CV or the letter', () => {
  const t = setup(row('45', 'output/cv-jo-045-acme.overflow.pdf', 'h', 'a4', 'd', 'cv'), ['cv-jo-045-acme.overflow.pdf', 'cv-jo-045-acme.overflow-2.pdf', 'cover-045-acme.overflow.pdf']);
  assert.deepEqual(findPdfs(t.base, 45), { cv: null, cover: null });
  t.done();
});
