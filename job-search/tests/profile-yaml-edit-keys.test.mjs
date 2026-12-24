// lib/profile-yaml-edit.mjs editProfileKeys: removing and replacing keys line by line. Made-up text only.
// Run:  node test-all.mjs --only tests/profile-yaml-edit-keys.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editProfileKeys } from '../lib/profile-yaml-edit.mjs';

const rm = (source, ...paths) => editProfileKeys(source, { remove: paths });
const setTo = (source, path, value) => editProfileKeys(source, { set: [{ path, value }] });

test('the only key under cv: goes with its empty cv: line, the rest stays byte for byte', () => {
  const src = '# top\na: 1   # keep\n\ncv:\n  template: modern\n\nb: "two"\n';
  assert.deepEqual(rm(src, ['cv', 'template']), { text: '# top\na: 1   # keep\n\nb: "two"\n' });
});

test('the same for the last key under style:', () => {
  assert.deepEqual(rm('a: 1\nstyle:\n  text_size: small\nb: 2\n', ['style', 'text_size']), { text: 'a: 1\nb: 2\n' });
});

test('a value that is a number or empty is removed like any other', () => {
  assert.deepEqual(rm('a: 1\ncv:\n  template: 5\n', ['cv', 'template']), { text: 'a: 1\n' });
  assert.deepEqual(rm('a: 1\ncv:\n  template:\nb: 2\n', ['cv', 'template']), { text: 'a: 1\nb: 2\n' });
});

test('the file may become empty, or hold only comments', () => {
  assert.deepEqual(rm('cv:\n  template: modern\n', ['cv', 'template']), { text: '' });
  assert.deepEqual(rm('# my notes\ncv:\n  template: modern\n', ['cv', 'template']), { text: '# my notes\n' });
});

test('Windows line ends are kept', () => {
  assert.deepEqual(rm('a: 1\r\ncv:\r\n  template: modern\r\n', ['cv', 'template']), { text: 'a: 1\r\n' });
  assert.deepEqual(rm('cv:\r\n  template: modern\r\n', ['cv', 'template']), { text: '' });
  assert.deepEqual(setTo('a: 1\r\ncv:\r\n  template: old\r\n', ['cv', 'template'], 'modern'), { text: 'a: 1\r\ncv:\r\n  template: "modern"\r\n' });
});

test('a file without a newline at the end keeps having none', () => {
  assert.deepEqual(rm('a: 1\ncv:\n  template: modern', ['cv', 'template']), { text: 'a: 1' });
  assert.deepEqual(rm('a: 1\n\ncv:\n  template: modern', ['cv', 'template']), { text: 'a: 1' });
  assert.deepEqual(rm('a: 1\ncv:\n  template: modern\n  other: 2', ['cv', 'template']), { text: 'a: 1\ncv:\n  other: 2' });
  assert.deepEqual(setTo('a: 1\ncv:\n  template: old', ['cv', 'template'], 'modern'), { text: 'a: 1\ncv:\n  template: "modern"' });
});

test('comments on their own lines stay when the key goes', () => {
  assert.deepEqual(rm('a: 1\ncv:\n  # note\n  template: modern # same line\n  # after\n', ['cv', 'template']), { text: 'a: 1\ncv:\n  # note\n  # after\n' });
  assert.deepEqual(rm('a: 1\ncv:\n  # note\n  template: modern\n  other: 2\n', ['cv', 'template']), { text: 'a: 1\ncv:\n  # note\n  other: 2\n' });
  assert.deepEqual(rm('a: 1\ncv:\n  template: modern\n# about b\nb: 2\n', ['cv', 'template']), { text: 'a: 1\n# about b\nb: 2\n' });
});

test('a list on one line is removed or replaced', () => {
  assert.deepEqual(rm('a: 1\ncv:\n  template: [x, y] # c\n  other: 2\n', ['cv', 'template']), { text: 'a: 1\ncv:\n  other: 2\n' });
  assert.deepEqual(setTo('a: 1\ncv:\n  template: [x, y] # c\n', ['cv', 'template'], 'modern'), { text: 'a: 1\ncv:\n  template: "modern" # c\n' });
});

test('a list over several lines is removed or replaced, own-line comments between its items stay', () => {
  const src = 'a: 1\ncv:\n  template:\n    - x\n    # between\n    - y # gone\n  other: 2\nb: 3\n';
  assert.deepEqual(rm(src, ['cv', 'template']), { text: 'a: 1\ncv:\n    # between\n  other: 2\nb: 3\n' });
  assert.deepEqual(setTo(src, ['cv', 'template'], 'modern'), { text: 'a: 1\ncv:\n  template: "modern"\n    # between\n    # gone\n  other: 2\nb: 3\n' });
  assert.deepEqual(rm('a: 1\r\ncv:\r\n  template:\r\n    - x\r\n', ['cv', 'template']), { text: 'a: 1\r\n' });
  assert.deepEqual(rm('a: 1\ncv:\n  template:\n    - x', ['cv', 'template']), { text: 'a: 1' });
});

test('a value that is a group over several lines is refused, naming the line', () => {
  const src = 'a: 1\ncv:\n  template:\n    k: v\n';
  for (const r of [rm(src, ['cv', 'template']), setTo(src, ['cv', 'template'], 'modern')]) {
    assert.equal(r.line, 3);
    assert.match(r.error, /line 3|Change it by hand/);
    assert.equal('text' in r, false);
  }
});

test('a group written in braces is refused with its line, and nothing changes', () => {
  const r = rm('a: 1\ncv: {template: x}\n', ['cv', 'template']);
  assert.equal(r.line, 2);
  assert.match(r.error, /by hand/);
});
