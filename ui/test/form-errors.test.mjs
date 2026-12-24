// What a new person sees here. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemPage } from '../src/pages/problem.mjs';

test('a refused form is a page with the reason and a way back, and the message is escaped', () => {
  const b = problemPage(400, 'The phone <b>number').body.__html;
  assert.match(b, /The phone &lt;b&gt;number/);
  assert.match(b, /data-go-back/);
  assert.match(b, /What you typed is still there/);
  assert.doesNotMatch(problemPage(409, 'Saved already.').body.__html, /Nothing was saved/);
  assert.doesNotMatch(problemPage(500, 'Server error').body.__html, /Server error/);
});
