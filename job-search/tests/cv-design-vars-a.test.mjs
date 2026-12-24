// Designs part one: Standard, Modern, Executive, Leadership read the look
// variables, and with the default values put back the file is the old file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates');

// sha256 of each file as it was before the variables (git show HEAD:...).
const OLD = {
  'cv-template.html': '0b4538dec2fde543b79e6b120832c344a019f3cf4d4cd60ea65d3bdcec715030',
  'cv-template.modern.html': 'cd397454a7813cba37ca1a1fd1ca595d8f08ef8b069a114c9b3e9c56f32fcc6e',
  'cv-template.executive.html': 'f8f2bd434b312a8a02a546cf911e4e25e688ed360168ad736ef7679d944b2377',
  'cv-template.leadership.html': '0a71c3e5b33b84d842e0c09751e65f88594e4da7c23311c52712b44e69e934bd',
};

// The linked project name fix, listed apart: a link in a project title keeps the title colour.
const LINK_FIX = /\n  \/\* A linked project name takes the colour of its title, never the browser blue\. \*\/\n  \.project-title a \{\n    color: inherit;\n    text-decoration: none;\n  \}\n/;

// Standard's navy default colours (Dec 2026) and the teal lines they replaced.
const NAVY_DEFAULTS = `    /* Navy is the default look (Dec 2026). The old teal and purple look is
       teal hsl(187 74% 32%) + purple hsl(270, 70%, 45%); a profile can bring
       it back with a style: block. */
    --accent-color: #1f3a5f;
    --secondary-color: #2e5c8a;
    --tag-color: #1f3a5f;
    --tag-bg: #eef3f8;
    --tag-border: #d5dfea;
`;
const OLD_TEAL_DEFAULTS = `    --accent-color: hsl(187 74% 32%);
    --secondary-color: hsl(270, 70%, 45%);
    --tag-color: hsl(187, 74%, 28%);
    --tag-bg: hsl(187, 40%, 95%);
    --tag-border: hsl(187, 40%, 88%);
`;

function putDefaultsBack(html) {
  return html
    .replace(/calc\(([-\d.]+(?:px)?) \* var\(--(?:gap|line)-scale, 1\)\)/g, '$1')
    .replace(/var\(--(?:tag-bg|tag-border|secondary-color), (#[0-9a-f]{6})\)/g, '$1')
    .replace(/var\(--tag-color, var\(--accent-color\)\)/g, 'var(--accent-color)')
    // The photo shape fix, listed apart: the builder writes cv-photo--circle.
    .replace(/\.cv-photo--(rounded|circle|square)/g, (m, s) => `.cv-photo.${s}`);
}

for (const [file, hash] of Object.entries(OLD)) {
  const html = readFileSync(join(dir, file), 'utf8');
  const isStandard = file === 'cv-template.html';

  test(`${file}: default values put back give the old file`, () => {
    let back = putDefaultsBack(html);
    // Standard already had its own link rule; take the fix out of the three others only.
    if (!isStandard) back = back.replace(LINK_FIX, '');
    // Standard already had the right photo class; undo only for the three others.
    if (isStandard) back = back.replace(/\.cv-photo\.(rounded|circle|square)/g, '.cv-photo--$1');
    // Navy became Standard's default look in Dec 2026, listed apart: put the old teal lines back.
    if (isStandard) back = back.replace(NAVY_DEFAULTS, OLD_TEAL_DEFAULTS);
    assert.equal(createHash('sha256').update(back).digest('hex'), hash);
  });

  test(`${file}: uses accent, gap scale and line scale`, () => {
    assert.match(html, /var\(--accent-color/);
    assert.match(html, /var\(--gap-scale, 1\)/);
    assert.match(html, /var\(--line-scale, 1\)/);
  });

  test(`${file}: photo shape classes match the builder`, () => {
    assert.doesNotMatch(html, /\.cv-photo\.(rounded|circle|square)/);
    assert.match(html, /\.cv-photo--circle/);
  });

  test(`${file}: page margin untouched`, () => {
    assert.match(html, /--page-margin: 0\.6in;/);
    assert.match(html, /@page \{ margin: var\(--page-margin\); \}/);
  });
}

test('every design here gives a linked project name its title colour', () => {
  for (const file of Object.keys(OLD)) {
    assert.match(readFileSync(join(dir, file), 'utf8'), /\.project-title a \{\s*color: inherit;\s*text-decoration: none;/, file);
  }
});
