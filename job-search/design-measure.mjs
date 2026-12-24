#!/usr/bin/env node
// design-measure.mjs (npm run designs): measures every shipped CV design with the
// made-up sample and writes the pictures and designs.json for the UI.
//
//   node design-measure.mjs            measure, write ui/static/designs/<name>.png and designs.json
//   node design-measure.mjs --check    measure and print the result table, write nothing
//
// Three checks per design, in this order (the first one that fails is the reason shown):
//   1. oneColumn  every section heading ends above the first text of its section (open page, print styles)
//   2. atsCheck   verify-ats.mjs passes on the built page
//   3. order      pdftotext, default and -raw: every sample line is there, in the order of the design
// Nobody types a label. The page computes it: all three pass = Recommended, else Alternative with the
// reason of the first failed check. zh-minimal is fixed as the language design.
//
// Always works in a new temporary data folder, so nothing lands in a real data folder.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { isMainModule } from './lib/is-main-module.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
export const OUT_DIR = resolve(ROOT, '..', 'ui', 'static', 'designs');
export const SAMPLE_FOR = { 'zh-minimal': 'zh' };
const SAMPLE_FILES = { en: 'examples/cv-design-sample.json', zh: 'examples/cv-design-sample-zh.json' };
// Code and data that change a measurement. Not the pictures themselves.
const SHARED_FILES = ['theme-style.mjs', 'build-cv-html.mjs', 'generate-pdf.mjs', ...Object.values(SAMPLE_FILES)];

const readOr = (path) => { try { return readFileSync(path); } catch { return ''; } };
const norm = (s) => String(s).toLowerCase().replace(/[\s­]+/g, '');
const collapse = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();

/** sha256 of what decides a design's measurement: design file, its section files, samples, builder code. */
export function designHash(designPath) {
  const h = createHash('sha256');
  const add = (label, data) => h.update(label).update('\0').update(data).update('\0');
  add('design', readOr(designPath));
  const sections = join(dirname(designPath), 'sections');
  let names = [];
  try { names = readdirSync(sections).sort(); } catch { /* no section files */ }
  for (const n of names) add(`section:${n}`, readOr(join(sections, n)));
  for (const f of SHARED_FILES) add(f, readOr(join(ROOT, f)));
  return h.digest('hex');
}

// The texts of the sample that must come out in the design's own order.
function phrasesOf(payload) {
  const out = [];
  const add = (kind, text, take = 26) => {
    if (typeof text !== 'string') return;
    const t = text.replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    if (t) out.push({ kind, text: t.slice(0, take) });
  };
  const c = payload.candidate ?? {};
  add('text', c.name); add('text', c.title); add('text', c.email);
  for (const h of Object.values(payload.sections ?? {})) add('heading', h, 60);
  add('text', payload.summary);
  for (const t of payload.competencies ?? []) add('text', t);
  for (const e of payload.experience ?? []) {
    add('text', e.company); add('text', e.role); add('text', e.context);
    for (const b of e.bullets ?? []) add('text', b);
  }
  for (const p of payload.projects ?? []) { add('text', p.name); add('text', p.description); add('text', p.tech); }
  for (const e of payload.education ?? []) { add('text', e.title); add('text', e.description); }
  for (const e of payload.certifications ?? []) add('text', e.title);
  for (const e of payload.awards ?? []) add('text', e.title);
  for (const s of payload.skills ?? []) add('text', s.category);
  return out;
}

const countIn = (hay, needle) => (needle ? hay.split(needle).length - 1 : 0);

