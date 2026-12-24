import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseCsvDetailed } from '../src/csv.mjs';

test('plain rows become objects by header', () => {
  assert.deepEqual(parseCsv('date,amount\n2026-12-01,10.50\n'), [{ date: '2026-12-01', amount: '10.50' }]);
});

test('quotes: commas, doubled quotes and line breaks inside quotes', () => {
  const rows = parseCsv('a,b\n"x, y","say ""hi"""\n"two\nlines",z');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'say "hi"' }, { a: 'two\nlines', b: 'z' }]);
});

test('CRLF, BOM, blank lines and missing cells', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n1\r\n\r\n2,3\r\n'), [{ a: '1', b: '' }, { a: '2', b: '3' }]);
});

test('empty input', () => {
  assert.deepEqual(parseCsv(''), []);
  assert.deepEqual(parseCsv('a,b'), []);
});

test('quoted empty field is kept as a row', () => {
  assert.deepEqual(parseCsv('a\n""'), [{ a: '' }]);
});

test('header names are trimmed and lower-cased', () => {
  assert.deepEqual(parseCsv(' Date , Amount \n2026-12-01,10'), [{ date: '2026-12-01', amount: '10' }]);
});

test('a stray quote in the middle of a field is literal', () => {
  const r = parseCsvDetailed('a,b\n5" pipe,x\nnext,y\n');
  assert.deepEqual(r.rows, [{ a: '5" pipe', b: 'x' }, { a: 'next', b: 'y' }]);
  assert.equal(r.bad, 0);
});

test('an unclosed quote at the end drops the swallowed lines and counts them as bad', () => {
  const r = parseCsvDetailed('a,b\n1,2\n"oops,3\n4,5\n6,7\n');
  assert.deepEqual(r.rows, [{ a: '1', b: '2' }]);
  assert.equal(r.bad, 3);
});

test('parseCsv returns the rows of parseCsvDetailed; clean input has no bad rows', () => {
  const t = 'a\n1\n2';
  assert.deepEqual(parseCsv(t), parseCsvDetailed(t).rows);
  assert.equal(parseCsvDetailed(t).bad, 0);
});
