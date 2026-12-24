import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseIndex, readTopic, buildHandover, readEntry } from '../src/data/notes.mjs';
import { render, noteRoute } from '../src/pages/notes.mjs';

function world() {
  const d = mkdtempSync(join(tmpdir(), 'notes-'));
  const n = join(d, 'notes');
  mkdirSync(join(n, 'sample-shop', 'recordings'), { recursive: true });
  writeFileSync(join(n, 'index.md'), '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample shop | A sample online shop | sample-shop | 2026-12-17 | | Discussing |\n| Old thing | Done | old-thing | 2026-11-01 | | Handed over |\n| Bad | x | ../etc | | | |\n');
  writeFileSync(join(n, 'sample-shop', 'notes.md'), '# Sample shop\n\n## Where it stands\nRuns, checkout breaks.\n\n## People\n- Owner: a friend\n\n## Open points\n- Fix or rebuild?\n\n## Notes\n### 2026-12-12: Rebuild?\nThe theme is old.\n');
  writeFileSync(join(n, 'sample-shop', '2026-12-17-handover-call.md'), '# Sample call\n\n## Summary\nWalked through the shop.\n\n## My action points\n- Send list by 2026-12-20\n\n## Decisions\n- Hosting stays\n\n## Unclear parts\n- A price at 23:40\n');
  writeFileSync(join(n, 'sample-shop', 'recordings', 'a.txt'), 'x');
  return d;
}

test('index: groups by status, drops bad folder names', () => {
  const rows = parseIndex('| Topic | What it is | Folder | Last note | Status |\n|---|---|---|---|---|\n| A | x | a | | Handed over |\n| B | y | b | | |\n| C | z | ../c | | |\n');
  assert.deepEqual(rows.map((r) => [r.folder, r.group, r.status]), [['a', 'Moved to own project', 'Handed over'], ['b', 'Early projects', 'Discussing']]);
});

test('topic: timeline newest first, calls and dated notes, counts', () => {
  const t = readTopic(world(), 'sample-shop');
  assert.deepEqual(t.timeline.map((e) => [e.date, e.kind]), [['2026-12-17', 'Call'], ['2026-12-12', 'Note']]);
  assert.deepEqual(t.timeline[0].counts, { actions: 1, decisions: 1, unclear: 1 });
  assert.equal(t.timeline[0].summary, 'Walked through the shop.');
  assert.match(t.stands, /checkout breaks/);
  assert.deepEqual(t.recordings, ['a.txt']);
  assert.equal(readTopic(world(), 'missing'), null);
});

test('handover: has the parts a new project needs, with dates', () => {
  const d = world();
  const t = readTopic(d, 'sample-shop');
  const h = buildHandover(t, (id) => readEntry(d, 'sample-shop', id), '2026-12-18');
  for (const s of ['## Where it stands', '## People and roles', '## Decisions (dated)', '- Hosting stays (2026-12-17)', '## Open points and questions', '## Unclear in recordings', '## Timeline', '## Assumptions', '## Sources']) assert.ok(h.includes(s), s);
});

test('pages: list groups, routes, unknown topic is 404', () => {
  const d = world();
  const list = render({ dataDir: d, query: new URLSearchParams() }).body.__html;
  assert.match(list, /Early projects \(1\)/);
  assert.match(list, /Moved to own project \(1\)/);
  assert.match(list, /href="\/notes\/sample-shop"/);
  assert.equal(noteRoute('/notes/../x'), null);
  const r = noteRoute('/notes/sample-shop/2026-12-17-handover-call');
  assert.deepEqual(r.params, { topic: 'sample-shop', entry: '2026-12-17-handover-call' });
  const topic = noteRoute('/notes/sample-shop').render({ dataDir: d, params: { topic: 'sample-shop' } }).body.__html;
  assert.match(topic, /Discussions, newest first/);
  assert.match(topic, /href="\/notes\/sample-shop\/handover"/);
  const ho = noteRoute('/notes/sample-shop/handover').render({ dataDir: d, params: { topic: 'sample-shop' }, today: '2026-12-18' }).body.__html;
  assert.match(ho, /data-copy="handover"/);
  assert.equal(noteRoute('/notes/nope').render({ dataDir: d, params: { topic: 'nope' } }).status, 404);
});
