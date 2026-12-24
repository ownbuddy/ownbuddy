// design-measure.mjs and the shipped pictures. Made-up data only, temporary folders only.
// The first group needs no browser (it runs on GitHub too): the saved hash of every design must match the files.
// The second group needs the browser and pdftotext and is skipped without them.
//
// Run:  node test-all.mjs --only tests/design-labels.test.mjs
// If a hash test fails, run:  npm run designs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listDesigns } from '../lib/cv-design.mjs';
import { browserStatus } from '../lib/cv-design-preview.mjs';
import { designHash, labelOf, measureAll, measureFiles, OUT_DIR } from '../design-measure.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const saved = JSON.parse(readFileSync(join(OUT_DIR, 'designs.json'), 'utf-8'));
const shipped = listDesigns().designs.filter((d) => d.layer === 'system');

test('designs.json lists every shipped design with a picture', () => {
  assert.deepEqual(Object.keys(saved.designs).sort(), shipped.map((d) => d.name).sort());
  for (const [name, r] of Object.entries(saved.designs)) {
    assert.equal(typeof r.oneColumn, 'boolean', name);
    assert.equal(typeof r.atsCheck, 'boolean', name);
    assert.equal(typeof r.order, 'boolean', name);
    assert.ok(Number.isInteger(r.pages) && r.pages >= 1, name);
    assert.ok(statSync(join(OUT_DIR, r.picture)).size > 1000, name);
  }
});

for (const d of shipped) {
  test(`${d.name}: saved hash matches the design files (else run "npm run designs")`, () => {
    assert.equal(saved.designs[d.name]?.hash, designHash(d.path), 'run npm run designs');
  });
}

test('all pictures together stay under 2 MB', () => {
  const total = readdirSync(OUT_DIR).filter((n) => n.endsWith('.png')).reduce((t, n) => t + statSync(join(OUT_DIR, n)).size, 0);
  assert.ok(total < 2 * 1024 * 1024, `${total} bytes`);
});

test('labels follow the three results', () => {
  assert.equal(labelOf('x', { oneColumn: true, atsCheck: true, order: true }).label, 'Recommended');
  assert.deepEqual(labelOf('x', { oneColumn: true, atsCheck: false, order: false }), { label: 'Alternative', reason: 'atsCheck' });
  assert.equal(labelOf('zh-minimal', { oneColumn: false, atsCheck: false, order: false }).label, 'Language design');
});

test('the notice has the MIT text, the Jake copyright and sb2nov/resume', () => {
  const text = readFileSync(join(ROOT, '..', 'THIRD-PARTY-NOTICES.md'), 'utf-8');
  assert.match(text, /Copyright \(c\) 2020 Jake Gutierrez/);
  assert.match(text, /Permission is hereby granted, free of charge/);
  assert.match(text, /sb2nov\/resume/);
});

test('the saved files hold no personal data', () => {
  const text = readFileSync(join(OUT_DIR, 'designs.json'), 'utf-8');
  assert.doesNotMatch(text, /\/Users\/|@(?!example\.com)\w+\./);
});

const pdftotext = spawnSync('pdftotext', ['-v'], { encoding: 'utf-8' });
const skip = !browserStatus().present ? 'no browser installed' : pdftotext.error ? 'pdftotext is not installed' : false;

test('measuring again gives the saved results', { skip, timeout: 300_000 }, async () => {
  const again = await measureAll({ write: false });
  for (const [name, r] of Object.entries(saved.designs)) {
    const a = again.designs[name];
    assert.deepEqual([a.oneColumn, a.atsCheck, a.order, a.pages, a.hash], [r.oneColumn, r.atsCheck, r.order, r.pages, r.hash], name);
  }
});

// Made-up fixtures: a two column design and a design that paints its sections upside down.
function measureFixture(change) {
  const work = mkdtempSync(join(tmpdir(), 'design-labels-'));
  try {
    const base = readFileSync(join(ROOT, 'templates', 'cv-template.html'), 'utf-8');
    const design = join(work, 'cv-template.fixture.html');
    writeFileSync(design, change(base));
    mkdirSync(join(work, 'sections'));
    for (const n of readdirSync(join(ROOT, 'templates', 'sections'))) writeFileSync(join(work, 'sections', n), readFileSync(join(ROOT, 'templates', 'sections', n)));
    const payload = JSON.parse(readFileSync(join(ROOT, 'examples', 'cv-design-sample.json'), 'utf-8'));
    payload.candidate.photo = '';
    payload.page_format = 'a4';
    const input = join(work, 'payload.json');
    writeFileSync(input, JSON.stringify(payload));
    const env = { ...process.env, JOB_SEARCH_ROOT: work, OWNBUDDY_DATA_DIR: join(work, 'data') };
    delete env.JOB_SEARCH_DATA_DIR; delete env.JOB_SEARCH_PROFILE; delete env.JOB_SEARCH_TRACKER;
    const html = join(work, 'cv.html');
    const pdf = join(work, 'cv.pdf');
    const built = spawnSync(process.execPath, [join(ROOT, 'build-cv-html.mjs'), input, html, design], { env, encoding: 'utf-8', cwd: ROOT });
    assert.equal(built.status, 0, built.stderr);
    const drawn = spawnSync(process.execPath, [join(ROOT, 'generate-pdf.mjs'), html, pdf, '--format=a4', '--skip-fact-check'], { env, encoding: 'utf-8', cwd: ROOT });
    assert.equal(drawn.status, 0, drawn.stderr);
    return measureFiles({ htmlPath: html, pdfPath: pdf, payload, browserPath: browserStatus().path }).finally(() => rmSync(work, { recursive: true, force: true }));
  } catch (e) {
    rmSync(work, { recursive: true, force: true });
    throw e;
  }
}

test('the standard design itself passes the measurement', { skip, timeout: 120_000 }, async () => {
  const r = await measureFixture((s) => s);
  assert.deepEqual([r.oneColumn, r.order], [true, true], JSON.stringify(r.notes));
});

test('a design with a heading beside its text is measured as failed', { skip, timeout: 120_000 }, async () => {
  const r = await measureFixture((s) => s.replace('</style>', '.section { display: flex; gap: 10px; } .section-title { flex: 0 0 90px; border-bottom: 0; }\n</style>'));
  assert.equal(r.oneColumn, false);
});

test('a design that paints its sections upside down is measured as failed', { skip, timeout: 120_000 }, async () => {
  const r = await measureFixture((s) => s.replace('</style>', '.page { display: flex; flex-direction: column-reverse; }\n</style>'));
  assert.equal(r.order, false, JSON.stringify(r.notes));
});
