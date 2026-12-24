// The strict choice of a CV design and the design check (lib/cv-design.mjs).
// Reads the shipped template files as they are; holds no copy of their CSS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PARTIAL_SECTIONS } from '../cv-templates.mjs';
import { listDesigns, resolveDesign, designOfHtml, MAX_DESIGN_BYTES } from '../lib/cv-design.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = join(ROOT, 'templates');
const GOOD = '<style>body{color:#111}</style>{{NAME}}{{EXPERIENCE}}{{EDUCATION}}';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'cvd-'));
}
// A system folder with the standard design, and an empty user folder.
function layers(files = {}) {
  const root = tmp();
  const system = join(root, 'system');
  const user = join(root, 'user');
  mkdirSync(system);
  mkdirSync(user);
  writeFileSync(join(system, 'cv-template.html'), GOOD);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(user, name), text);
  return { root, system, user };
}
function problemOf(file, text) {
  const { system, user } = layers({ [file]: text });
  const name = file.split('.')[1];
  const d = listDesigns({ dir: system, userDir: user }).designs.find((x) => x.name === name);
  return d.problem;
}

test('every shipped design is listed and usable', () => {
  const { designs, problems } = listDesigns({ userDir: null });
  assert.deepEqual(problems, []);
  const names = designs.map((d) => d.name);
  for (const n of ['standard', 'modern', 'executive', 'leadership', 'compact', 'jake', 'ats', 'zh-minimal']) {
    assert.ok(names.includes(n), n);
  }
  assert.deepEqual(designs.filter((d) => d.problem).map((d) => d.name), []);
});

test('missing-part: a design without a required place', () => {
  const p = problemOf('cv-template.nope.html', '{{NAME}}{{EXPERIENCE}}');
  assert.equal(p.code, 'missing-part');
  assert.deepEqual(p.missing, ['EDUCATION']);
});

test('missing-section-file: a declared section with no file', () => {
  const p = problemOf('cv-template.nope.html', `<!-- job-search-template\nsections: ${PARTIAL_SECTIONS[0]}\n-->\n${GOOD}`);
  assert.equal(p.code, 'missing-section-file');
  assert.deepEqual(p.missing, [PARTIAL_SECTIONS[0]]);
  const bad = problemOf('cv-template.nope.html', `<!-- job-search-template\nsections: nonesuch\n-->\n${GOOD}`);
  assert.equal(bad.code, 'missing-section-file');
});

test('has-script: script tag, on attribute, script link, page refresh', () => {
  const cases = [
    '<script>1</script>',
    '<p onclick="x()">a</p>',
    '<a href="javascript:void(0)">a</a>',
    '<meta http-equiv="refresh" content="0;url=other.html">',
  ];
  for (const bit of cases) assert.equal(problemOf('cv-template.nope.html', GOOD + bit).code, 'has-script', bit);
});

test('has-embed: frame, object, embed, file link', () => {
  const cases = [
    '<iframe src="a.html"></iframe>',
    '<object data="a.pdf"></object>',
    '<embed src="a.pdf">',
    '<frameset><frame src="a.html"></frameset>',
    '<img src="file:///tmp/example.png">',
  ];
  for (const bit of cases) assert.equal(problemOf('cv-template.nope.html', GOOD + bit).code, 'has-embed', bit);
});

test('loads-from-internet: remote image, style link, css import', () => {
  const cases = [
    '<img src="https://example.com/a.png">',
    '<link rel="stylesheet" href="https://example.com/a.css">',
    '<style>@import url("https://example.com/a.css");</style>',
  ];
  for (const bit of cases) assert.equal(problemOf('cv-template.nope.html', GOOD + bit).code, 'loads-from-internet', bit);
});

test('normal links in the text are fine', () => {
  const p = problemOf('cv-template.nope.html', GOOD + '<a href="https://example.com/me">me</a><a href="mailto:a@example.com">m</a>');
  assert.equal(p, null);
});

