// The PDF step records which design made a CV (lib/pdf-designs.mjs) and can draw
// page 1 as a PNG (--picture). Made-up data only; the browser is a test double,
// except one real-browser check that is skipped when no browser is installed.
//
// Run:  node --test tests/pdf-designs.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { exitedNonZero, describeSpawn } from './helpers/describe-spawn.mjs';
import { listDesigns } from '../lib/cv-design.mjs';
import { readPdfDesigns, PDF_DESIGNS_FIELDS } from '../lib/pdf-designs.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const GENERATE_PDF = join(ROOT, 'generate-pdf.mjs');
const GENERATE_PDF_URL = pathToFileURL(GENERATE_PDF).href;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// A child that renders with a browser double. argv: mode, json options.
const CHILD = `
import { writeFileSync, appendFileSync } from 'node:fs';
const [genUrl, mode, optsJson] = process.argv.slice(2);
const o = JSON.parse(optsJson);
const gen = await import(genUrl);
const pdf = Buffer.from('%PDF-1.7\\n1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n'
  + '2 0 obj\\n<< /Type /Pages /Count 1 >>\\nendobj\\n%%EOF');
const calls = [];
const launchBrowser = async () => ({
  async newPage() {
    return {
      async goto() {}, async pdf() { return pdf; },
      async evaluate() { return 0; },
      async emulateMedia() { calls.push('emulateMedia'); },
      async setViewportSize() { calls.push('viewport'); },
      async screenshot() { calls.push('screenshot'); return Buffer.from(o.png, 'hex'); },
    };
  },
  async close() {},
});
if (o.wait) { const w = o.wait - Date.now(); if (w > 0) await new Promise((r) => setTimeout(r, w)); }
if (mode === 'batch') {
  const entries = o.entries.map((e) => ({ ...e, workspaceRoot: o.root, styleTokens: {} }));
  const r = await gen.renderBatch(entries, { launchBrowser });
  if (r.some((x) => !x.ok)) { console.error(JSON.stringify(r)); process.exitCode = 1; }
} else {
  await gen.renderHtmlToPdf(o.html, o.out, { workspaceRoot: o.root, styleTokens: {}, launchBrowser, kind: o.kind, picturePath: o.picture, format: o.format });
}
writeFileSync(o.calls, JSON.stringify(calls));
`;

function world() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pdfdes-')));
  mkdirSync(join(dir, 'data'));
  mkdirSync(join(dir, 'output'));
  mkdirSync(join(dir, 'config'));
  writeFileSync(join(dir, 'child.mjs'), CHILD);
  const env = {
    ...process.env, JOB_SEARCH_ROOT: dir, JOB_SEARCH_DATA_DIR: '', JOB_SEARCH_TRACKER: '',
    JOB_SEARCH_PROFILE: join(dir, 'config', 'profile.yml'), JOB_SEARCH_PDF_INDEX: join(dir, 'data', 'pdf-index.tsv'),
    JOB_SEARCH_PDF_SHARED: '',
  };
  return { dir, env, designs: join(dir, 'data', 'pdf-designs.tsv'), index: join(dir, 'data', 'pdf-index.tsv') };
}

function run(w, mode, opts) {
  const calls = join(w.dir, `calls-${Math.random().toString(36).slice(2)}.json`);
  const json = JSON.stringify({ root: w.dir, png: PNG.toString('hex'), calls, ...opts });
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [join(w.dir, 'child.mjs'), GENERATE_PDF_URL, mode, json], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('error', (error) => resolve({ error, status: null, code: null, out, stdout: out, stderr: '', calls: null }));
    p.on('exit', (code, signal) => resolve({ code, status: code, signal, out, stdout: out, stderr: '', calls: existsSync(calls) ? JSON.parse(readFileSync(calls, 'utf-8')) : null }));
  });
}

