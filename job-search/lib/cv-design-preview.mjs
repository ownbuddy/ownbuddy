// lib/cv-design-preview.mjs: the picture of a design with chosen look changes.
// Used by `cv-design.mjs preview`. It never reads or writes the person's CV,
// photo, PDF list or design records: everything is made in a new temporary folder
// from a made-up sample (Alex Example), with the real build-cv-html.mjs and
// generate-pdf.mjs. The only things it reads outside that folder are the chosen
// design file (and its section files) and the code; the only thing it writes
// outside is its cache.
//
//   browserStatus()                       -> { present, path, source }   (starts no browser)
//   previewKey(input)                     -> sha256 hex of everything that changes the picture
//   pruneCache(dir, keep = 60)            -> number of entries removed
//   cacheDirFor()                         -> {DATA}/ui-state/design-cache
//   preview({ design, look, sample, cacheDir }) -> { ok: true, cached, key, design, paper, pages, picture, pdf }
//                                                  | { ok: false, code, message }
// Codes: bad-input, unknown-word, no-browser, build-failed, render-failed, plus the problem codes of resolveDesign.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as yaml from 'js-yaml';
import { resolveDesign } from './cv-design.mjs';
import { keysFor } from './cv-look.mjs';
import { resolveBrowserExecutable } from './browser-launch.mjs';
import { getJobSearchRoot, getProfilePath } from '../path-resolver.mjs';
import { PAGE_WIDTHS, pageFormatForCountry } from './page-format.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SAMPLES = { en: 'cv-design-sample.json', zh: 'cv-design-sample-zh.json' };
export const PHOTO_FILE = 'cv-design-photo.png';
export const CACHE_KEEP = 60;
const STEP_LIMIT_MS = 25_000;
// Code whose change changes the picture.
const CODE_FILES = ['build-cv-html.mjs', 'generate-pdf.mjs', 'theme-style.mjs', 'lib/cv-look.mjs', 'lib/page-format.mjs', 'lib/cv-design-preview.mjs'];

const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
const sha = (...parts) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(typeof p === 'string' || Buffer.isBuffer(p) ? p : JSON.stringify(p)).update('\0');
  return h.digest('hex');
};

/** Is there a browser to draw with? Looks for the file; starts nothing. */
export function browserStatus() {
  const found = resolveBrowserExecutable();
  if (found) return { present: existsSync(found.path), path: found.path, source: found.source };
  try {
    // Playwright's own browser: the full build or the headless shell beside it.
    const req = createRequireFromRoot();
    const full = req('playwright').chromium.executablePath();
    if (full && existsSync(full)) return { present: true, path: full, source: 'playwright' };
    let dir = dirname(full || '');
    while (dir && dir !== dirname(dir) && !/^chromium-/.test(dir.split(/[\\/]/).pop())) dir = dirname(dir);
    const base = dirname(dir);
    if (dir !== base && existsSync(base) && readdirSync(base).some((n) => n.startsWith('chromium_headless_shell-'))) {
      return { present: true, path: null, source: 'playwright' };
    }
  } catch { /* no playwright */ }
  return { present: false, path: null, source: null };
}
function createRequireFromRoot() { return createRequire(join(ROOT, 'package.json')); }

export function cacheDirFor() {
  const data = process.env.OWNBUDDY_DATA_DIR?.trim();
  return data ? join(resolve(data), 'ui-state', 'design-cache') : join(getJobSearchRoot(), 'data', 'ui-state', 'design-cache');
}

function readOr(path) {
  try { return readFileSync(path); } catch { return ''; }
}
// The design file and the section files the builder reads beside it.
function designFiles(path) {
  const out = [readOr(path)];
  const sections = join(dirname(path), 'sections');
  try {
    for (const n of readdirSync(sections).sort()) out.push(n, readOr(join(sections, n)));
  } catch { /* no section files */ }
  return out;
}

// { look words checked } -> { keys } | { error }
function lookKeys(look) {
  const keys = keysFor(look ?? {});
  if (keys.ignored.length) return { error: `Not a known choice: ${keys.ignored.map((i) => `${i.key} "${String(i.value)}"`).join(', ')}` };
  return { keys };
}

/** What decides the picture. Same input, same key. */
export function previewKey({ designPath, look, sample }) {
  const k = lookKeys(look);
  const sampleName = SAMPLES[sample] ? sample : 'en';
  return sha(
    designFiles(designPath),
    k.keys ?? k.error,
    sampleName,
    readOr(join(ROOT, 'examples', SAMPLES[sampleName])),
    readOr(join(ROOT, 'examples', PHOTO_FILE)),
    CODE_FILES.map((f) => readOr(join(ROOT, f))),
  );
}

/** Keep the newest `keep` entries (a key's .json, .png and .pdf go together). */
export function pruneCache(dir, keep = CACHE_KEEP) {
  let names;
  try { names = readdirSync(dir); } catch { return 0; }
  const entries = names.filter((n) => /^[0-9a-f]{64}\.json$/.test(n))
    .map((n) => ({ key: n.slice(0, -5), time: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.time - a.time);
  let removed = 0;
  for (const e of entries.slice(keep)) {
    for (const ext of ['json', 'png', 'pdf']) rmSync(join(dir, `${e.key}.${ext}`), { force: true });
    removed += 1;
  }
  return removed;
}

function runStep(script, args, env) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], { env, encoding: 'utf-8', timeout: STEP_LIMIT_MS, cwd: ROOT });
}

