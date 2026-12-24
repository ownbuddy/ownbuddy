// Why a PDF was refused, as the app reads it, and the clean up of the draft that was too long.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { overflowCleaner, refusalOf } from '../lib/pdf-refusal.mjs';

test('too many pages: a plain sentence without paths, and the numbers', () => {
  const r = refusalOf('  - not checked: school\n⚠️  CV is 3 pages; the allowed maximum is 2 pages. Trim bullets.\n⚠️  Overflow draft: /home/someone/output/x.overflow.pdf');
  assert.equal(r.error, 'The CV came out at 3 pages, and at most 2 are allowed, so no PDF was made.');
  assert.deepEqual([r.fix.kind, r.fix.pages, r.fix.max], ['pages', 3, 2]);
  assert.match(refusalOf('Cover letter is 2 pages; the allowed maximum is 1 page.', { what: 'cover letter' }).error, /cover letter came out at 2 pages, and at most 1 is allowed/);
});

test('a refused claim can be corrected; a technical failure cannot', () => {
  const r = refusalOf('❌ PDF generation failed: Fact check failed for cv-1.html: non-metric facts absent from sources: tool=playwright. cv.md and article-digest.md do not contain these claims.');
  assert.equal(r.fix.kind, 'content');
  assert.match(r.fix.detail, /playwright/);
  assert.equal(refusalOf('❌ PDF generation failed: Executable does not exist at chromium').fix, undefined);
  assert.equal(refusalOf('').error, 'The PDF could not be made');
});

test('only the draft of this render is removed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-refusal-'));
  try {
    writeFileSync(join(dir, 'cv-a.overflow.pdf'), 'old');
    const clean = overflowCleaner(dir, 'cv-a');
    for (const f of ['cv-a.overflow-2.pdf', 'cv-b.overflow.pdf', 'cv-a.pdf']) writeFileSync(join(dir, f), 'x');
    clean();
    assert.deepEqual(readdirSync(dir).sort(), ['cv-a.overflow.pdf', 'cv-a.pdf', 'cv-b.overflow.pdf']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
