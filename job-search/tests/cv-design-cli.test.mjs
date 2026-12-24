// cv-design.mjs: status, build and preview, and the preview cache.
// Made-up data only. Each test has its own data folder and its own cache folder;
// the real data folder is never named. Browser checks are skipped when no browser is installed.
//
// Run:  node test-all.mjs --only tests/cv-design-cli.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listDesigns } from '../lib/cv-design.mjs';
import { listTree } from '../lib/walk-tree.mjs';
import { designHash } from '../design-measure.mjs';
import { browserStatus, previewKey, pruneCache, CACHE_KEEP } from '../lib/cv-design-preview.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(ROOT, 'cv-design.mjs');
const SAMPLE = join(ROOT, 'examples', 'cv-design-sample.json');
const SAMPLE_ZH = join(ROOT, 'examples', 'cv-design-sample-zh.json');
const GOOD = '<style>p{color:#111}</style><p>{{NAME}}</p>{{EXPERIENCE}}{{EDUCATION}}';

function world(profile) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cvdcli-')));
  mkdirSync(join(dir, 'config'));
  mkdirSync(join(dir, 'data', 'templates'), { recursive: true });
  if (profile !== undefined) writeFileSync(join(dir, 'config', 'profile.yml'), profile);
  return { dir, cache: join(dir, 'ldata', 'ui-state', 'design-cache') };
}
function envOf(w, extra = {}) {
  const env = { ...process.env };
  for (const k of ['JOB_SEARCH_TRACKER', 'JOB_SEARCH_PROFILE', 'JOB_SEARCH_PDF_INDEX', 'JOB_SEARCH_DATA_DIR', 'JOB_SEARCH_PDF_SHARED']) delete env[k];
  return { ...env, JOB_SEARCH_ROOT: w.dir, OWNBUDDY_DATA_DIR: join(w.dir, 'ldata'), ...extra };
}
function cli(w, args, { input, env } = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: envOf(w, env), input, encoding: 'utf-8', timeout: 120_000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not json */ }
  return { code: r.status, json, out: r.stdout, err: r.stderr };
}
const clean = (w) => rmSync(w.dir, { recursive: true, force: true });
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const payload = () => JSON.parse(readFileSync(SAMPLE, 'utf-8'));

// ---- status ----

test('status: nothing chosen gives Standard, all designs, no settings hash', () => {
  const w = world();
  try {
    const r = cli(w, ['status']);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.usable, true);
    assert.equal(r.json.design.name, 'standard');
    assert.equal(r.json.problem, null);
    assert.equal(r.json.designs.length, 8);
    assert.equal(r.json.settingsHash, null);
    assert.equal(r.json.paper.setting, null);
    assert.match(r.json.paper.note, /Not chosen yet\. The country of the job decides/);
    assert.equal(typeof r.json.browser.present, 'boolean');
    assert.equal(r.json.look.colour, 'normal');
  } finally { clean(w); }
});

test('status: the chosen design, the look, the paper and the hash of the settings file', () => {
  const text = 'cv:\n  template: modern\n  show_photo: false\npage_format: letter\nstyle:\n  text_size: large\n';
  const w = world(text);
  try {
    const j = cli(w, ['status']).json;
    assert.equal(j.design.name, 'modern');
    assert.equal(j.look.textSize, 'large');
    assert.equal(j.look.showPhoto, false);
    assert.equal(j.paper.setting, 'letter');
    assert.equal(j.paper.follows, null);
    assert.equal(j.settingsHash, sha(text));
    assert.equal(j.chosen, 'modern');
    assert.equal(j.hasPhoto, false);
  } finally { clean(w); }
});

test('status: every design carries its design hash, the same one design-measure.mjs makes', () => {
  const w = world('');
  try {
    const j = cli(w, ['status']).json;
    for (const d of listDesigns().designs) assert.equal(j.designs.find((x) => x.name === d.name).hash, designHash(d.path));
    assert.match(j.designs[0].hash, /^[0-9a-f]{64}$/);
    assert.equal(j.chosen, null);
  } finally { clean(w); }
});

test('status: a broken choice is reported with exit 0 and no design', () => {
  const cases = [
    ['cv:\n  template: [oops\n', 'profile-unreadable'],
    ['cv:\n  template: nonesuch\n', 'unknown-name'],
    ['cv:\n  template: 5\n', 'not-text'],
  ];
  for (const [text, code] of cases) {
    const w = world(text);
    try {
      const r = cli(w, ['status']);
      assert.equal(r.code, 0);
      assert.equal(r.json.usable, false);
      assert.equal(r.json.design, null);
      assert.equal(r.json.problem.code, code);
      assert.equal(r.json.designs.length, 8, 'the designs still list');
    } finally { clean(w); }
  }
});

