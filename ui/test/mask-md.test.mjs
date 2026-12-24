import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../src/md.mjs';

const md = (t, o) => renderMarkdown(t, o).__html;
const S = '<span class="sens"><span>';
const E = '</span></span>';
const marks = (html) => [...html.matchAll(/<span class="sens"><span>(.*?)<\/span><\/span>/g)].map((m) => m[1]);
const noMarks = (html) => html.replace(/<(?:span|div) class="sens[^"]*"><(?:span|div)>/g, '').replace(/<\/(?:span|div)><\/(?:span|div)>/g, '');

test('list item with pay is one mark, other items are plain', () => {
  const h = md('- Joining bonus €5,000 due Friday\n- Interview on Monday');
  assert.match(h, new RegExp(`<li>${S}Joining bonus €5,000 due Friday${E}</li>`));
  assert.match(h, /<li>Interview on Monday<\/li>/);
});

test('numbered item with a bare amount is hidden whole', () => {
  assert.match(md('1. Offer was 95-100k\n2. Call back'), new RegExp(`<li>${S}Offer was 95-100k${E}</li><li>Call back</li>`));
});

test('table cell, pay row and money column', () => {
  const h = md('| Item | Amount | Note |\n|---|---|---|\n| Base salary | 85,000 | yearly |\n| Lunch | 7.80 | team |\n| Taxi | | none |');
  assert.deepEqual(marks(h), ['Base salary', '85,000', 'yearly', '7.80']);
  assert.match(h, /<td>Lunch<\/td>/);
  assert.match(h, /<td>team<\/td>/);
});

test('name columns keep pay words but hide money and values', () => {
  const h = md('| Company | Role | Note |\n|---|---|---|\n| Equity Partners | Compensation Analyst | pays €90k |\n| Acme | Payroll Engineer | mail a@example.com |');
  assert.match(h, /<td>Equity Partners<\/td><td>Compensation Analyst<\/td>/);
  assert.deepEqual(marks(h), ['pays €90k', 'a@example.com']);
  assert.match(h, /<td>Acme<\/td><td>Payroll Engineer<\/td>/);
});

test('a name column still hides a money amount', () => {
  assert.deepEqual(marks(md('| Company | Note |\n|---|---|\n| Acme 85k | hi |')), ['Acme 85k']);
});

test('dates in a money column are not hidden', () => {
  const h = md('| Total EUR | When |\n|---|---|\n| 12.50 | 2026-12-12 |');
  assert.deepEqual(marks(h), ['12.50']);
});

test('heading with an amount is hidden, a plain heading is not', () => {
  const h = md('# Offer 85k\n\ntext\n\n# Notes\n\nmore');
  assert.match(h, new RegExp(`<h1>${S}Offer 85k${E}</h1>`));
  assert.match(h, /<h1>Notes<\/h1>/);
  assert.match(h, /<p>text<\/p>/);
});

test('paragraph keeps the non-pay sentence visible', () => {
  const h = md('We met on 2026-12-12. The bonus is 10%. Call me back.');
  assert.equal(h, `<p>We met on 2026-12-12. ${S}The bonus is 10%.${E} Call me back.</p>`);
});

test('line breaks split sentences and print as a space', () => {
  assert.equal(md('Hello there\nsalary 90k\nbye'), `<p>Hello there ${S}salary 90k${E} bye</p>`);
});

test('a bold crossing a sentence hides the whole paragraph', () => {
  const h = md('Start. **Bonus. Maybe** later. End.');
  assert.equal(h, `<p>${S}Start. <strong>Bonus. Maybe</strong> later. End.${E}</p>`);
});

test('bold inside one sentence stays inside the mark', () => {
  assert.equal(md('Plain. **Salary** is open.'), `<p>Plain. ${S}<strong>Salary</strong> is open.${E}</p>`);
});

test('email, phone and IBAN get value marks only', () => {
  const h = md('Write to a@example.com or call +49 151 2345 6789 please.');
  assert.deepEqual(marks(h), ['a@example.com', '+49 151 2345 6789']);
  assert.match(h, /^<p>Write to .* or call .* please\.<\/p>$/);
  assert.deepEqual(marks(md('IBAN DE89 3704 0044 0532 0130 00 now')), ['DE89 3704 0044 0532 0130 00']);
});

test('value marks work inside bold and code', () => {
  assert.deepEqual(marks(md('**a@example.com** and `b@example.com`')), ['a@example.com', 'b@example.com']);
});

test('code block lines are hidden per sentence', () => {
  const h = md('```\nhello\nsalary: 90000\nbye\n```');
  assert.equal(h, `<pre><code>hello\n${S}salary: 90000${E}\nbye</code></pre>`);
});

