import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePeople } from '../src/data/people.mjs';
import { startApp, get, writeFiles, makeTemp, TODAY } from './helpers.mjs';

const HEAD = '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n';

test('people: order, passed birthday, leap day, unreadable last', () => {
  const text = HEAD + [
    '| Zed Bad | friend | someday | | | |',
    '| Ann Past | friend | 1 March 1990 | | | |',
    '| Bob Soon | friend | 12-10 | | | |',
    '| Cy Leap | friend | 29 February 2000 | | | |',
    '| Di Today | friend | 2026-12-09 | | | |',
  ].join('\n');
  const p = parsePeople(text, TODAY);
  assert.deepEqual(p.map((x) => x.name), ['Di Today', 'Bob Soon', 'Cy Leap', 'Ann Past', 'Zed Bad']);
  assert.equal(p[0].next.days, 0);
  assert.equal(p[1].next.date, '2026-12-10');
  assert.equal(p[2].next.date, '2027-02-28');
  assert.equal(p[3].next.date, '2027-03-01');
  assert.equal(p[3].next.turns, 37);
  assert.equal(p[4].next, null);
});

test('people page: shows days, escapes text, handles empty and missing', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    let r = await get(app.port, '/people');
    assert.equal(r.status, 200);
    assert.match(r.body, /No people yet/);
    writeFiles(t.dataDir, { 'people/people.md': HEAD });
    r = await get(app.port, '/people');
    assert.match(r.body, /No people yet/);
    writeFiles(t.dataDir, { 'people/people.md': HEAD + '| <b>Ann</b> | friend | 14 December | likes tea | | |\n| Zed | | nope | | | |\n' });
    r = await get(app.port, '/people');
    assert.match(r.body, /Birthday Monday/);
    assert.match(r.body, /&lt;b&gt;Ann/);
    assert.doesNotMatch(r.body, /<b>Ann/);
    assert.ok(r.body.indexOf('Ann') < r.body.lastIndexOf('Zed'));
    assert.match(r.body, /nope \(date not readable\)/);
  } finally { await app.close(); t.cleanup(); }
});

test('people page: a 6 MB file shows the too-big note, menu notice stays first', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    writeFiles(t.dataDir, { 'people/people.md': HEAD + '| Ann | friend | 14 December | ' + 'x'.repeat(6 * 1024 * 1024) + ' | | |\n' });
    const r = await get(app.port, '/people');
    assert.equal(r.status, 200);
    assert.match(r.body, /too big to show \(over 5 MB\)[^<]*people\.md/);
    assert.doesNotMatch(r.body, /could not be read/);
  } finally { await app.close(); t.cleanup(); }
});

test('people: marks in cells are cleaned', () => {
  const p = parsePeople(HEAD + '| **Ann** | `friend` | 14 December | [tea](https://example.com) | | |\n', TODAY);
  assert.equal(p[0].name, 'Ann');
  assert.equal(p[0].relation, 'friend');
  assert.equal(p[0].notes, 'tea');
});
