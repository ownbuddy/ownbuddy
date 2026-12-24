// Designs part two: Compact, Jake, Plain (ats) and Chinese Minimal read the
// look variables, and with the default values put back the file is the old file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates');

// sha256 of each file as it was before the variables (git show HEAD:...).
const OLD = {
  'cv-template.compact.html': '5b8c725fd2848676658048cf92c20af25beb4db236e8bd693c084688b35182e7',
  'cv-template.jake.html': '4ead58535edca40ea5bc1f68cd92318969c743d91ef20cde94515e70c870a4a0',
  'ats/cv-template.ats.html': '857a876256bc172dbee9eb8d92100757e632be09a49664b7974b14849e41e052',
  'cv-template.zh-minimal.html': 'bb6c4740935240d7d8e3bdc049ef1eefbb75c251e2ea3a0bcb0019be6d7cb4df',
};

const CREDIT = /\n     \(https:\/\/github\.com\/jakegut\/resume, itself based on\n     https:\/\/github\.com\/sb2nov\/resume, also MIT\)\./;

// The linked project name fix, listed apart: a link in a project title keeps the title colour.
const LINK_FIX = /\n  \/\* A linked project name takes the colour of its title, never the browser blue\. \*\/\n  \.project-title a \{\n    color: inherit;\n    text-decoration: none;\n  \}\n/;

// The reading order fix of Jake, listed apart. With no look chosen it changes nothing: 1.42 and 2px are the old values.
const ORDER_FIX = /\n    \/\* Never tighter than this: [^\n]*\n    line-height: max\(1\.42, calc\(1\.42 \* var\(--line-scale, 1\)\)\);/;

function putDefaultsBack(html) {
  return html
    .replace(ORDER_FIX, '')
    .replace('max(2px, calc(2px * var(--gap-scale, 1)))', '2px')
    .replace(/calc\(([-\d.]+(?:px)?) \* var\(--(?:gap|line)-scale, 1\)\)/g, '$1')
    // Chinese Minimal had no fallback (its :root holds the value); the others had the colour itself.
    .replace(/var\(--(tag-color|tag-bg|tag-border), (hsl\(187[^)]*\))\)/g, 'var(--\$1)')
    .replace(/var\(--(?:tag-color|tag-bg|tag-border), (#[0-9a-f]{6})\)/g, '\$1')
    .replace('gap: 8px 8px;', 'gap: 8px;')
    .replace(/var\(--accent-color, (#2c3e50|hsl\(187, 74%, 32%\))\)/g, '$1')
    .replace(' Jake\'s Resume, Copyright (c) 2020 Jake Gutierrez, MIT', '')
    .replace(CREDIT, '')
    .replace(LINK_FIX, '');
}

for (const [file, hash] of Object.entries(OLD)) {
  const html = readFileSync(join(dir, file), 'utf8');

  test(`${file}: default values put back give the old file`, () => {
    const back = putDefaultsBack(html);
    assert.equal(createHash('sha256').update(back).digest('hex'), hash);
  });

  test(`${file}: uses accent, gap scale and line scale`, () => {
    assert.match(html, /var\(--accent-color/);
    assert.match(html, /var\(--gap-scale, 1\)/);
    assert.match(html, /var\(--line-scale, 1\)/);
  });

  test(`${file}: page margin untouched`, () => {
    assert.doesNotMatch(html, /@page \{[^}]*scale/);
    assert.doesNotMatch(html, /--page-margin:[^;]*(?:gap|line)-scale/);
  });
}

test('jake: credit line names the original author and licence', () => {
  const html = readFileSync(join(dir, 'cv-template.jake.html'), 'utf8');
  assert.match(html, /Jake's Resume, Copyright \(c\) 2020 Jake Gutierrez, MIT/);
});

test('compact: tag colours read the tag variables', () => {
  const html = readFileSync(join(dir, 'cv-template.compact.html'), 'utf8');
  assert.match(html, /var\(--tag-bg, #f0f3f8\)/);
  assert.match(html, /var\(--tag-border, #d3dae4\)/);
  assert.match(html, /var\(--tag-color, #2a3340\)/);
});

test('every design here gives a linked project name its title colour', () => {
  for (const file of Object.keys(OLD)) {
    assert.match(readFileSync(join(dir, file), 'utf8'), /\.project-title a \{\s*color: inherit;\s*text-decoration: none;/, file);
  }
});
