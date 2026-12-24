import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sections, section, sectionGroup, tables, bullets, clean, renderMarkdown } from '../src/md.mjs';

const doc = `Intro line

# Title

## Open

| Item | Due | Note |
|---|---|---|
| Pay bill | 2026-12-10 | a \\| b |
| Short row |

## Done

- one
* two **bold**
`;

test('sections split by heading', () => {
  const s = sections(doc);
  assert.deepEqual(s.map((x) => [x.level, x.title]), [[0, ''], [1, 'Title'], [2, 'Open'], [2, 'Done']]);
  assert.match(section(doc, 'done').body, /one/);
  assert.equal(section(doc, 'missing'), null);
});

test('headings inside code fences are not sections', () => {
  assert.equal(sections('```\n# no\n```\n# yes').filter((x) => x.level).length, 1);
});

test('tables are keyed by header name, with escaped pipes and missing cells', () => {
  const [t] = tables(doc);
  assert.equal(t.heading, 'Open');
  assert.deepEqual(t.headers, ['Item', 'Due', 'Note']);
  assert.deepEqual(t.rows[0], { Item: 'Pay bill', Due: '2026-12-10', Note: 'a | b' });
  assert.deepEqual(t.rows[1], { Item: 'Short row', Due: '', Note: '' });
});

test('table columns can be in any order and extra cells are dropped', () => {
  const [t] = tables('| B | A |\n|---|---|\n| 1 | 2 | 3 |');
  assert.deepEqual(t.rows, [{ B: '1', A: '2' }]);
});

test('no table gives an empty list', () => {
  assert.deepEqual(tables('just text | with a pipe'), []);
});

test('bullets', () => {
  assert.deepEqual(bullets(section(doc, 'Done').body), ['one', 'two **bold**']);
  assert.deepEqual(bullets('(none)'), []);
});

test('clean removes marks and link targets', () => {
  assert.equal(clean('**Bold** `code` [text](http://example.com) ![alt](x.png)'), 'Bold code text alt');
});