test('status: an own design with a problem is listed, and "no place for" is named', () => {
  const w = world();
  try {
    writeFileSync(join(w.dir, 'data', 'templates', 'cv-template.mine.html'), GOOD);
    writeFileSync(join(w.dir, 'data', 'templates', 'cv-template.bad.html'), GOOD + '<script>1</script>');
    const j = cli(w, ['status']).json;
    const mine = j.designs.find((d) => d.name === 'mine');
    assert.equal(mine.own, true);
    assert.equal(mine.usable, true);
    assert.ok(mine.noPlaceFor.includes('skills'));
    assert.ok(!mine.noPlaceFor.includes('experience'));
    const bad = j.designs.find((d) => d.name === 'bad');
    assert.equal(bad.usable, false);
    assert.equal(bad.problem.code, 'has-script');
    assert.equal(j.designs.find((d) => d.name === 'modern').usable, true);
  } finally { clean(w); }
});

test('status starts no browser', () => {
  const w = world();
  try {
    const marker = join(w.dir, 'browser-started');
    const fake = join(w.dir, 'fake-browser.sh');
    writeFileSync(fake, `#!/bin/sh\necho started > "${marker}"\n`);
    chmodSync(fake, 0o755);
    const r = cli(w, ['status'], { env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: fake } });
    assert.equal(r.json.browser.present, true);
    assert.equal(existsSync(marker), false);
    const none = cli(w, ['status'], { env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: join(w.dir, 'missing') } });
    assert.equal(none.json.browser.present, false);
  } finally { clean(w); }
});

// ---- build ----

test('build: the chosen design, from the profile, with the paper size', () => {
  const w = world('cv:\n  template: modern\n');
  try {
    const r = cli(w, ['build', '--in', SAMPLE]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.design.name, 'modern');
    assert.match(r.json.html, /name: Modern/);
    assert.match(r.json.html, /Alex Example/);
    assert.deepEqual(r.json.paper, { format: 'a4', width: '210mm', source: 'country', country: 'DE' });
    assert.match(r.json.html, /210mm/);
    assert.deepEqual(r.json.noPlaceFor, []);
    assert.deepEqual(r.json.warnings, []);
  } finally { clean(w); }
});

test('build: a payload on stdin and --design', () => {
  const w = world('cv:\n  template: modern\n');
  try {
    const r = cli(w, ['build', '--design', 'compact'], { input: readFileSync(SAMPLE, 'utf-8') });
    assert.equal(r.json.design.name, 'compact');
  } finally { clean(w); }
});

test('build: a saved paper size always wins, also over the payload; unset follows the payload, then the country', () => {
  const us = { ...payload(), country: 'US' };
  const none = { ...payload() };
  delete none.country;
  const cases = [
    [undefined, us, 'letter', 'country'],
    [undefined, none, 'letter', 'default'],
    ['page_format: auto\n', payload(), 'a4', 'country'],
    ['page_format: letter\n', payload(), 'letter', 'profile'],
    ['page_format: a4\n', { ...payload(), page_format: 'letter' }, 'a4', 'profile'],
    ['page_format: auto\n', { ...payload(), page_format: 'letter' }, 'a4', 'country'],
    ['page_format: auto\n', { ...none, page_format: 'a4' }, 'a4', 'payload'],
    [undefined, { ...none, page_format: 'a4' }, 'a4', 'payload'],
  ];
  for (const [profile, body, format, source] of cases) {
    const w = world(profile);
    try {
      const r = cli(w, ['build'], { input: JSON.stringify(body) });
      assert.equal(r.json.ok, true, r.out);
      assert.equal(r.json.paper.format, format, `${profile} ${source}`);
      assert.equal(r.json.paper.source, source);
      assert.match(r.json.html, format === 'a4' ? /max-width:\s*210mm/ : /max-width:\s*8\.5in/);
    } finally { clean(w); }
  }
});