test('file-unreadable: a design file that is a folder', () => {
  const { system, user } = layers();
  mkdirSync(join(user, 'cv-template.dir.html'));
  const d = listDesigns({ dir: system, userDir: user }).designs.find((x) => x.name === 'dir');
  assert.equal(d.problem.code, 'file-unreadable');
});

test('too-big: over 1 MB', () => {
  const p = problemOf('cv-template.nope.html', GOOD + '<!--' + 'x'.repeat(1024 * 1024) + '-->');
  assert.equal(p.code, 'too-big');
});

test('bad-name: a file name outside a-z 0-9 and hyphen is reported, others stay', () => {
  const { system, user } = layers({ 'cv-template.My Design.html': GOOD, 'cv-template.Upper.html': GOOD, 'cv-template.fine.html': GOOD });
  const r = listDesigns({ dir: system, userDir: user });
  assert.equal(r.problems.filter((p) => p.code === 'bad-name').length, 2);
  assert.deepEqual(r.designs.map((d) => d.name).sort(), ['fine', 'standard']);
});

test('two-files-one-name: a flat file and a pack file with the same name', () => {
  const { root, system, user } = layers({ 'cv-template.twin.html': GOOD });
  writeFileSync(join(user, 'cv-template.twin.html'), GOOD);
  mkdirSync(join(user, 'pack'));
  writeFileSync(join(user, 'pack', 'cv-template.twin.html'), GOOD);
  writeFileSync(join(user, 'cv-template.other.html'), GOOD);
  const r = listDesigns({ dir: system, userDir: user });
  assert.deepEqual(r.problems.map((p) => [p.code, p.name]), [['two-files-one-name', 'twin']]);
  assert.deepEqual(r.designs.map((d) => d.name).sort(), ['other', 'standard']);
  assert.equal(root.length > 0, true);
  const res = resolveDesign({ dir: system, userDir: user, name: 'twin', profilePath: join(root, 'none.yml') });
  assert.equal(res.problem.code, 'two-files-one-name');
});

test('profile-unreadable: broken YAML gives the line, never a fallback', () => {
  const { root, system, user } = layers();
  const profile = join(root, 'profile.yml');
  writeFileSync(profile, 'candidate:\n  name: A\ncv:\n  template: [oops\n');
  const r = resolveDesign({ dir: system, userDir: user, profilePath: profile });
  assert.equal(r.problem.code, 'profile-unreadable');
  assert.ok(Number.isInteger(r.problem.line));
  assert.equal(r.name, undefined);
});

test('profile-unreadable: the settings path is a folder', () => {
  const { root, system, user } = layers();
  const r = resolveDesign({ dir: system, userDir: user, profilePath: root });
  assert.equal(r.problem.code, 'profile-unreadable');
});

test('unknown-name: a name that does not exist, and a choice that is not text', () => {
  const { root, system, user } = layers({ 'cv-template.mine.html': GOOD });
  const profile = join(root, 'profile.yml');
  writeFileSync(profile, 'cv:\n  template: nonesuch\n');
  const a = resolveDesign({ dir: system, userDir: user, profilePath: profile });
  assert.equal(a.problem.code, 'unknown-name');
  assert.deepEqual(a.problem.available, ['mine', 'standard']);
  for (const value of ['42', '[a, b]', '{a: 1}']) {
    writeFileSync(profile, `cv:\n  template: ${value}\n`);
    assert.equal(resolveDesign({ dir: system, userDir: user, profilePath: profile }).problem.code, 'not-text', value);
  }
});