/** Text of the open page in document order, and where each heading and first text sit. */
async function readOpenPage(page, htmlPath) {
  await page.goto(`file://${htmlPath}`);
  await page.emulateMedia({ media: 'print' });
  return page.evaluate(() => {
    const text = document.body.textContent || '';
    const bad = [];
    for (const title of document.querySelectorAll('.section-title')) {
      const box = title.getBoundingClientRect();
      let first = null;
      for (let el = title.nextElementSibling; el && !first; el = el.nextElementSibling) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent.trim()) continue;
          const r = document.createRange();
          r.selectNodeContents(n);
          const b = r.getBoundingClientRect();
          if (b.height > 0) { first = b; break; }
        }
      }
      if (first && first.top < box.bottom - 1) bad.push((title.textContent || '').trim());
    }
    return { text, headingsBesideText: bad, headings: document.querySelectorAll('.section-title').length };
  });
}

function pdfText(pdfPath, raw) {
  const r = spawnSync('pdftotext', [...(raw ? ['-raw'] : []), '-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf-8', timeout: 20_000 });
  if (r.status !== 0) throw new Error(`pdftotext failed: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}

// Phrases in the order of the page, then the same order in the PDF text.
function orderProblem(pagePhrases, text) {
  const flat = norm(text);
  const lines = text.split('\n').map(collapse);
  let at = 0;
  for (const p of pagePhrases) {
    const i = flat.indexOf(norm(p.text), at);
    if (i < 0) return `"${p.text}" is missing or out of order`;
    at = i + norm(p.text).length;
    if (p.kind === 'heading' && !lines.some((l) => l.includes(collapse(p.text)))) return `the heading "${p.text}" is split over lines`;
  }
  return null;
}

/**
 * Measure one built page and its PDF.
 * @returns {Promise<{oneColumn: boolean, atsCheck: boolean, order: boolean, notes: {oneColumn?: string, atsCheck?: string, order?: string}}>}
 */
export async function measureFiles({ htmlPath, pdfPath, payload, browserPath = null }) {
  const notes = {};
  const { chromium } = createRequire(join(ROOT, 'package.json'))('playwright');
  const browser = await chromium.launch(browserPath ? { executablePath: browserPath } : {});
  let open;
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
    open = await readOpenPage(page, htmlPath);
  } finally {
    await browser.close();
  }

  const oneColumn = open.headings > 0 && open.headingsBesideText.length === 0;
  if (!oneColumn) notes.oneColumn = open.headings === 0 ? 'No section headings were found.' : `Heading beside its text: ${open.headingsBesideText.join(', ')}`;

  const ats = spawnSync(process.execPath, [join(ROOT, 'verify-ats.mjs'), htmlPath, '--json'], { encoding: 'utf-8', timeout: 30_000, cwd: ROOT });
  const atsCheck = ats.status === 0;
  if (!atsCheck) notes.atsCheck = (ats.stdout || ats.stderr || '').trim().split('\n').find((l) => /issue|critical|score/i.test(l))?.trim() || 'verify-ats.mjs failed';

  // Phrases that are in the page exactly once, in the order of the page.
  const flat = norm(open.text);
  const pagePhrases = phrasesOf(payload)
    .filter((p) => countIn(flat, norm(p.text)) === 1)
    .map((p) => ({ ...p, pos: flat.indexOf(norm(p.text)) }))
    .sort((a, b) => a.pos - b.pos);
  let order = pagePhrases.length > 0;
  if (!order) notes.order = 'No sample line was found in the page.';
  for (const raw of [false, true]) {
    if (!order) break;
    let problem;
    try { problem = orderProblem(pagePhrases, pdfText(pdfPath, raw)); } catch (e) { problem = e.message; }
    if (problem) { order = false; notes.order = `${raw ? 'raw' : 'default'} text: ${problem}`; }
  }
  return { oneColumn, atsCheck, order, notes };
}

/** All shipped designs: measure, and write the pictures and designs.json when `write` is set. */
export async function measureAll({ write = true, outDir = OUT_DIR } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'design-measure-'));
  // A new data folder: nothing of a real one is read or written.
  const saved = {};
  for (const k of ['OWNBUDDY_DATA_DIR', 'JOB_SEARCH_DATA_DIR', 'JOB_SEARCH_PROFILE', 'JOB_SEARCH_TRACKER', 'JOB_SEARCH_PDF_INDEX']) { saved[k] = process.env[k]; delete process.env[k]; }
  process.env.OWNBUDDY_DATA_DIR = join(work, 'data');
  mkdirSync(join(work, 'data'), { recursive: true });
  try {
    const { listDesigns } = await import('./lib/cv-design.mjs');
    const { preview, browserStatus } = await import('./lib/cv-design-preview.mjs');
    const { build } = await import('./cv-design.mjs');
    const status = browserStatus();
    if (!status.present) throw new Error('No browser is installed that can draw the pictures.');
    const designs = listDesigns().designs.filter((d) => d.layer === 'system' && !d.problem).sort((a, b) => a.name.localeCompare(b.name));
    const result = {};
    if (write) mkdirSync(outDir, { recursive: true });
    for (const d of designs) {
      const sample = SAMPLE_FOR[d.name] ?? 'en';
      const payload = JSON.parse(readFileSync(join(ROOT, SAMPLE_FILES[sample]), 'utf-8'));
      payload.candidate.photo = '';
      payload.page_format = 'a4';
      const shown = preview({ design: d.name, look: { showPhoto: false, pageFormat: 'a4' }, sample, cacheDir: join(work, 'cache') });
      if (!shown.ok) throw new Error(`${d.name}: ${shown.message}`);
      const built = build(payload, { design: d.name, profilePath: join(work, 'data', 'none.yml') });
      if (!built.ok) throw new Error(`${d.name}: ${built.message}`);
      const htmlPath = join(work, `${d.name}.html`);
      writeFileSync(htmlPath, built.html);
      const m = await measureFiles({ htmlPath, pdfPath: shown.pdf, payload, browserPath: status.path });
      result[d.name] = {
        oneColumn: m.oneColumn, atsCheck: m.atsCheck, order: m.order,
        pages: shown.pages, sample, picture: `${d.name}.png`, hash: designHash(d.path), notes: m.notes,
      };
      if (write) copyFileSync(shown.picture, join(outDir, `${d.name}.png`));
    }
    const file = { version: 1, paper: 'a4', designs: result };
    if (write) writeFileSync(join(outDir, 'designs.json'), `${JSON.stringify(file, null, 2)}\n`);
    return file;
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(work, { recursive: true, force: true });
  }
}

/** The label the page shows, computed from the three results. */
export function labelOf(name, r) {
  if (name === 'zh-minimal') return { label: 'Language design', reason: null };
  if (r.oneColumn && r.atsCheck && r.order) return { label: 'Recommended', reason: null };
  const reason = !r.oneColumn ? 'oneColumn' : !r.atsCheck ? 'atsCheck' : 'order';
  return { label: 'Alternative', reason };
}

const HELP = `Usage: node design-measure.mjs [--check]

Measures every shipped CV design with the made-up sample (one column, CV check, text order)
and writes ui/static/designs/<name>.png and designs.json.

Options:
  --check      measure and print the result table, write nothing
  --help, -h   print this and exit`;

if (isMainModule(import.meta.url) && (process.argv.includes('--help') || process.argv.includes('-h'))) {
  console.log(HELP);
} else if (isMainModule(import.meta.url)) {
  const write = !process.argv.includes('--check');
  measureAll({ write }).then((file) => {
    let ok = true;
    for (const [name, r] of Object.entries(file.designs)) {
      const l = labelOf(name, r);
      console.log([name.padEnd(11), `column ${r.oneColumn ? 'yes' : 'NO '}`, `check ${r.atsCheck ? 'yes' : 'NO '}`, `order ${r.order ? 'yes' : 'NO '}`, `pages ${r.pages}`, l.label + (l.reason ? ` (${l.reason})` : '')].join('  '));
      for (const n of Object.values(r.notes)) console.log(`    ${n}`);
      if (!r.pages) ok = false;
    }
    process.exit(ok ? 0 : 1);
  }).catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
