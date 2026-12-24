// Look settings across all 8 designs: colour, text size, spacing and paper size each change the page and the PDF, and the text
// and its order stay the same. Made-up sample person, temporary folders, no Claude. The parts that need the PDF browser
// (and pdftotext, pdfinfo, pdftoppm) are skipped with a plain reason when they are missing, as on GitHub.
//
// Called by tests/cv-design-look-a to -d, two designs each: all of them in one file take longer than the runner allows.
// Run:  node test-all.mjs --only cv-design-look

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserStatus } from '../../lib/cv-design-preview.mjs';
import { injectThemeStyle, readStyleTokens } from '../../theme-style.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'cv-design.mjs');
const SAMPLE = join(ROOT, 'examples', 'cv-design-sample.json');

// What each setting is, as the profile keys and as the words of the preview.
const SETTINGS = {
  colour: { look: { colour: 'red' }, yaml: 'style:\n  accent_color: "#9f1239"\n  secondary_color: "#4c0519"\n  tag_color: "#881337"\n  tag_bg: "#fff1f2"\n  tag_border: "#fecdd3"\n' },
  'text size large': { look: { textSize: 'large' }, yaml: 'style:\n  text_size: large\n' },
  'text size small': { look: { textSize: 'small' }, yaml: 'style:\n  text_size: small\n' },
  'spacing roomy': { look: { spacing: 'roomy' }, yaml: 'style:\n  spacing: roomy\n' },
  'spacing compact': { look: { spacing: 'compact' }, yaml: 'style:\n  spacing: compact\n' },
  'compact and small': { look: { spacing: 'compact', textSize: 'small' }, yaml: 'style:\n  spacing: compact\n  text_size: small\n' },
  'compact and large': { look: { spacing: 'compact', textSize: 'large' }, yaml: 'style:\n  spacing: compact\n  text_size: large\n' },
  'paper letter': { look: { pageFormat: 'letter' }, yaml: 'page_format: letter\n' },
};

function world(profile = '') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cvlook-')));
  mkdirSync(join(dir, 'config'));
  writeFileSync(join(dir, 'config', 'profile.yml'), profile);
  return dir;
}
function envOf(dir) {
  const env = { ...process.env };
  for (const k of ['JOB_SEARCH_TRACKER', 'JOB_SEARCH_PROFILE', 'JOB_SEARCH_PDF_INDEX', 'JOB_SEARCH_DATA_DIR', 'JOB_SEARCH_PDF_SHARED']) delete env[k];
  return { ...env, JOB_SEARCH_ROOT: dir, OWNBUDDY_DATA_DIR: join(dir, 'ldata') };
}
function cli(dir, args, input) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: envOf(dir), input, encoding: 'utf-8', timeout: 200_000 });
  try { return JSON.parse(r.stdout); } catch { return { ok: false, out: r.stdout, err: r.stderr }; }
}
// The words a person reads, with the look removed: no style, no tags, one space between words.
const words = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ---- no browser needed: the page changes, the words do not ----
// The look is added when the PDF is made (generate-pdf.mjs calls injectThemeStyle), so this does the same on the built page.

function pageTests(design) {
  test(`${design}: every adjustment changes the page and not one word`, () => {
    const dir = world();
    try {
      const built = cli(dir, ['build', '--design', design, '--in', SAMPLE]);
      assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
      assert.equal(injectThemeStyle(built.html, readStyleTokens(join(dir, 'config', 'profile.yml'))), built.html, 'nothing set: nothing added');
      for (const [name, s] of Object.entries(SETTINGS)) {
        if (name === 'paper letter') continue; // paper size is the PDF page, not the page text; the browser test checks it
        writeFileSync(join(dir, 'config', 'profile.yml'), s.yaml);
        const themed = injectThemeStyle(built.html, readStyleTokens(join(dir, 'config', 'profile.yml')));
        assert.notEqual(themed, built.html, `${name} changed nothing in the page`);
        assert.equal(words(themed), words(built.html), `${name} changed a word`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

// ---- real browser: picture and PDF ----

const have = (cmd, arg) => spawnSync(cmd, [arg], { encoding: 'utf-8' }).error == null;
const SKIP = !browserStatus().present ? 'no PDF browser is installed here'
  : !(have('pdftotext', '-v') && have('pdfinfo', '-v') && have('pdftoppm', '-v')) ? 'pdftotext, pdfinfo or pdftoppm is not installed here' : false;

const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const text = (pdf, raw) => spawnSync('pdftotext', [...(raw ? ['-raw'] : []), pdf, '-'], { encoding: 'utf-8' }).stdout.replace(/\f/g, ' ').replace(/\s+/g, ' ').trim();
const size = (pdf) => (spawnSync('pdfinfo', [pdf], { encoding: 'utf-8' }).stdout.match(/Page size:\s*(.*)/) || [])[1];
const pageOne = (pdf) => {
  const r = spawnSync('pdftoppm', ['-r', '40', '-png', '-f', '1', '-l', '1', pdf, `${pdf}.p`]);
  assert.equal(r.status, 0);
  return sha(`${pdf}.p-1.png`);
};
// Pieces of the sample, in the order of the payload. Compared by their place in the PDF text.
const ANCHORS = ['Alex Example', 'Backend engineer with eight', 'Example Payments', 'March 2021', 'Led a team of 5', 'Introduced tracing', 'Mentored four',
  'Sample Logistics', 'June 2017', 'Built the shipment', 'Moved the nightly', 'Queue Inspector', 'Example University', 'Kubernetes Application'];
function order(t) {
  const lower = t.toLowerCase();
  return ANCHORS.map((a) => [a, lower.indexOf(a.toLowerCase())]).filter(([, i]) => i >= 0).sort((x, y) => x[1] - y[1]).map(([a]) => a);
}

function pdfTests(design) {
  test(`${design}: each adjustment changes picture and PDF, and the text order stays`, { skip: SKIP, timeout: 600_000 }, async (t) => {
    const dir = world();
    try {
      const draw = (look) => {
        const r = cli(dir, ['preview'], JSON.stringify({ design, look: { pageFormat: 'a4', ...look } }));
        assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
        return r;
      };
      const base = draw({});
      assert.match(size(base.pdf), /A4/);
      const baseOrder = [order(text(base.pdf)), order(text(base.pdf, true))];
      assert.ok(baseOrder[0].length >= 12, `the sample reads back: ${baseOrder[0].length} anchors`);
      for (const [name, s] of Object.entries(SETTINGS)) {
        await t.test(name, () => {
          const r = draw(s.look);
          assert.notEqual(sha(r.picture), sha(base.picture), 'the picture did not change');
          assert.ok(pageOne(r.pdf) !== pageOne(base.pdf) || size(r.pdf) !== size(base.pdf), 'the PDF did not change');
          if (s.look.pageFormat === 'letter') assert.match(size(r.pdf), /letter/i);
          assert.deepEqual(order(text(r.pdf)), baseOrder[0], 'text order (default mode)');
          assert.deepEqual(order(text(r.pdf, true)), baseOrder[1], 'text order (raw mode)');
        });
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

export function lookTests(...designs) {
  for (const design of designs) { pageTests(design); pdfTests(design); }
}