test('nothing chosen gives Standard; a name in the settings is used', () => {
  const { root, system, user } = layers({ 'cv-template.mine.html': GOOD });
  const profile = join(root, 'profile.yml');
  assert.equal(resolveDesign({ dir: system, userDir: user, profilePath: profile }).name, 'standard');
  writeFileSync(profile, 'candidate:\n  name: A\n');
  assert.equal(resolveDesign({ dir: system, userDir: user, profilePath: profile }).name, 'standard');
  writeFileSync(profile, 'cv:\n  template: ""\n');
  assert.equal(resolveDesign({ dir: system, userDir: user, profilePath: profile }).name, 'standard');
  writeFileSync(profile, 'cv:\n  template: Mine\n');
  const r = resolveDesign({ dir: system, userDir: user, profilePath: profile });
  assert.equal(r.name, 'mine');
  assert.equal(r.layer, 'user');
});

test('a chosen design that is broken gives its own problem, not a fallback', () => {
  const { root, system, user } = layers({ 'cv-template.mine.html': '{{NAME}}' });
  const profile = join(root, 'profile.yml');
  writeFileSync(profile, 'cv:\n  template: mine\n');
  const r = resolveDesign({ dir: system, userDir: user, profilePath: profile });
  assert.equal(r.problem.code, 'missing-part');
});

test('one broken own file does not hide the others', () => {
  const { system, user } = layers({ 'cv-template.bad.html': '<script>1</script>' + GOOD, 'cv-template.good.html': GOOD });
  const r = listDesigns({ dir: system, userDir: user });
  const by = Object.fromEntries(r.designs.map((d) => [d.name, d.problem?.code ?? null]));
  assert.deepEqual(by, { bad: 'has-script', good: null, standard: null });
});

// ---- designOfHtml ----

// A CV the way the builder makes it: placeholders filled, nothing else touched.
function build(file, fill = {}) {
  let html = readFileSync(file, 'utf-8');
  const values = { PAGE_WIDTH: '210mm', NAME: 'Jane Example', ...fill };
  html = html.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in values ? values[k] : ''));
  return html;
}
function shipped() {
  return listDesigns({ userDir: null }).designs;
}

test('designOfHtml finds all 8 shipped designs', () => {
  const all = shipped();
  assert.equal(all.length, 8);
  for (const d of all) {
    const r = designOfHtml(build(d.path), { userDir: null });
    assert.equal(r.recorded, true, d.name);
    assert.equal(r.name, d.name);
    assert.equal(r.own, false);
  }
});

test('designOfHtml: paper size and edited text do not matter', () => {
  const d = shipped().find((x) => x.name === 'modern');
  const letter = build(d.path, { PAGE_WIDTH: '8.5in', NAME: 'Someone Else', EXPERIENCE: '<p>Changed words</p>' });
  assert.equal(designOfHtml(letter, { userDir: null }).name, 'modern');
});

test('designOfHtml: a CV with a photo is still recognised', () => {
  for (const d of shipped()) {
    const html = build(d.path, { PHOTO: '<img class="cv-photo cv-photo--circle" src="data:image/png;base64,AAAA" alt="Jane Example">' });
    assert.equal(designOfHtml(html, { userDir: null }).name, d.name, d.name);
  }
});

test('designOfHtml: the look block added at PDF time is ignored', () => {
  const d = shipped().find((x) => x.name === 'compact');
  const html = build(d.path).replace('</head>', '<style id="job-search-dynamic-theme">:root { --accent: #123456 }</style>\n</head>');
  assert.equal(designOfHtml(html, { userDir: null }).name, 'compact');
});

test('designOfHtml: changed CSS is not recorded', () => {
  const d = shipped().find((x) => x.name === 'jake');
  const html = build(d.path).replace('</style>', 'h1 { letter-spacing: 9px }\n</style>');
  assert.deepEqual(designOfHtml(html, { userDir: null }), { recorded: false, reason: 'no-match' });
  assert.equal(designOfHtml('<p>no style at all</p>', { userDir: null }).recorded, false);
});