test('build: a design with no place for a section warns in plain words', () => {
  const w = world('cv:\n  template: mine\n');
  try {
    writeFileSync(join(w.dir, 'data', 'templates', 'cv-template.mine.html'), GOOD + '{{SUMMARY_TEXT}}');
    const r = cli(w, ['build', '--in', SAMPLE]);
    assert.equal(r.json.ok, true, r.out);
    assert.deepEqual(r.json.noPlaceFor, ['competencies', 'projects', 'certifications', 'awards', 'skills']);
    assert.equal(r.json.warnings[0], 'This design has no place for: Core competencies, Projects, Certifications, Awards, Skills');
    const small = { ...payload(), competencies: [], projects: [], certifications: [], awards: [], skills: [] };
    const s = cli(w, ['build'], { input: JSON.stringify(small) });
    assert.deepEqual(s.json.noPlaceFor, [], 'an empty section needs no place');
  } finally { clean(w); }
});

test('build: errors have codes and exit 1', () => {
  const w = world('cv:\n  template: nonesuch\n');
  try {
    const a = cli(w, ['build', '--in', SAMPLE]);
    assert.equal(a.code, 1);
    assert.equal(a.json.ok, false);
    assert.equal(a.json.code, 'unknown-name');
    assert.equal(cli(w, ['build', '--design', 'modern'], { input: '{nope' }).json.code, 'bad-input');
    assert.equal(cli(w, ['build', '--design', 'modern'], { input: '[1]' }).json.code, 'bad-input');
    const broken = payload();
    delete broken.experience[0].role;
    const b = cli(w, ['build', '--design', 'modern'], { input: JSON.stringify(broken) });
    assert.equal(b.json.code, 'payload-invalid');
    assert.ok(b.json.errors.length > 0);
    writeFileSync(join(w.dir, 'config', 'profile.yml'), 'cv:\n  template: [oops\n');
    assert.equal(cli(w, ['build', '--in', SAMPLE]).json.code, 'profile-unreadable');
  } finally { clean(w); }
});

test('both samples build in every shipped design', () => {
  const w = world();
  try {
    for (const d of listDesigns({ userDir: null }).designs) {
      for (const [file, text] of [[SAMPLE, /Alex Example/], [SAMPLE_ZH, /示例/]]) {
        const r = cli(w, ['build', '--design', d.name, '--in', file]);
        assert.equal(r.json.ok, true, `${d.name} ${file}: ${r.out.slice(0, 200)}`);
        assert.match(r.json.html, text);
      }
    }
  } finally { clean(w); }
});

// ---- preview ----

const IN = (design = 'modern', look = { colour: 'teal' }) => JSON.stringify({ design, look });

test('preview: refuses what it does not know', () => {
  const w = world();
  try {
    assert.equal(cli(w, ['preview'], { input: IN('modern', { colour: 'purple' }) }).json.code, 'unknown-word');
    assert.equal(cli(w, ['preview'], { input: IN('../etc') }).json.code, 'bad-input');
    assert.equal(cli(w, ['preview'], { input: IN('nonesuch') }).json.code, 'unknown-name');
    assert.equal(cli(w, ['preview'], { input: '{"design":"modern","sample":"fr"}' }).json.code, 'bad-input');
    writeFileSync(join(w.dir, 'data', 'templates', 'cv-template.bad.html'), GOOD + '<script>1</script>');
    assert.equal(cli(w, ['preview'], { input: IN('bad') }).json.code, 'has-script');
    assert.equal(cli(w, ['preview'], { input: 'nope' }).json.code, 'bad-input');
  } finally { clean(w); }
});

test('preview: a missing browser gives the code no-browser', () => {
  const w = world();
  try {
    const r = cli(w, ['preview'], { input: IN(), env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: join(w.dir, 'missing') } });
    assert.equal(r.code, 1);
    assert.equal(r.json.code, 'no-browser');
    assert.equal(existsSync(w.cache), false, 'nothing is written');
  } finally { clean(w); }
});

test('preview: a cached picture is used, even without a browser', () => {
  const w = world();
  try {
    const modern = listDesigns({ userDir: null }).designs.find((d) => d.name === 'modern');
    const look = { colour: 'teal' };
    const key = previewKey({ designPath: modern.path, look, sample: 'en' });
    mkdirSync(w.cache, { recursive: true });
    writeFileSync(join(w.cache, `${key}.png`), 'png');
    writeFileSync(join(w.cache, `${key}.pdf`), 'pdf');
    writeFileSync(join(w.cache, `${key}.json`), JSON.stringify({ paper: 'a4', pages: 1 }));
    const r = cli(w, ['preview'], { input: IN('modern', look), env: { PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH: join(w.dir, 'missing') } });
    assert.equal(r.json.ok, true, r.out);
    assert.equal(r.json.cached, true);
    assert.equal(r.json.picture, join(w.cache, `${key}.png`));
    assert.equal(r.json.pages, 1);
    // another look is another key
    assert.notEqual(previewKey({ designPath: modern.path, look: { colour: 'red' }, sample: 'en' }), key);
    assert.notEqual(previewKey({ designPath: modern.path, look, sample: 'zh' }), key);
  } finally { clean(w); }
});

