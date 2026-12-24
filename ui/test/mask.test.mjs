// Unit tests for the mask matcher. All data here is made up (example.com, fake numbers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTrigger, isNameHeader, isMoneyHeader, isDateLike, sentences, valueRanges, markText, wrap } from '../src/mask.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const M = (inner) => `<span class="sens"><span>${inner}</span></span>`;

const MONEY = [
  '€85,000', '85.000 €', 'EUR 85k', '85k', '95-100k', '85k to 95k', '85.5k', '$120,000', '$120K',
  '5,000 euro', '100 Euro', 'CHF 9000', 'Range €85,000 to €95,000', 'Amount 1.200,50 EUR', '1.5m EUR',
];
for (const s of MONEY) test(`money triggers: ${s}`, () => assert.ok(hasTrigger(s), s));

const PAY = [
  'Salary', 'Joining bonus due Friday', 'sign-on payment', 'Signing bonus', 'Compensation review',
  'comp discussion', 'We talked about pay', 'a raise next year', 'Equity grant', 'stock options', 'share options',
  'RSU vesting', 'RSUs', 'commission plan', 'Offer package', 'offer amount', 'Gehalt besprechen', 'Vergütung',
  'Bonuses', 'Salaries',
];
for (const s of PAY) test(`pay word triggers: ${s}`, () => assert.ok(hasTrigger(s), s));

test('percent triggers only near a pay word', () => {
  assert.ok(hasTrigger('10% bonus'));
  assert.ok(hasTrigger('raise of 5 %'));
  assert.ok(hasTrigger('an increase of 3%'));
  assert.ok(hasTrigger('equity of 0.5%'));
  assert.ok(!hasTrigger('Score 80% match'));
  assert.ok(!hasTrigger('Coverage 80% of the plan, done'));
});

const SAFE = [
  'Payroll Engineer', 'PayPal', 'Senior Software Engineer', 'Stockholm', 'Compare options',
  'two options: remote or hybrid', 'signing the contract', 'raised a question', 'Score 4.2/5',
  '2026-12-12', '12 Dec 2026', '14:05', '#042', 'Report 042', '042-acme-2026-12-12.md', '17',
  'Applied', 'Interview', 'k8s cluster', 'Interview on 12.12.2026 at 14:05', 'npm packages', 'Equity Partners',
];
for (const s of SAFE.filter((x) => x !== 'npm packages' && x !== 'Equity Partners')) {
  test(`no trigger: ${s}`, () => assert.equal(hasTrigger(s), false, s));
}
test('payWords false skips pay words but keeps money', () => {
  assert.equal(hasTrigger('Compensation Analyst', { payWords: false }), false);
  assert.equal(hasTrigger('Equity Partners', { payWords: false }), false);
  assert.ok(hasTrigger('Analyst 85k', { payWords: false }));
});
test('package triggers on its own (decision), whole words only', () => {
  assert.ok(hasTrigger('npm package'));
  assert.equal(hasTrigger('packaged goods'), false);
});

test('header helpers', () => {
  for (const h of ['Company', 'Role', 'Title', 'Position', 'Job', '**Company**', 'job title']) assert.ok(isNameHeader(h), h);
  for (const h of ['Notes', 'Status', 'Company notes', 'Salary']) assert.equal(isNameHeader(h), false, h);
  for (const h of ['Amount', 'Salary', 'Total EUR', 'Base salary', '$', 'Bonus']) assert.ok(isMoneyHeader(h), h);
  for (const h of ['Date', 'Status', 'Company', 'Score']) assert.equal(isMoneyHeader(h), false, h);
});

test('isDateLike', () => {
  for (const d of ['2026-12-12', '12.12.2026', '12/12/2026', '14:05', ' 2026-12-12 ']) assert.ok(isDateLike(d), d);
  for (const d of ['+49 30 1234567', '4.2/5', 'Dec 12']) assert.equal(isDateLike(d), false, d);
});

test('sentences split on . ! ? ; and line breaks, not inside numbers', () => {
  const t = 'First one. Second one! Third? Fourth; fifth\nsixth 4.2/5 stays. Last';
  assert.deepEqual(sentences(t).map(([a, b]) => t.slice(a, b)),
    ['First one.', 'Second one!', 'Third?', 'Fourth;', 'fifth', 'sixth 4.2/5 stays.', 'Last']);
  assert.deepEqual(sentences(''), []);
  assert.deepEqual(sentences('   '), []);
});