// A CV the way the builder makes it, from a design file as it is on disk.
function cvOf(name, fill = {}) {
  const d = listDesigns({ userDir: null }).designs.find((x) => x.name === name);
  const values = { PAGE_WIDTH: '8.5in', NAME: 'Jane Example', ...fill };
  return readFileSync(d.path, 'utf-8').replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in values ? values[k] : ''));
}
const lines = (file) => readFileSync(file, 'utf-8').split('\n').filter((l) => l && !l.startsWith('#'));

test('a CV render adds one design line; a cover letter adds none', async () => {
  const w = world();
  try {
    writeFileSync(join(w.dir, 'config', 'profile.yml'), 'style:\n  text_size: large\n  spacing: roomy\n');
    const a = await run(w, 'single', { html: cvOf('modern'), out: join(w.dir, 'output', 'cv-jane.pdf'), kind: 'cv', format: 'a4' });
    assert.equal(a.code, 0, a.out);
    const rows = lines(w.designs);
    assert.equal(rows.length, 1);
    const f = rows[0].split('\t');
    assert.equal(f.length, PDF_DESIGNS_FIELDS.length);
    assert.deepEqual(f.slice(0, 8), ['output/cv-jane.pdf', 'modern', 'built-in', 'normal', 'large', 'roomy', 'a4', 'no']);
    assert.match(f[8], /^\d{4}-\d{2}-\d{2}$/);

    const b = await run(w, 'single', { html: '<html><body>letter</body></html>', out: join(w.dir, 'output', 'jane-cover.pdf'), kind: 'cover' });
    assert.equal(b.code, 0, b.out);
    assert.equal(lines(w.designs).length, 1, 'no line for a cover letter');
    assert.equal(readPdfDesigns(w.designs).get('output/cv-jane.pdf').design, 'modern');
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('a photo, unmatched CSS and the last line for a path', async () => {
  const w = world();
  try {
    const out = join(w.dir, 'output', 'cv-jane.pdf');
    const photo = '<img class="cv-photo cv-photo--circle" src="data:image/png;base64,AAAA" alt="Jane">';
    await run(w, 'single', { html: cvOf('compact', { PHOTO: photo }), out, kind: 'cv' });
    assert.equal(readPdfDesigns(w.designs).get('output/cv-jane.pdf').photo, 'yes');
    const changed = cvOf('compact').replace('</style>', 'h1{letter-spacing:9px}</style>');
    await run(w, 'single', { html: changed, out, kind: 'cv' });
    assert.equal(lines(w.designs).length, 2, 'append only');
    const last = readPdfDesigns(w.designs).get('output/cv-jane.pdf');
    assert.equal(last.design, null);
    assert.equal(last.source, null);
    assert.equal(last.photo, 'no');
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('a batch adds one line per CV', async () => {
  const w = world();
  try {
    const entries = ['standard', 'jake'].map((n) => ({
      html: cvOf(n), outputPath: join(w.dir, 'output', `cv-${n}.pdf`), kind: 'cv',
    }));
    const r = await run(w, 'batch', { entries });
    assert.equal(r.code, 0, r.out);
    const map = readPdfDesigns(w.designs);
    assert.equal(map.size, 2);
    assert.equal(map.get('output/cv-standard.pdf').design, 'standard');
    assert.equal(map.get('output/cv-jake.pdf').design, 'jake');
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('a failed record does not fail the PDF', async () => {
  const w = world();
  try {
    mkdirSync(w.designs); // the record file is a folder, so appending cannot work
    const out = join(w.dir, 'output', 'cv-jane.pdf');
    const r = await run(w, 'single', { html: cvOf('modern'), out, kind: 'cv' });
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(out));
    assert.match(r.out, /Design record failed/);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('two processes at once lose no line', async () => {
  const w = world();
  try {
    const wait = Date.now() + 3000;
    const runs = [];
    for (let i = 0; i < 8; i += 1) {
      runs.push(run(w, 'single', { html: cvOf('modern'), out: join(w.dir, 'output', `cv-w${i}.pdf`), kind: 'cv', wait }));
    }
    for (const r of await Promise.all(runs)) assert.equal(r.code, 0, r.out);
    assert.equal(readPdfDesigns(w.designs).size, 8);
    assert.equal(lines(w.designs).length, 8);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('pdf-index.tsv keeps its six columns', async () => {
  const w = world();
  try {
    await run(w, 'single', { html: cvOf('modern'), out: join(w.dir, 'output', 'cv-jane.pdf'), kind: 'cv' });
    const text = readFileSync(w.index, 'utf-8');
    assert.match(text.split('\n')[0], /^# report\tpdf\thtml\tformat\tdate\tkind - /);
    for (const l of lines(w.index)) assert.equal(l.split('\t').length, 6);
    assert.doesNotMatch(text, /modern/);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('--picture writes a PNG after the PDF; without it nothing is drawn', async () => {
  const w = world();
  try {
    const out = join(w.dir, 'output', 'cv-jane.pdf');
    const none = await run(w, 'single', { html: cvOf('modern'), out, kind: 'cv' });
    assert.deepEqual(none.calls, []);
    assert.deepEqual(readdirSync(join(w.dir, 'output')).filter((f) => f.endsWith('.png')), []);

    const picture = join(w.dir, 'output', 'page1.png');
    const r = await run(w, 'single', { html: cvOf('modern'), out, kind: 'cv', picture });
    assert.equal(r.code, 0, r.out);
    // Two shots: the first after the resize can hold old paint, so only the second is kept.
    assert.deepEqual(r.calls, ['emulateMedia', 'viewport', 'screenshot', 'screenshot']);
    assert.deepEqual(readFileSync(picture), PNG);
    assert.ok(existsSync(out));
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});

test('--picture outside the workspace is refused before any render', async () => {
  const w = world();
  const elsewhere = mkdtempSync(join(tmpdir(), 'pdfdes-else-'));
  try {
    const r = await run(w, 'single', { html: cvOf('modern'), out: join(w.dir, 'output', 'cv-jane.pdf'), kind: 'cv', picture: join(elsewhere, 'p.png') });
    assert.ok(exitedNonZero(r), describeSpawn(r, '--picture outside the workspace must fail'));
    assert.match(r.out, /outside the tracker workspace/);
    assert.equal(existsSync(join(elsewhere, 'p.png')), false);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('--picture needs a file name and does not mix with --batch', () => {
  for (const args of [['a.html', 'b.pdf', '--picture='], ['--batch=m.json', '--picture=p.png']]) {
    const r = spawnSync(process.execPath, [GENERATE_PDF, ...args], { encoding: 'utf-8' });
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /--picture/);
  }
});

// ---- real browser ----

function browserProblem() {
  const probe = `const g = await import(${JSON.stringify(GENERATE_PDF_URL)}); const b = await g.launchChromium({ headless: true }); await b.close();`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf-8', timeout: 60_000 });
  return r.status === 0 ? null : 'no browser can be started here';
}
const SKIP = browserProblem() || false;

test('real browser: the picture has the width of the sheet and the PDF is made', { skip: SKIP }, () => {
  const w = world();
  try {
    const html = join(w.dir, 'output', 'cv.html');
    writeFileSync(html, cvOf('modern'));
    for (const [format, width] of [['letter', 816], ['a4', 794]]) {
      const pdf = join(w.dir, 'output', `cv-${format}.pdf`);
      const png = join(w.dir, 'output', `cv-${format}.png`);
      const r = spawnSync(process.execPath, [GENERATE_PDF, html, pdf, `--format=${format}`, `--picture=${png}`, '--skip-fact-check'], { env: w.env, encoding: 'utf-8', timeout: 120_000 });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const buf = readFileSync(png);
      assert.equal(buf.subarray(1, 4).toString(), 'PNG');
      assert.equal(buf.readUInt32BE(16), width);
      assert.ok(buf.readUInt32BE(20) > 100);
      assert.ok(existsSync(pdf));
    }
    assert.equal(readPdfDesigns(w.designs).size, 2);
  } finally {
    rmSync(w.dir, { recursive: true, force: true });
  }
});
