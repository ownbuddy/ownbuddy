// Tests for mask marking inside html``. All data here is made up (example.com, fake numbers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { html, raw, sens, table, section, subsection, details } from '../src/html.mjs';

const M = (inner) => `<span class="sens"><span>${inner}</span></span>`;
const h = (strings, ...v) => html(strings, ...v).__html;

test('a pay sentence becomes one mark with nothing of it outside', () => {
  assert.equal(h`<p>${'Joining bonus €5,000 due Friday'}</p>`, `<p>${M('Joining bonus €5,000 due Friday')}</p>`);
});

test('only the pay sentence is marked; other sentences stay visible', () => {
  const out = h`<p>${'Interview went well. Salary is 85k. Follow up Monday.'}</p>`;
  assert.equal(out, `<p>Interview went well. ${M('Salary is 85k.')} Follow up Monday.</p>`);
});

test('every money form is marked', () => {
  for (const s of ['€85,000', '85.000 €', 'EUR 85k', '85k', '95-100k', '$120,000', '5,000 euro', '10% bonus']) {
    assert.equal(h`<td>${s}</td>`, `<td>${M(s)}</td>`, s);
  }
});

test('an email, phone and IBAN in a sentence without pay words get a value mark only', () => {
  assert.equal(h`<p>${'Write to jane@example.com today'}</p>`, `<p>Write to ${M('jane@example.com')} today</p>`);
  assert.equal(h`<p>${'Call +49 170 1234567 now'}</p>`, `<p>Call ${M('+49 170 1234567')} now</p>`);
  assert.equal(h`<p>${'Account DE89 3704 0044 0532 0130 00 ok'}</p>`, `<p>Account ${M('DE89 3704 0044 0532 0130 00')} ok</p>`);
});

test('dates, times, scores, report numbers and titles are not marked', () => {
  for (const s of ['2026-12-12', '12 Dec 2026', '14:05', 'Score 4.2/5', '#042', 'Senior Software Engineer', 'PayPal', 'Payroll Engineer', '17']) {
    assert.equal(h`<td>${s}</td>`, `<td>${s}</td>`, s);
  }
});

test('nothing is marked inside attributes', () => {
  const v = 'Salary €85,000 jane@example.com';
  for (const out of [
    h`<input value="${v}">`, h`<a title="${v}">x</a>`, h`<button aria-label="${v}">x</button>`,
    h`<button data-copy="${v}">x</button>`, h`<a href="/x?q=${v}">x</a>`,
  ]) assert.ok(!out.includes('class="sens"'), out);
});

test('nothing is marked in textarea, option, title, script, style or SVG text', () => {
  const v = 'Salary €85,000';
  for (const [open, close] of [['<textarea name="n">', '</textarea>'], ['<option value="a">', '</option>'], ['<title>', '</title>'],
    ['<svg><text x="1">', '</text></svg>'], ['<svg><text><tspan>', '</tspan></text></svg>'], ['<script>', '</script>'], ['<style>', '</style>']]) {
    const out = html([open, close], v).__html;
    assert.equal(out, `${open}${v}${close}`, open);
  }
});

test('text after a closed no-mark element is marked again', () => {
  assert.equal(h`<textarea>x</textarea><p>${'Bonus 5k'}</p>`, `<textarea>x</textarea><p>${M('Bonus 5k')}</p>`);
});

test('inside an array the earlier items count as written HTML', () => {
  assert.equal(h`<ul>${['Bonus 5k', 'Plain'].map((x) => html`<li>${x}</li>`)}</ul>`, `<ul><li>${M('Bonus 5k')}</li><li>Plain</li></ul>`);
  assert.equal(h`<p>${['a', 'Bonus 5k']}</p>`, `<p>a${M('Bonus 5k')}</p>`);
});

test('plain text without a trigger is escaped as before; values with markup stay escaped', () => {
  assert.equal(h`<p>${'a < b & c'}</p>`, '<p>a &lt; b &amp; c</p>');
  assert.equal(h`<p>${'<b>Salary</b> 5k'}</p>`, `<p>${M('&lt;b&gt;Salary&lt;/b&gt; 5k')}</p>`);
});

test('safe html, numbers and empty values are untouched', () => {
  assert.equal(h`<p>${raw('<b>Salary 5k</b>')}</p>`, '<p><b>Salary 5k</b></p>');
  assert.equal(h`<p>${42}${null}${false}</p>`, '<p>42</p>');
});

test('sens() always marks the whole value; block makes a block mark', () => {
  assert.equal(h`<p>${sens('7.80')}</p>`, `<p>${M('7.80')}</p>`);
  assert.equal(h`${sens('<x>', { block: true })}`, '<div class="sens sens-b"><div>&lt;x&gt;</div></div>');
  assert.equal(sens(raw('<b>1</b>')).__html, M('<b>1</b>'));
});