test('the cache keeps the newest 60 entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cvdcache-'));
  try {
    const keys = [];
    for (let i = 0; i < 65; i += 1) {
      const key = createHash('sha256').update(String(i)).digest('hex');
      keys.push(key);
      for (const ext of ['json', 'png', 'pdf']) writeFileSync(join(dir, `${key}.${ext}`), 'x');
      const t = new Date(Date.now() - (65 - i) * 1000);
      for (const ext of ['json', 'png', 'pdf']) utimesSync(join(dir, `${key}.${ext}`), t, t);
    }
    assert.equal(CACHE_KEEP, 60);
    assert.equal(pruneCache(dir), 5);
    const left = readdirSync(dir).filter((n) => n.endsWith('.json')).length;
    assert.equal(left, 60);
    assert.equal(existsSync(join(dir, `${keys[0]}.png`)), false, 'the oldest is gone');
    assert.equal(existsSync(join(dir, `${keys[64]}.png`)), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- preview with a real browser ----

const SKIP = browserStatus().present ? false : 'no browser is installed here';

function snapshot(dir, skip) {
  return listTree(dir, { links: 'follow', allowNestedCheckouts: true, skip: (entry, parent) => skip(join(parent, entry.name)) })
    .map((p) => {
      const s = statSync(p);
      return `${p}:${s.size}:${s.mtimeMs}:${createHash('sha256').update(readFileSync(p)).digest('hex')}`;
    });
}

test('preview: draws a picture and a PDF, then uses the cache; the person\'s files are untouched', { skip: SKIP }, () => {
  const w = world('page_format: letter\nstyle:\n  accent_color: "#112233"\ncandidate:\n  photo: photo.png\n');
  try {
    // Marker files: the CV, the photo, the PDF list and the design records.
    writeFileSync(join(w.dir, 'cv.md'), '# Marker Person\n');
    writeFileSync(join(w.dir, 'photo.png'), 'marker photo');
    writeFileSync(join(w.dir, 'data', 'pdf-index.tsv'), '# marker\n');
    writeFileSync(join(w.dir, 'data', 'pdf-designs.tsv'), '# marker\n');
    mkdirSync(join(w.dir, 'output'));
    writeFileSync(join(w.dir, 'output', 'cv-marker.pdf'), 'marker pdf');
    const skip = (p) => p.startsWith(join(w.dir, 'ldata'));
    const before = snapshot(w.dir, skip);

    const a = cli(w, ['preview'], { input: IN('jake', { colour: 'teal', textSize: 'large', pageFormat: 'a4', showPhoto: true }) });
    assert.equal(a.json.ok, true, a.out + a.err);
    assert.equal(a.json.cached, false);
    assert.equal(a.json.paper, 'a4');
    assert.ok(a.json.pages >= 1);
    assert.equal(readFileSync(a.json.picture).subarray(1, 4).toString(), 'PNG');
    assert.equal(readFileSync(a.json.pdf).subarray(0, 4).toString(), '%PDF');
    assert.ok(a.json.picture.startsWith(w.cache));

    const b = cli(w, ['preview'], { input: IN('jake', { colour: 'teal', textSize: 'large', pageFormat: 'a4', showPhoto: true }) });
    assert.equal(b.json.cached, true);
    assert.equal(b.json.key, a.json.key);

    assert.deepEqual(snapshot(w.dir, skip), before, 'nothing outside the cache changed');
    assert.deepEqual(readdirSync(w.cache).sort(), [`${a.json.key}.json`, `${a.json.key}.pdf`, `${a.json.key}.png`]);
  } finally { clean(w); }
});

test('preview: the picture changes with the look', { skip: SKIP }, () => {
  const w = world();
  try {
    const a = cli(w, ['preview'], { input: IN('modern', { colour: 'red' }) }).json;
    const b = cli(w, ['preview'], { input: IN('modern', { colour: 'green' }) }).json;
    assert.equal(a.ok && b.ok, true);
    assert.notEqual(a.key, b.key);
    assert.notDeepEqual(readFileSync(a.picture), readFileSync(b.picture));
    const noPhoto = cli(w, ['preview'], { input: IN('modern', { colour: 'red', showPhoto: false }) }).json;
    assert.notDeepEqual(readFileSync(a.picture), readFileSync(noPhoto.picture));
  } finally { clean(w); }
});