test('designOfHtml: two matching designs are not recorded', () => {
  const { user } = layers();
  const modern = shipped().find((x) => x.name === 'modern');
  copyFileSync(modern.path, join(user, 'cv-template.modern-copy.html'));
  const r = designOfHtml(build(modern.path), { userDir: user });
  assert.deepEqual(r, { recorded: false, reason: 'two-matches' });
});

test('designOfHtml: an own design is named as own', () => {
  const { system, user } = layers({ 'cv-template.mine.html': '<style>p{margin:3px}</style>{{NAME}}{{EXPERIENCE}}{{EDUCATION}}' });
  const r = designOfHtml('<style>p { margin: 3px }</style><p>x</p>'.replace('p { margin: 3px }', 'p{margin:3px}'), { dir: system, userDir: user });
  assert.equal(r.name, 'mine');
  assert.equal(r.own, true);
});

// ---- the command line ----

function cli(args, profile) {
  const env = { ...process.env, JOB_SEARCH_PROFILE: profile };
  return spawnSync(process.execPath, [join(ROOT, 'cv-templates.mjs'), ...args], { env, encoding: 'utf-8' });
}

test('resolve cv stops on broken YAML, an unknown name and a non-text choice', () => {
  const root = tmp();
  const profile = join(root, 'profile.yml');
  const cases = [
    ['cv:\n  template: [oops\n', /parse profile YAML/],
    ['cv:\n  template: nonesuch\n', /Template not found/],
    ['cv:\n  template: 7\n', /must be a design name written as text/],
    ['cv:\n  template:\n    - modern\n', /must be a design name written as text/],
  ];
  for (const [text, re] of cases) {
    writeFileSync(profile, text);
    const r = cli(['resolve', 'cv'], profile);
    assert.equal(r.status, 1, text);
    assert.match(r.stderr, re, text);
    assert.equal(r.stdout, '');
  }
});

test('resolve cv: nothing chosen gives Standard, a name gives that design', () => {
  const root = tmp();
  const profile = join(root, 'profile.yml');
  writeFileSync(profile, 'candidate:\n  name: A\n');
  assert.match(cli(['resolve', 'cv'], profile).stdout, /cv-template\.html\n$/);
  writeFileSync(profile, 'cv:\n  template: modern\n');
  assert.match(cli(['resolve', 'cv'], profile).stdout, /cv-template\.modern\.html\n$/);
  assert.equal(readdirSync(TEMPLATES).includes('cv-template.modern.html'), true);
});

// A section file gets the same checks and the same size limit as the design file.
function sectionProblem(sectionText) {
  const { system, user } = layers({ 'cv-template.nope.html': `<!-- job-search-template\nsections: ${PARTIAL_SECTIONS[0]}\n-->\n${GOOD}` });
  mkdirSync(join(user, 'sections'));
  writeFileSync(join(user, 'sections', `${PARTIAL_SECTIONS[0]}.html`), sectionText);
  return listDesigns({ dir: system, userDir: user }).designs.find((x) => x.name === 'nope');
}

test('a good section file leaves the design usable', () => {
  assert.equal(sectionProblem('<div>{{SUMMARY_TEXT}}</div>').problem, null);
});

test('a bad section file makes the design unusable, with the file named', () => {
  const script = sectionProblem('<script>1</script>').problem;
  assert.equal(script.code, 'has-script');
  assert.match(script.detail.join(' '), new RegExp(`sections/${PARTIAL_SECTIONS[0]}\\.html`));
  assert.equal(sectionProblem('<img src="https://example.com/a.png">').problem.code, 'loads-from-internet');
  assert.equal(sectionProblem('<iframe src="x.html"></iframe>').problem.code, 'has-embed');
});

test('a section file over the size limit is too-big', () => {
  const p = sectionProblem('<p>' + 'a'.repeat(MAX_DESIGN_BYTES + 10) + '</p>').problem;
  assert.equal(p.code, 'too-big');
  assert.match(p.detail.join(' '), /sections\//);
});
