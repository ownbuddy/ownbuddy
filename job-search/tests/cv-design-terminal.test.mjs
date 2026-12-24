// Terminal builders use the chosen design (cv.template) when no template is
// given, stop on a broken choice, and honour cv.show_photo (made-up data only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const payload = {
  lang: 'en', page_format: 'a4',
  candidate: { name: 'Test Candidate', email: 'test@example.com', photo: PNG, photo_style: 'circle' },
  summary: 'Test summary', competencies: ['Testing'],
  experience: [{ company: 'Test Co', role: 'Engineer', dates: '2026', bullets: ['Built tests.'] }],
  projects: [], education: [{ title: 'BSc', org: 'Test University', year: '2025' }],
  certifications: [], skills: [{ category: 'Tools', items: ['Node.js'] }],
};

function build(profileYml, templateArg) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-design-terminal-'));
  const root = join(dir, 'data-root');
  mkdirSync(join(root, 'config'), { recursive: true });
  writeFileSync(join(root, 'config', 'profile.yml'), profileYml);
  const input = join(dir, 'input.json');
  const output = join(dir, 'out.html');
  writeFileSync(input, JSON.stringify(payload));
  const args = ['build-cv-html.mjs', input, output, ...(templateArg ? [templateArg] : [])];
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, JOB_SEARCH_ROOT: root, JOB_SEARCH_PROFILE: join(root, 'config', 'profile.yml') },
  });
  return { result, output, html: existsSync(output) ? readFileSync(output, 'utf8') : null };
}

const std = join(ROOT, 'templates', 'cv-template.html');
const modern = join(ROOT, 'templates', 'cv-template.modern.html');
const PHOTO = `candidate:\n  photo: ${JSON.stringify(PNG)}\n`;

test('nothing set: output is byte for byte the standard design', () => {
  const a = build('candidate:\n  full_name: Test Candidate\n');
  const b = build('candidate:\n  full_name: Test Candidate\n', std);
  assert.equal(a.result.status, 0, a.result.stderr);
  assert.equal(a.html, b.html);
});

test('cv.template: modern without an argument gives Modern', () => {
  const a = build('cv:\n  template: modern\n');
  const b = build('cv:\n  template: modern\n', modern);
  assert.equal(a.result.status, 0, a.result.stderr);
  assert.equal(a.html, b.html);
  assert.notEqual(a.html, build('x: 1\n').html);
});

test('an explicit argument still wins over cv.template', () => {
  const a = build('cv:\n  template: modern\n', std);
  const b = build('x: 1\n', std);
  assert.equal(a.html, b.html);
});

test('unknown design, non-text choice and broken YAML stop with an error and write no file', () => {
  for (const yml of ['cv:\n  template: nope-design\n', 'cv:\n  template: [a, b]\n', 'cv: [unclosed\n  x: : :\n']) {
    const r = build(yml);
    assert.notEqual(r.result.status, 0, yml);
    assert.match(r.result.stderr, /cannot be used/);
    assert.equal(r.html, null);
  }
});

test('cv.show_photo: false leaves the photo out; default keeps it', () => {
  assert.match(build(PHOTO, std).html, /<img class="cv-photo/);
  const off = build(`${PHOTO}cv:\n  show_photo: false\n`, std);
  assert.equal(off.result.status, 0, off.result.stderr);
  assert.doesNotMatch(off.html, /<img class="cv-photo/);
});

test('no path names the standard file as fixed', () => {
  const html = readFileSync(join(ROOT, 'build-cv-html.mjs'), 'utf8');
  assert.doesNotMatch(html, /templateArg \? resolve\(templateArg\) : TEMPLATE_PATH/);
  const tailor = readFileSync(join(ROOT, 'openai-tailor.mjs'), 'utf8');
  assert.doesNotMatch(tailor, /join\(ROOT, 'templates', 'cv-template\.html'\)/);
  assert.match(tailor, /resolveDesign/);
  const batch = readFileSync(join(ROOT, 'batch', 'batch-prompt.md'), 'utf8');
  assert.doesNotMatch(batch, /and `templates\/cv-template\.html`/);
  assert.match(batch, /build-cv-html\.mjs/);
});
