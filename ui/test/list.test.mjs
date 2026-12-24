import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseListQuery, matchesText, sortRows, paginate, buildQuery } from '../src/list.mjs';
import { pager, sortHeader } from '../src/html.mjs';

const opts = { sorts: ['company', 'score'], defaultSort: 'score', defaultDir: 'desc' };

test('parseListQuery defaults', () => {
  const r = parseListQuery(new URLSearchParams(''), opts);
  assert.deepEqual(r, { q: '', sort: 'score', dir: 'desc', page: 1, size: 50, notes: [] });
});

test('parseListQuery accepts valid values and plain objects', () => {
  const r = parseListQuery({ q: ' Example ', sort: 'company', dir: 'asc', page: '3', size: '25' }, opts);
  assert.deepEqual(r, { q: 'Example', sort: 'company', dir: 'asc', page: 3, size: 25, notes: [] });
});

test('parseListQuery falls back with notes', () => {
  const r = parseListQuery(new URLSearchParams('sort=evil&dir=up&size=30&page=0'), opts);
  assert.equal(r.sort, 'score');
  assert.equal(r.dir, 'desc');
  assert.equal(r.size, 50);
  assert.equal(r.page, 1);
  assert.equal(r.notes.length, 4);
  assert.equal(parseListQuery({ page: '-2' }, opts).page, 1);
  assert.equal(parseListQuery({ page: 'abc' }, opts).page, 1);
  assert.equal(parseListQuery({ size: '1e2' }, opts).size, 50);
});

test('parseListQuery cuts a long search and strips control characters', () => {
  const r = parseListQuery({ q: 'a'.repeat(150) }, opts);
  assert.equal(r.q.length, 100);
  assert.equal(r.notes.length, 1);
  assert.equal(parseListQuery({ q: 'a\u0000b' }, opts).q, 'a b');
});

test('matchesText is case insensitive and skips empty fields', () => {
  assert.equal(matchesText('', ['x']), true);
  assert.equal(matchesText('exa', ['Example Co', null]), true);
  assert.equal(matchesText('zzz', ['Example Co', undefined, 5]), false);
  assert.equal(matchesText('5', [5]), true);
});

test('sortRows: numbers, both directions, empty values last, stable', () => {
  const rows = [{ n: 'b', s: 4.5 }, { n: 'c', s: null }, { n: 'a', s: 3.5 }, { n: 'd', s: 4.5 }, { n: 'e', s: NaN }];
  assert.deepEqual(sortRows(rows, (r) => r.s, 'asc').map((r) => r.n), ['a', 'b', 'd', 'c', 'e']);
  assert.deepEqual(sortRows(rows, (r) => r.s, 'desc').map((r) => r.n), ['b', 'd', 'a', 'c', 'e']);
  assert.equal(rows[0].n, 'b'); // input not changed
});

test('sortRows: text is case insensitive with natural number order', () => {
  const rows = ['beta', 'Alpha', '', 'item10', 'item2'].map((v) => ({ v }));
  assert.deepEqual(sortRows(rows, (r) => r.v, 'asc').map((r) => r.v), ['Alpha', 'beta', 'item2', 'item10', '']);
  assert.deepEqual(sortRows(rows, (r) => r.v, 'desc').map((r) => r.v), ['item10', 'item2', 'beta', 'Alpha', '']);
});

test('paginate: empty list', () => {
  const p = paginate([], 1, 50);
  assert.deepEqual(p, { items: [], page: 1, pages: 1, size: 50, total: 0, from: 0, to: 0, clamped: false });
});

test('paginate: middle page, last page, past the end', () => {
  const items = Array.from({ length: 60 }, (_, i) => i + 1);
  const a = paginate(items, 1, 25);
  assert.equal(a.items.length, 25);
  assert.equal(a.pages, 3);
  assert.equal(a.from, 1);
  assert.equal(a.to, 25);
  const last = paginate(items, 3, 25);
  assert.deepEqual([last.items.length, last.from, last.to], [10, 51, 60]);
  const past = paginate(items, 99, 25);
  assert.equal(past.page, 3);
  assert.equal(past.clamped, true);
  assert.equal(past.items[0], 51);
  assert.equal(paginate(items, 3, 25).clamped, false);
});

