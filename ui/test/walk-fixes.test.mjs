// Small faults found by walking the app as a person with long, real-like data. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { payNumber, payRange, payCurrency } from '../src/data/pay-range.mjs';
import { nameSlug } from '../../job-search/lib/ui-write/name-slug.mjs';
import { actions } from '../src/actions/setup.mjs';

test('pay is read the way people write it', () => {
  for (const [text, want] of [['95000', 95000], ['95.000', 95000], ['95,000 EUR', 95000], ['€95k', 95000], ['$ 150K', 150000], ['95.5k', 95500], ['95 000', null], ['a lot', null], ['0', null], ['95.5', null], ['-5', null], ['90 tsd', null], ['1 mio', null], ['95.000k', null], ['95k CHF', 95000]]) {
    assert.equal(payNumber(text), want, text);
  }
  assert.deepEqual(payRange('€95k-€115k'), [95000, 115000]);
  assert.deepEqual(payRange('$150K-200K'), [150000, 200000]);
  assert.deepEqual(payRange('150-200K'), [150000, 200000]);
  assert.deepEqual(payRange('70000-95000'), [70000, 95000]);
  assert.equal(payRange('from 95k'), null);
  assert.deepEqual(payRange('90000-110000 per year'), [90000, 110000]);
  assert.deepEqual(payRange('90,000-110,000 EUR gross'), [90000, 110000]);
  assert.equal(payRange(''), null);
  assert.deepEqual(['€95k-€115k', '90-110K USD', '1-2'].map(payCurrency), ['EUR', 'USD', '']);
});

test('the profile form takes pay like "€95k", and still refuses what is not pay', () => {
  const check = (min, max) => actions['profile-set'].validate(new URLSearchParams({ name: 'Pat Example', compMin: min, compMax: max }), { state: { writeInput: () => {} } });
  const ok = check('€95k', '115.000');
  assert.deepEqual([ok.args.compMin, ok.args.compMax], [95000, 115000]);
  assert.match(check('much', '115000').error, /whole number/);
});

test('a notice with a bold start reads as one text, not as two columns', () => {
  const css = readFileSync(new URL('../static/prep.css', import.meta.url), 'utf8');
  assert.match(css, /\.offer-legal \{ display: block;/);
});

test('the CV and the letter carry a name an employer can read', () => {
  assert.equal(nameSlug('Zoë Müller'), 'zoe-mueller');
  assert.equal(nameSlug('Łukasz Groß'), 'lukasz-gross');
});