test('text content with marks removed equals the unmarked text', () => {
  const v = 'A. Salary 5k. B jane@example.com';
  const out = h`<p>${v}</p>`.replace(/<[^>]+>/g, '');
  assert.equal(out, v);
});

// ---- Task 5: table(), section(), subsection(), details() ----
const T = (hd, rows) => table(hd, rows).__html;
const cells = (out) => [...out.matchAll(/<td [^>]*>(.*?)<\/td>/gs)].map((m) => m[1]);
// True when no mark opens while another mark is still open (marks are two nested tags, so depth 2 is one mark).
const noNesting = (out) => {
  let open = 0;
  for (const t of out.matchAll(/<(span|div) class="sens(?: sens-b)?"><\1>|<\/?(?:span|div)\b[^>]*>/g)) {
    if (/class="sens/.test(t[0])) { assert.equal(open, 0, 'nested mark'); open = 2; }
    else if (open > 0) open += t[0].startsWith('</') ? -1 : 1;
  }
  return true;
};

test('table: a money column hides every cell with a digit', () => {
  const out = T(['Item', 'Amount'], [['Lunch', '7.80'], ['Note', 'none']]);
  assert.deepEqual(cells(out), ['Lunch', M('7.80'), 'Note', 'none']);
});

test('table: a pay row hides every cell of the row', () => {
  const c = cells(T(['Part', 'A', 'B'], [['Base salary', 'x', 'y'], ['Start', '1 Jan', 'z']]));
  assert.deepEqual(c.slice(0, 3), [M('Base salary'), M('x'), M('y')]);
  assert.deepEqual(c.slice(3), ['Start', '1 Jan', 'z']);
});

test('table: a plain cell is one unit, never marked twice', () => {
  const out = T(['Note'], [['Bonus 5,000 EUR. Call jane@example.com.']]);
  assert.deepEqual(cells(out), [M('Bonus 5,000 EUR. Call jane@example.com.')]);
  assert.ok(noNesting(out));
});

test('table: name columns ignore pay words but still hide amounts and values', () => {
  const c = cells(T(['Company', 'Role', 'Status'], [['Equity Partners', 'Compensation Analyst', 'Applied'],
    ['Acme', 'Lead at jane@example.com', 'Offer 90k']]));
  assert.deepEqual(c.slice(0, 3), ['Equity Partners', 'Compensation Analyst', 'Applied']);
  assert.equal(c[4], `Lead at ${M('jane@example.com')}`);
  assert.equal(c[5], M('Offer 90k'));
});

test('table: a safe HTML cell in a money column is wrapped once, inner marks removed', () => {
  const out = T(['Total EUR'], [[html`<b>${'Pay 7.80'}</b>`], [raw('<i>none</i>')]]);
  assert.deepEqual(cells(out), [M('<b>Pay 7.80</b>'), '<i>none</i>']);
  assert.ok(noNesting(out));
});

test('table: dates and statuses stay visible; data-label is not marked', () => {
  const out = T(['Due', 'What', 'Status'], [['2026-12-12', 'Pay rent 500 EUR', 'open']]);
  assert.deepEqual(cells(out), ['2026-12-12', M('Pay rent 500 EUR'), 'open']);
  assert.ok(out.includes('data-label="What"'));
});

test('section with a pay word title is one block mark with its content', () => {
  const out = section('Salary', () => html`<p>${'Base 85k'}</p>`, 'pay').__html;
  assert.equal(out, '<section class="section sens sens-b" id="pay"><h2>Salary</h2><p>Base 85k</p></section>');
});

test('section, subsection and details with ordinary titles are not block marked', () => {
  assert.ok(!section('Interviews', () => html`<p>ok</p>`).__html.includes('sens-b'));
  assert.ok(!subsection('Notes', () => html`<p>ok</p>`).__html.includes('sens-b'));
  assert.ok(!details('More', html`<p>ok</p>`).__html.includes('sens-b'));
});

test('subsection and details with a pay title are one block mark', () => {
  const s = subsection('Compensation', () => html`<p>${'Bonus 10%'}</p>`).__html;
  assert.equal(s, '<section class="subsection sens sens-b"><h3>Compensation</h3><p>Bonus 10%</p></section>');
  const d = details('Offer: 95-100k', html`<p>${'Stock options'}</p>`, { open: true }).__html;
  assert.equal(d, '<details class="fold sens sens-b" open><summary>Offer: 95-100k</summary><p>Stock options</p></details>');
});

// ---- Fix round: block marks on the element, no nesting, one cell rule, context, speed ----
const marksIn = (out) => (out.match(/<(?:span|div) class="sens/g) ?? []).length;

test('block marks sit on the element itself (no outer wrapper)', () => {
  const fold = details('More', html`${section('Salary', () => html`<p>x</p>`)}`).__html;
  assert.ok(fold.includes('<details class="fold"><summary>More</summary><section class="section sens sens-b">'));
});

test('a pay block holding marks and a nested block mark keeps no inner marks', () => {
  const pre = html`<div><p>${'Bonus 5k'}</p>${subsection('Pay', () => html`<p>${'x 5k'}</p>`)}</div>`;
  const out = details('Salary', pre).__html;
  assert.equal(out, '<details class="fold sens sens-b"><summary>Salary</summary><div><p>Bonus 5k</p><section class="subsection"><h3>Pay</h3><p>x 5k</p></section></div></details>');
});

test('section with a pay title renders its children with no marks of their own', () => {
  const out = section('Compensation', () => html`<p>${'Joining bonus 5k'}</p><p>${'jane@example.com'}</p>`).__html;
  assert.equal(marksIn(out), 0);
  assert.ok(out.includes('<p>Joining bonus 5k</p><p>jane@example.com</p>'));
});

test('sens() never nests marks', () => {
  assert.equal(sens(html`<p>${'Joining bonus €5,000'}</p>`).__html, M('<p>Joining bonus €5,000</p>'));
  assert.equal(sens('Joining bonus €5,000').__html, M('Joining bonus €5,000'));
  const pre = html`<b>${'a@example.com'}</b> ${sens('7')}`;
  assert.equal(sens(pre, { block: true }).__html, '<div class="sens sens-b"><div><b>a@example.com</b> 7</div></div>');
});

test('unwrap is one pass with no cap: 30000 inner marks are all removed, fast', () => {
  const items = Array.from({ length: 30000 }, () => '<i>x</i>' + M('1'));
  const t = Date.now();
  const out = sens(raw(items.join(''))).__html;
  assert.equal(marksIn(out), 1);
  assert.ok(Date.now() - t < 1000);
});

test('table: pay row needs a pay word in the label, money alone does not', () => {
  const c = cells(T(['Part', 'Note'], [['Base salary', 'x'], ['5k', 'y']]));
  assert.deepEqual(c, [M('Base salary'), M('x'), M('5k'), 'y']);
});

test('table: date-like cells in a money column stay visible; a safe first cell can mark a pay row', () => {
  const c = cells(T(['Date', 'Amount EUR'], [['x', '2026-12-12'], ['y', '12.50']]));
  assert.deepEqual(c, ['x', '2026-12-12', 'y', M('12.50')]);
  const row = cells(T(['Part', 'B'], [[raw('<b>Bonus</b>'), 'z']]));
  assert.deepEqual(row, [M('<b>Bonus</b>'), M('z')]);
});

test('no mark in svg text, textarea or title after a closed child tag', () => {
  assert.equal(h`<svg><text>${raw('<tspan>a</tspan>')}${'salary €5,000'}</text></svg>`, '<svg><text><tspan>a</tspan>salary €5,000</text></svg>');
  assert.equal(h`<textarea>${raw('<b>a</b>')}${'salary 5k'}</textarea>`, '<textarea><b>a</b>salary 5k</textarea>');
  assert.equal(h`<title>${raw('<tspan>a</tspan>')}${'salary 5k'}</title>`, '<title><tspan>a</tspan>salary 5k</title>');
  assert.equal(h`<svg><text/></svg>${'Bonus 5k'}`, `<svg><text/></svg>${M('Bonus 5k')}`);
  assert.equal(h`<p>${raw('<svg><text>a</text></svg>')}${'Bonus 5k'}</p>`, `<p><svg><text>a</text></svg>${M('Bonus 5k')}</p>`);
});

test('a quoted ">" inside an attribute does not end the tag', () => {
  assert.equal(h`<a title="a>b" data-x='${'Salary 5k'}'>x</a>`, `<a title="a>b" data-x='Salary 5k'>x</a>`);
});

test('render is linear: 2 MB of text plus 40000 array items stay fast', () => {
  const big = 'plain words '.repeat(170000);
  const items = Array.from({ length: 20000 }, (_, i) => html`<li>${i % 2 ? 'Bonus 5k' : 'row'}</li>`);
  const t = Date.now();
  const out = h`<p>${big}</p><ul>${items}</ul><ul>${Array.from({ length: 20000 }, (_, i) => 'item ' + i)}</ul>`;
  const ms = Date.now() - t;
  assert.ok(out.length > 2000000);
  assert.ok(ms < 1500, `took ${ms} ms`);
});