test('paginate: size not 25, 50 or 100 uses 50; bad page uses 1', () => {
  const items = Array.from({ length: 120 }, (_, i) => i);
  assert.equal(paginate(items, 1, 30).size, 50);
  assert.equal(paginate(items, 1, 30).items.length, 50);
  assert.equal(paginate(items, 0, 100).page, 1);
  assert.equal(paginate(items, 1.5, 100).page, 1);
  assert.equal(paginate(items, 2, 100).to, 120);
  assert.equal(paginate(items, 1, 100).pages, 2);
});

test('buildQuery keeps values, applies changes, drops empty, repeats arrays', () => {
  assert.equal(buildQuery({}, {}), '');
  assert.equal(buildQuery({ q: 'a b', page: '2' }, { page: null }), '?q=a+b');
  assert.equal(buildQuery(new URLSearchParams('n=1&n=2&q=x'), { q: 'y' }), '?n=1&n=2&q=y');
  assert.equal(buildQuery({ n: ['1', '2'] }, { sort: 'score' }), '?n=1&n=2&sort=score');
  assert.equal(buildQuery({ q: '' }, { dir: '' }), '');
});

test('sortHeader keeps other query values and flips direction', () => {
  const q = { q: 'a&b', size: '25', page: '3' };
  const cur = sortHeader('Score', 'score', { sort: 'score', dir: 'asc' }, q, '/career/applications').__html;
  assert.match(cur, /href="\/career\/applications\?q=a%26b&amp;size=25&amp;sort=score&amp;dir=desc"/);
  assert.match(cur, /aria-sort="ascending"/);
  assert.ok(cur.includes('▲'));
  assert.doesNotMatch(cur, /page=/);
  const other = sortHeader('Company', 'company', { sort: 'score', dir: 'asc' }, q, '/p').__html;
  assert.match(other, /sort=company&amp;dir=asc/);
  assert.doesNotMatch(other, /aria-sort/);
  const desc = sortHeader('Score', 'score', { sort: 'score', dir: 'desc' }, {}, '/p').__html;
  assert.match(desc, /dir=asc/);
  assert.ok(desc.includes('▼'));
});

test('sortHeader escapes label and query', () => {
  const out = sortHeader('<b>x</b>', 'k', { sort: null, dir: 'asc' }, { q: '"><script>' }, '/p').__html;
  assert.ok(!out.includes('<script>'));
  assert.ok(!out.includes('<b>'));
});

test('pager text, links and page sizes', () => {
  const info = paginate(Array.from({ length: 812 }, (_, i) => i), 2, 50);
  const out = pager(info, { q: 'x<y', page: '2', size: '50' }, '/career/applications').__html;
  assert.match(out, /Showing 51 to 100 of 812/);
  assert.match(out, /<a href="\/career\/applications\?q=x%3Cy&amp;size=50&amp;page=1">First<\/a>|<a href="\/career\/applications\?q=x%3Cy&amp;size=50">First<\/a>/);
  assert.match(out, /page=3">Next/);
  assert.match(out, /page=17">Last/);
  assert.match(out, /<strong>50<\/strong>/);
  assert.match(out, /size=25&amp;|size=25">/);
  assert.ok(!out.includes('x<y'));
});

test('pager on first, last and empty pages disables links', () => {
  const first = pager(paginate([1, 2, 3], 1, 25), {}, '/p').__html;
  assert.match(first, /<span class="disabled">First<\/span>/);
  assert.match(first, /<span class="disabled">Next<\/span>/);
  assert.match(first, /Showing 1 to 3 of 3/);
  assert.match(pager(paginate([], 1, 25), {}, '/p').__html, /Showing 0 of 0/);
  const lastInfo = paginate(Array.from({ length: 30 }, (_, i) => i), 2, 25);
  const last = pager(lastInfo, { page: '2' }, '/p').__html;
  assert.match(last, /<span class="disabled">Last<\/span>/);
  assert.match(last, /<a href="\/p">Previous<\/a>/);
});
