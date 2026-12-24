// tests/ui-contract-design.test.mjs: ui-write design-set on made-up data in a temp folder.
// Run:  node --test tests/ui-contract-design.test.mjs
import { test, beforeEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let data;
let career;
const hash = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const file = () => join(career, 'config', 'profile.yml');
const put = (t) => { writeFileSync(file(), t); rmSync(`${file()}.bak`, { force: true }); };
const now = () => readFileSync(file(), 'utf8');

function run(input, extra = []) {
  const r = spawnSync(process.execPath, [join(ROOT, 'ui-write.mjs'), 'design-set', ...extra, '--json'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, input: JSON.stringify(input),
    env: { PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: data, NO_COLOR: '1', JOB_SEARCH_DATA_DIR: career, OWNBUDDY_DATA_DIR: data },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not json */ }
  return { status: r.status, json };
}
const save = (body, extra) => run({ expectHash: hash(now()), ...body }, extra);

const BASE = `# My settings (made up)
candidate:
  full_name: "Jane Example"   # keep me

# Look of the CV
style:
  # the main colour
  accent_color: "#111111"   # old blue
  font_size: "10pt"

cv:
  output_format: "html" # html
  template: modern
`;

before(() => {
  data = realpathSync(mkdtempSync(join(tmpdir(), 'co-ui-design-')));
  career = join(data, 'career');
  mkdirSync(join(career, 'config'), { recursive: true });
  mkdirSync(join(data, 'ui-state'));
});
after(() => rmSync(data, { recursive: true, force: true }));
beforeEach(() => put(BASE));

test('a preset, sizes and a design change only their lines; comments stay; .bak holds the old file', () => {
  const r = save({ design: 'compact', look: { colour: 'teal', textSize: 'large', spacing: 'roomy', pageFormat: 'a4', showPhoto: false } });
  assert.equal(r.status, 0, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.changed, true);
  assert.equal(readFileSync(`${file()}.bak`, 'utf8'), BASE);
  const after = now();
  assert.match(after, /accent_color: "#0f766e"   # old blue/);
  assert.match(after, /# the main colour/);
  assert.match(after, /# Look of the CV/);
  assert.match(after, /  template: "compact"/);
  assert.match(after, /text_size: "large"/);
  assert.match(after, /spacing: "roomy"/);
  assert.match(after, /show_photo: false/);
  assert.match(after, /^page_format: "a4"$/m);
  assert.match(after, /font_size: "10pt"/);
  const kept = BASE.split('\n').filter((l) => !/accent_color|template/.test(l));
  for (const l of kept) assert.ok(after.split('\n').includes(l), `line lost: ${l}`);
});

test('"normal" and the standard design remove keys; reset removes the look keys but leaves the photo key', () => {
  save({ look: { colour: 'blue', textSize: 'small', showPhoto: false } });
  const r = save({ design: 'standard', reset: true });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const after = now();
  assert.doesNotMatch(after, /accent_color|text_size|template|tag_bg/);
  assert.match(after, /show_photo: false/);
  assert.match(after, /font_size: "10pt"/);
  assert.match(after, /output_format: "html" # html/);
  assert.match(after, /# the main colour/);
});

test('a hand typed colour is kept when colour is own; a choice left out is not touched', () => {
  const r = save({ look: { colour: 'own', textSize: 'small' } });
  assert.equal(r.json.ok, true);
  assert.match(now(), /accent_color: "#111111"/);
});

test('the dry run writes nothing and reports the change', () => {
  const r = save({ look: { colour: 'green' } }, ['--dry-run']);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.changed, true);
  assert.equal(now(), BASE);
  assert.equal(existsSync(`${file()}.bak`), false);
});

test('nothing to change writes nothing', () => {
  const r = save({ look: { colour: 'own' } });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.changed, false);
  assert.equal(now(), BASE);
});

test('a wrong or missing hash is refused', () => {
  const r = run({ expectHash: hash('something else'), look: { colour: 'blue' } });
  assert.equal(r.status, 1);
  assert.match(r.json.error, /changed somewhere else/);
  assert.equal(run({ look: { colour: 'blue' } }).json.ok, false);
  assert.equal(now(), BASE);
});

test('unknown words, unknown and bad design names are refused', () => {
  for (const body of [{ look: { colour: 'pink' } }, { look: { textSize: 'huge' } }, { look: { pageFormat: 'a5' } }, { look: { spacing: 1 } },
    { design: 'no-such-design' }, { design: '../x' }, { design: 'Modern Two' }, { design: 7 }, {}, { reset: 'yes' }]) {
    const r = save(body);
    assert.equal(r.json.ok, false, JSON.stringify(body));
    assert.equal(now(), BASE);
  }
});

test('an unusual file shape is refused with the line, and nothing is written', () => {
  const flow = 'candidate:\n  full_name: "Jane"\nstyle: { accent_color: "#111111" }\n';
  put(flow);
  let r = save({ look: { colour: 'blue' } });
  assert.equal(r.json.ok, false);
  assert.equal(r.json.line, 3);
  assert.equal(now(), flow);
  const text = 'style:\n  accent_color: >\n    "#111111"\n';
  put(text);
  r = save({ look: { colour: 'normal' } });
  assert.equal(r.json.ok, false);
  assert.equal(r.json.line, 2);
  assert.equal(now(), text);
  const scalar = 'style: plain\n';
  put(scalar);
  assert.equal(save({ look: { colour: 'blue' } }).json.ok, false);
  assert.equal(now(), scalar);
  assert.equal(existsSync(`${file()}.bak`), false);
});

test('a broken file, a mixed line end file and a missing file are refused', () => {
  put('style: [unclosed\n');
  assert.equal(save({ look: { colour: 'blue' } }).json.ok, false);
  assert.equal(now(), 'style: [unclosed\n');
  const mixed = 'a: 1\r\nstyle:\n  x: 1\n';
  put(mixed);
  assert.equal(save({ look: { colour: 'blue' } }).json.ok, false);
  assert.equal(now(), mixed);
  rmSync(file());
  const r = run({ expectHash: hash(''), look: { colour: 'blue' } });
  assert.equal(r.json.ok, false);
  assert.equal(existsSync(file()), false);
});

test('Windows line ends are kept, and a new section is added at the end', () => {
  const crlf = 'candidate:\r\n  full_name: "Jane"\r\n';
  put(crlf);
  const r = save({ look: { textSize: 'small' }, design: 'compact' });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const after = now();
  assert.ok(after.startsWith(crlf));
  assert.ok(!/[^\r]\n/.test(after));
  assert.match(after, /style:\r\n {2}text_size: "small"/);
});

test('removing the last key of a group removes the empty group, but keeps a group that has comments', () => {
  put('a: 1\nstyle:\n  text_size: "small"\ncv:\n  # note\n  show_photo: false\n');
  assert.equal(save({ look: { textSize: 'normal', showPhoto: true } }).json.ok, true);
  assert.equal(now(), 'a: 1\ncv:\n  # note\n');
});

test('reset leaves the photo choice as it is, and the photo can still be turned on by itself', () => {
  put('a: 1\nstyle:\n  accent_color: "#111111"\ncv:\n  show_photo: false\n');
  assert.equal(save({ reset: true }).json.ok, true);
  assert.equal(now(), 'a: 1\ncv:\n  show_photo: false\n');
  const on = save({ look: { showPhoto: true } });
  assert.equal(on.json.ok, true, JSON.stringify(on.json));
  assert.doesNotMatch(now(), /show_photo/);
});

test('pageFormat "auto" is saved, and "notchosen" removes the key', () => {
  put('a: 1\n');
  assert.equal(save({ look: { pageFormat: 'auto' } }).json.ok, true);
  assert.match(now(), /^page_format: "?auto"?$/m);
  assert.equal(save({ look: { pageFormat: 'notchosen' } }).json.ok, true);
  assert.doesNotMatch(now(), /page_format/);
});

test('removing a key keeps a comment on its own line above or after it; a comment on the key line goes with it', () => {
  put('style:\n  # above\n  text_size: "small" # same line\n  # after\n  spacing: "roomy"\n');
  assert.equal(save({ look: { textSize: 'normal' } }).json.ok, true);
  assert.equal(now(), 'style:\n  # above\n  # after\n  spacing: "roomy"\n');
});

test('Standard works when cv.template is the only key, also in a file that holds nothing else, and with a broken value', () => {
  put('cv:\n  template: modern\n');
  assert.equal(save({ design: 'standard' }).json.ok, true);
  assert.equal(now(), '');
  put('a: 1\n\ncv:\n  template: 5\n');
  assert.equal(save({ design: 'standard' }).json.ok, true);
  assert.equal(now(), 'a: 1\n');
  put('a: 1\r\ncv:\r\n  template: modern');
  assert.equal(save({ design: 'standard' }).json.ok, true);
  assert.equal(now(), 'a: 1');
});