export function preview({ design, look, sample = 'en', cacheDir = cacheDirFor() } = {}) {
  if (typeof design !== 'string' || !/^[a-z0-9-]{1,60}$/.test(design)) return fail('bad-input', 'The design name is not valid');
  if (!SAMPLES[sample]) return fail('bad-input', 'The sample is not known');
  const lk = lookKeys(look);
  if (lk.error) return fail('unknown-word', lk.error);
  const resolved = resolveDesign({ name: design });
  if (resolved.problem) return fail(resolved.problem.code, (resolved.problem.detail && resolved.problem.detail[0]) || 'This design cannot be used', { problem: resolved.problem });

  const key = previewKey({ designPath: resolved.path, look, sample });
  const pngPath = join(cacheDir, `${key}.png`);
  const pdfPath = join(cacheDir, `${key}.pdf`);
  const metaPath = join(cacheDir, `${key}.json`);
  const info = (cached, meta) => ({ ok: true, cached, key, design: resolved.name, ...meta, picture: pngPath, pdf: pdfPath });
  if (existsSync(metaPath) && existsSync(pngPath) && existsSync(pdfPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
      const now = new Date();
      utimesSync(metaPath, now, now); // newest stays
      return info(true, { paper: meta.paper, pages: meta.pages });
    } catch { /* a damaged entry is drawn again */ }
  }

  const browser = browserStatus();
  if (!browser.present) return fail('no-browser', 'No browser is installed that can draw the picture.');

  const work = mkdtempSync(join(tmpdir(), 'cv-design-preview-'));
  try {
    for (const d of ['config', 'data', 'output']) mkdirSync(join(work, d));
    // A new data folder holding only the look. No CV, photo, PDF list or records.
    const doc = {};
    if (Object.keys(lk.keys.style).length) doc.style = { ...lk.keys.style };
    if (lk.keys.page_format) doc.page_format = lk.keys.page_format;
    if (Object.keys(lk.keys.cv).length) doc.cv = { ...lk.keys.cv };
    const profile = getProfilePath(work);
    writeFileSync(profile, Object.keys(doc).length ? yaml.dump(doc) : '# the sample has no settings\n');

    const payload = JSON.parse(readFileSync(join(ROOT, 'examples', SAMPLES[sample]), 'utf-8'));
    payload.candidate.photo = `data:image/png;base64,${readFileSync(join(ROOT, 'examples', PHOTO_FILE)).toString('base64')}`;
    // The sheet: a chosen size, else the country of the sample (like "not chosen yet").
    const paper = (lk.keys.page_format && lk.keys.page_format !== 'auto' ? lk.keys.page_format : null)
      ?? pageFormatForCountry(payload.country) ?? 'a4';
    payload.page_format = paper;
    const payloadPath = join(work, 'payload.json');
    writeFileSync(payloadPath, JSON.stringify(payload));

    const env = { ...process.env };
    for (const k of ['JOB_SEARCH_TRACKER', 'JOB_SEARCH_PROFILE', 'JOB_SEARCH_PDF_INDEX', 'JOB_SEARCH_DATA_DIR', 'OWNBUDDY_DATA_DIR', 'JOB_SEARCH_PDF_SHARED', 'JOB_SEARCH_OUTPUT_DIR']) delete env[k];
    env.JOB_SEARCH_ROOT = work;
    // The browser found for the real data folder, since this one has no .env.
    if (browser.path) env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = browser.path;

    const html = join(work, 'output', 'cv.html');
    const built = runStep('build-cv-html.mjs', [payloadPath, html, resolved.path], env);
    if (built.status !== 0 || !existsSync(html)) return fail('build-failed', firstLine(built.stderr) || 'The sample could not be built.');
    const pdf = join(work, 'output', 'cv.pdf');
    const png = join(work, 'output', 'page1.png');
    const drawn = runStep('generate-pdf.mjs', [html, pdf, `--format=${paper}`, `--picture=${png}`, '--skip-fact-check', '--max-pages=9'], env);
    if (drawn.status !== 0 || !existsSync(pdf) || !existsSync(png)) return fail('render-failed', firstLine(drawn.stderr) || firstLine(drawn.stdout) || 'The picture could not be drawn.');
    const pages = Number(/Pages:\s*(\d+)/.exec(drawn.stdout)?.[1]) || null;

    mkdirSync(cacheDir, { recursive: true });
    copyFileSync(png, pngPath);
    copyFileSync(pdf, pdfPath);
    writeFileSync(metaPath, JSON.stringify({ design: resolved.name, paper, pages, width: PAGE_WIDTHS[paper], made: new Date().toISOString() }));
    pruneCache(cacheDir, CACHE_KEEP);
    return info(false, { paper, pages });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function firstLine(text) {
  return String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
}