test('inline code with pay hides the sentence', () => {
  assert.match(md('Set `bonus` first.'), new RegExp(`^<p>${S}Set <code>bonus</code> first\\.${E}</p>$`));
});

test('a pay heading hides its section up to the next heading of the same level', () => {
  const h = md('## Intro\n\nhi\n\n## Compensation\n\nBase 85k\n\n### Detail\n\n- item\n\n## Next\n\nafter');
  assert.match(h, /<h2>Intro<\/h2>\n<p>hi<\/p>\n<div class="sens sens-b"><div><h2>Compensation<\/h2>/);
  assert.match(h, /<h3>Detail<\/h3>\n<ul><li>item<\/li><\/ul><\/div><\/div>\n<h2>Next<\/h2>\n<p>after<\/p>/);
  assert.equal((h.match(/class="sens/g) ?? []).length, 1);
});

test('a pay heading section that runs to the end is closed', () => {
  const h = md('# Salary\n\n85k');
  assert.equal(h, '<div class="sens sens-b"><div><h1>Salary</h1>\n<p>85k</p></div></div>');
});

test('a higher heading ends a deeper pay section', () => {
  const h = md('# A\n\n## Pay\n\nx\n\n# B\n\ny');
  assert.match(h, /<h1>A<\/h1>\n<div class="sens sens-b"><div><h2>Pay<\/h2>\n<p>x<\/p><\/div><\/div>\n<h1>B<\/h1>\n<p>y<\/p>/);
});

test('no mark inside another mark', () => {
  const h = md('## Salary\n\n- bonus 5k\n\n| a | Amount |\n|---|---|\n| x | 5 |\n\nmail a@example.com');
  assert.equal((h.match(/class="sens/g) ?? []).length, 1);
});

test('mask markup removed gives the same text as before', () => {
  const text = '# Title\n\n- Bonus €5,000 due\n\nSalary 90k. Done.\n\n| a | b |\n|---|---|\n| Salary | 1 |';
  assert.equal(noMarks(md(text)), md(text).replace(/<(?:span|div) class="sens[^"]*"><(?:span|div)>/g, '').replace(/<\/(?:span|div)><\/(?:span|div)>/g, ''));
  assert.doesNotMatch(noMarks(md(text)), /sens/);
});

test('scores, dates, report numbers and titles are never marked', () => {
  const h = md('Score 4.2/5 on 12 Dec 2026 at 14:05. Report #042 for Senior Software Engineer at PayPal, Stockholm.');
  assert.doesNotMatch(h, /sens/);
});

test('script text stays escaped inside a mark', () => {
  assert.equal(md('<b>salary 5k</b>'), `<p>${S}&lt;b&gt;salary 5k&lt;/b&gt;${E}</p>`);
});

// ---- Fix round ----
test('mask off: bold or code across a line break renders as before (old output, marks stripped)', () => {
  const old = (t) => `<p>${t}</p>`;
  assert.equal(noMarks(md('Some **bold\ntext** here.')), old('Some <strong>bold text</strong> here.'));
  assert.equal(noMarks(md('Line `co\nde` end\nnext line.')), old('Line <code>co de</code> end next line.'));
  assert.equal(noMarks(md('A **b\nc\nd** e. F **g** h.\nSecond')), old('A <strong>b c d</strong> e. F <strong>g</strong> h. Second'));
  assert.equal(noMarks(md('x **a**\ny **b\nc**')), old('x <strong>a</strong> y <strong>b c</strong>'));
});

test('bold across a line break inside a pay unit is one mark and still bold; masked block too', () => {
  assert.equal(md('Some **bold\nsalary** here.\nOther.'), `<p>${S}Some <strong>bold salary</strong> here. Other.${E}</p>`);
  assert.ok(md('## Pay\n\nSome **bold\ntext** here.').includes('<p>Some <strong>bold text</strong> here.</p>'));
});

test('lines without a crossing span still split into sentences', () => {
  assert.equal(md('Interview ok.\nSalary 85k.'), `<p>Interview ok. ${S}Salary 85k.${E}</p>`);
});

test('markdown tables use the shared rules: money alone is not a pay row, dates stay, name columns ignore pay words', () => {
  const h = md('| Part | Amount EUR | Company |\n|---|---|---|\n| 5k | 2026-12-12 | Equity Partners |\n| Base salary | 10 | Acme |');
  const tds = [...h.matchAll(/<td>(.*?)<\/td>/g)].map((m) => m[1]);
  assert.deepEqual(tds, [`${S}5k${E}`, '2026-12-12', 'Equity Partners', `${S}Base salary${E}`, `${S}10${E}`, `${S}Acme${E}`]);
});