const found = (t) => valueRanges(t).map(([a, b]) => t.slice(a, b));
test('valueRanges finds emails, phones and IBANs', () => {
  assert.deepEqual(found('Write to jane.doe+x@example.com today'), ['jane.doe+x@example.com']);
  assert.deepEqual(found('Call +49 30 1234567 now'), ['+49 30 1234567']);
  assert.deepEqual(found('Call 030 1234567 now'), ['030 1234567']);
  assert.deepEqual(found('Call 0049 (30) 123-4567 now'), ['0049 (30) 123-4567']);
  assert.deepEqual(found('Pay to DE89 3704 0044 0532 0130 00 please'), ['DE89 3704 0044 0532 0130 00']);
  assert.deepEqual(found('IBAN DE89370400440532013000.'), ['DE89370400440532013000']);
});
test('valueRanges ignores dates, times, scores and short numbers', () => {
  for (const t of ['2026-12-12', '12.12.2026', '02.12.2026', '05-12-2026', '14:05', 'Score 4.2/5', '#042', '042-acme-2026-12-12.md',
    'Applied 17 times', 'ID 0123', 'a@b', 'user@localhost']) assert.deepEqual(found(t), [], t);
});

test('markText: a pay sentence is hidden in full as one mark', () => {
  assert.equal(markText('Joining bonus €5,000 due Friday', esc), M('Joining bonus €5,000 due Friday'));
});
test('markText: only the pay sentence is hidden, the rest stays', () => {
  assert.equal(markText('Met Dana. Salary is 95-100k. Follow up Monday.', esc),
    `Met Dana. ${M('Salary is 95-100k.')} Follow up Monday.`);
});
test('markText: email without a pay word gets a value mark only', () => {
  assert.equal(markText('Mail dana@example.com about the call', esc),
    `Mail ${M('dana@example.com')} about the call`);
});
test('markText: an email inside a pay sentence is not nested', () => {
  const out = markText('Bonus details from dana@example.com', esc);
  assert.equal(out, M('Bonus details from dana@example.com'));
  assert.equal(out.match(/class="sens"/g).length, 1);
});
test('markText: whole unit', () => {
  assert.equal(markText('Fine. Then 85k.', esc, { unit: 'whole' }), M('Fine. Then 85k.'));
  assert.equal(markText('Fine. Then ok.', esc, { unit: 'whole' }), 'Fine. Then ok.');
});
test('markText: payWords false ignores pay words', () => {
  assert.equal(markText('Compensation Analyst', esc, { unit: 'whole', payWords: false }), 'Compensation Analyst');
  assert.equal(markText('Compensation Analyst 85k', esc, { unit: 'whole', payWords: false }), M('Compensation Analyst 85k'));
});
test('markText escapes HTML and leaves safe text alone', () => {
  assert.equal(markText('a < b & c', esc), 'a &lt; b &amp; c');
  assert.equal(markText('<b>Salary</b> 85k', esc), M('&lt;b&gt;Salary&lt;/b&gt; 85k'));
  assert.equal(markText('Applied on 2026-12-12 at 14:05, score 4.2/5', esc), 'Applied on 2026-12-12 at 14:05, score 4.2/5');
  assert.equal(markText('', esc), '');
  assert.equal(markText(null, esc), '');
});
test('markText: a date in a pay sentence hides with it, a date alone does not', () => {
  assert.equal(markText('Offer amount due 12 Dec 2026', esc), M('Offer amount due 12 Dec 2026'));
  assert.equal(markText('Due 12 Dec 2026', esc), 'Due 12 Dec 2026');
});
test('markText keeps surrounding whitespace outside marks', () => {
  assert.equal(markText('  Salary 85k  ', esc), `  ${M('Salary 85k')}  `);
});

test('wrap', () => {
  assert.equal(wrap('x'), '<span class="sens"><span>x</span></span>');
  assert.equal(wrap('x', { block: true }), '<div class="sens sens-b"><div>x</div></div>');
});
