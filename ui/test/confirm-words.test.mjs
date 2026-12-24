// What a new person sees here. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBeforeAfter } from '../src/pages/confirm-diff.mjs';

test('before and after shows fields, never raw data', () => {
  const c = parseBeforeAfter(JSON.stringify({ before: { candidate: { phone: '' }, languages: null }, after: { candidate: { phone: '+49' }, languages: ['English'] } }));
  assert.deepEqual(c.rows, [{ label: 'Phone', before: '(empty)', after: '+49' }, { label: 'Languages', before: '(empty)', after: 'English' }]);
});