test('renderMarkdown returns the safe shape and renders the subset', () => {
  const r = renderMarkdown('# Hi\n\nSome **bold** and `code`.\n\n- a\n- b\n\n| X | Y |\n|---|---|\n| 1 |');
  assert.equal(typeof r.__html, 'string');
  assert.match(r.__html, /<h1>Hi<\/h1>/);
  assert.match(r.__html, /<strong>bold<\/strong>/);
  assert.match(r.__html, /<code>code<\/code>/);
  assert.match(r.__html, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(r.__html, /<td>1<\/td><td><\/td>/);
});

test('renderMarkdown escapes raw HTML', () => {
  const h = renderMarkdown('<script>alert(1)</script> & `<b>`\n\n| <img onerror=x> |\n|---|\n| "q" |').__html;
  assert.ok(!h.includes('<script'));
  assert.ok(!h.includes('<img'));
  assert.ok(!h.includes('<b>'));
  assert.match(h, /&lt;script&gt;/);
  assert.match(h, /&quot;q&quot;/);
});

test('renderMarkdown drops link targets and images', () => {
  const h = renderMarkdown('[click](http://evil.example.com) and [js](javascript:alert(1)) ![pic](http://example.com/a.png)').__html;
  assert.ok(!h.includes('href'));
  assert.ok(!h.includes('<a'));
  assert.ok(!h.includes('<img'));
  assert.ok(!h.includes('evil.example.com'));
  assert.ok(!h.includes('javascript'));
  assert.match(h, /click and js pic/);
});

test('a leading byte-order mark is stripped so the first heading is found', () => {
  assert.equal(sections('\uFEFF# Title\ntext').filter((x) => x.level)[0].title, 'Title');
  assert.equal(tables('\uFEFF| A |\n|---|\n| 1 |')[0].headers[0], 'A');
});

test('a pipe inside backticks does not split a cell', () => {
  const [t] = tables('| A | B |\n|---|---|\n| `x | y` | 2 |');
  assert.deepEqual(t.rows, [{ A: '`x | y`', B: '2' }]);
  assert.match(renderMarkdown('| A | B |\n|---|---|\n| `x | y` | 2 |').__html, /<td><code>x \| y<\/code><\/td><td>2<\/td>/);
});

test('a lone backtick does not swallow the rest of the row', () => {
  const [t] = tables('| A | B |\n|---|---|\n| it`s | 2 |');
  assert.deepEqual(t.rows, [{ A: 'it`s', B: '2' }]);
});

test('headings keep a trailing # that is part of a word', () => {
  assert.deepEqual(sections('# C#\n## Learn C# ##\n### F# #')
    .filter((x) => x.level).map((x) => x.title), ['C#', 'Learn C#', 'F#']);
});

test('renderMarkdown renders fenced code as escaped pre and code', () => {
  const h = renderMarkdown('before\n\n```\n<script>alert(1)</script>\na | b\n# not heading\n```\n\nafter').__html;
  assert.match(h, /<pre><code>&lt;script&gt;alert\(1\)&lt;\/script&gt;\na \| b\n# not heading<\/code><\/pre>/);
  assert.ok(!h.includes('<script'));
  assert.ok(!h.includes('<table'));
  assert.match(h, /<p>after<\/p>/);
});

test('an unclosed fence runs to the end', () => {
  assert.match(renderMarkdown('```\n<b>x').__html, /<pre><code>&lt;b&gt;x<\/code><\/pre>/);
});

test('renderMarkdown renders ordered lists apart from bullet lists', () => {
  const h = renderMarkdown('1. one\n2. two **b**\n\n- x').__html;
  assert.match(h, /<ol><li>one<\/li><li>two <strong>b<\/strong><\/li><\/ol>/);
  assert.match(h, /<ul><li>x<\/li><\/ul>/);
});

test('renderMarkdown wraps tables in table-wrap', () => {
  const h = renderMarkdown('| X |\n|---|\n| 1 |').__html;
  assert.match(h, /^<div class="table-wrap"><table>.*<\/table><\/div>$/s);
});

test('renderMarkdown strips a leading byte-order mark', () => {
  assert.match(renderMarkdown('\uFEFF# Hi').__html, /<h1>Hi<\/h1>/);
});

test('clean strips marks and trims', () => {
  assert.equal(clean('  **Bold** [t](http://example.com)  '), 'Bold t');
  assert.equal(clean(undefined), '');
});

// Hostile input must stay fast (item: slow patterns).
const timed = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
const hostile = (n) => [
  '[a]('.repeat(20000 * n),
  '![a]('.repeat(20000 * n),
  '['.repeat(40000 * n),
  '[a' + ']'.repeat(1) + '(' + 'x'.repeat(40000 * n),
  '# a' + ' '.repeat(40000 * n) + 'x',
  '#' + ' '.repeat(40000 * n),
  '# a ' + '#'.repeat(40000 * n) + ' x',
];

for (const n of [1, 5]) {
  test(`hostile input x${n} renders and cleans in under 1500 ms`, () => {
    for (const bad of hostile(n)) {
      const ms = timed(() => { renderMarkdown(bad); clean(bad); sections(bad); tables(bad); });
      assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms for ${JSON.stringify(bad.slice(0, 12))}`);
    }
  });
}

test('links, images and headings still render as before', () => {
  const html = renderMarkdown('## Plan <b>\n\nSee [the **doc** <i>](http://x.test/a(b)) and ![pic](p.png) end').__html;
  assert.match(html, /<h2>Plan &lt;b&gt;<\/h2>/);
  assert.match(html, /<p>See the <strong>doc<\/strong> &lt;i&gt; and pic end<\/p>/);
  assert.ok(!html.includes('href') && !html.includes('<img') && !html.includes('http://x.test'));
  assert.match(renderMarkdown('# Title ##').__html, /<h1>Title<\/h1>/);
  assert.match(renderMarkdown('# C#').__html, /<h1>C#<\/h1>/);
  assert.match(renderMarkdown('# ###').__html, /<h1>###<\/h1>/);
  assert.equal(clean('[a](x) [b] (y) [c](unclosed'), 'a [b] (y) [c](unclosed');
});

test('renderMarkdown headingOffset makes headings smaller, capped at h6', () => {
  const t = '# A\n\n## B\n\n##### C\n\n###### D';
  assert.equal(renderMarkdown(t).__html, renderMarkdown(t, { headingOffset: 0 }).__html);
  const h = renderMarkdown(t, { headingOffset: 2 }).__html;
  assert.match(h, /<h3>A<\/h3>/);
  assert.match(h, /<h4>B<\/h4>/);
  assert.match(h, /<h6>C<\/h6>/);
  assert.match(h, /<h6>D<\/h6>/);
});

test('sectionGroup returns a level 2 section with its deeper subsections', () => {
  const g = sectionGroup('## Open\nline\n### Sub\ntext\n## Other\nx', 'open');
  assert.equal(g.body, 'line');
  assert.deepEqual(g.children.map((c) => c.title), ['Sub']);
  assert.equal(sectionGroup('## Open\n', 'nope'), null);
});
