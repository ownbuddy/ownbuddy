// Notes can be changed and deleted: a dated note, a call file with its recording, a whole topic. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { readTopic, readIndex } from '../src/data/notes.mjs';
import { changeNote, deleteEntry, deleteTopic, editedText, noteBlocks } from '../src/data/notes-edit.mjs';
import { NOTE_ACTIONS } from '../src/actions/notes.mjs';
import { renderTopic } from '../src/pages/notes.mjs';

const NOTES = '# Shop\n\n## Where it stands\n\nPlanning.\n\n## Notes\n\n### 2026-12-19: Colours\n\nBlue <b>and</b> white.\n\nSecond part.\n\n### 2026-12-18: Name\n\nStill open.\n\n## People\n\n- Mia\n';
const INDEX = '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Shop | A shop | shop | 2026-12-19 | Personal | Discussing |\n| Club | A club | club | 2026-12-01 | Personal | Discussing |\n';

function world(t) {
  const w = makeTemp();
  t.after(() => w.cleanup());
  writeFiles(w.dataDir, { 'notes/index.md': INDEX, 'notes/shop/notes.md': NOTES, 'notes/club/notes.md': '# Club\n', 'notes/shop/2026-12-10-call.md': '# First call\n\n## Summary\n\nTalked.\n', 'notes/shop/recordings/2026-12-10-call.m4a': 'x', 'notes/shop/recordings/2026-12-10-call-two.m4a': 'y' });
  return w.dataDir;
}
const notes = (d) => readFileSync(join(d, 'notes', 'shop', 'notes.md'), 'utf8');

test('changing one note leaves the rest of the file as it was', (t) => {
  const d = world(t);
  const [a] = noteBlocks(NOTES);
  assert.equal(changeNote(d, 'shop', a.id, { title: 'Paint', text: 'Only blue.\n## not a heading' }), true);
  assert.equal(notes(d), NOTES.replace('Colours\n\nBlue <b>and</b> white.\n\nSecond part.', 'Paint\n\nOnly blue.\n#### not a heading'));
  assert.equal(changeNote(d, 'shop', a.id, null), false, 'the old id no longer fits, so nothing is deleted by mistake');
});

test('deleting one note keeps the other notes and sections', (t) => {
  const d = world(t);
  assert.equal(changeNote(d, 'shop', noteBlocks(NOTES)[1].id, null), true);
  const topic = readTopic(d, 'shop');
  assert.deepEqual(topic.timeline.map((x) => x.title), ['Colours', 'First call']);
  assert.match(topic.people, /Mia/);
});

test('deleting a call moves its text and its own recording out of the topic', (t) => {
  const d = world(t);
  assert.equal(deleteEntry(d, 'shop', '2026-12-10-call'), true);
  assert.deepEqual(readTopic(d, 'shop').recordings, ['2026-12-10-call-two.m4a']);
  const [stamp] = readdirSync(join(d, 'notes', '_deleted'));
  assert.deepEqual(readdirSync(join(d, 'notes', '_deleted', stamp)).sort(), ['2026-12-10-call.m4a', '2026-12-10-call.md']);
  assert.equal(deleteEntry(d, 'shop', '2026-12-10-call'), false);
  assert.equal(deleteEntry(d, 'shop', '../../x'), false);
});

test('deleting a topic takes it off the list and keeps the others', (t) => {
  const d = world(t);
  assert.equal(deleteTopic(d, 'shop'), true);
  assert.deepEqual(readIndex(d).map((r) => r.folder), ['club']);
  assert.equal(existsSync(join(d, 'notes', 'shop')), false);
  assert.equal(deleteTopic(d, 'shop'), false);
});

test('the page shows the whole note with both buttons, and each action asks first', (t) => {
  const d = world(t);
  const ctx = { dataDir: d, today: '2026-12-22', csrf: 'x', params: { topic: 'shop' }, query: new URLSearchParams(), runs: { list: () => [] } };
  const h = renderTopic(ctx).body.__html;
  assert.match(h, /Second part\./);
  assert.doesNotMatch(h, /<b>and<\/b>/);
  for (const a of ['note-edit', 'note-delete', 'topic-delete']) assert.match(h, new RegExp(`action="/notes/do/${a}"`));
  const f = new URLSearchParams({ topic: 'shop', note: noteBlocks(NOTES)[0].id });
  const v = NOTE_ACTIONS['note-delete'].validate(f, ctx);
  assert.match(NOTE_ACTIONS['note-delete'].plan(v.args).sentence, /Delete the note "Colours" from Shop/);
  assert.equal(notes(d), NOTES, 'nothing changes before the yes');
  assert.ok(NOTE_ACTIONS['note-delete'].validate(new URLSearchParams({ topic: 'shop', note: 'abc' }), ctx).error);
  assert.ok(NOTE_ACTIONS['note-edit'].validate(new URLSearchParams({ topic: 'shop', note: noteBlocks(NOTES)[0].id, text: ' ' }), ctx).error);
});

test('a stray or one-line code mark never takes the next notes with it', (t) => {
  for (const odd of ['```npm i```', '```\nnever closed', '~~~\nopen']) {
    const text = NOTES.replace('Second part.', odd);
    assert.deepEqual(noteBlocks(text).map((b) => b.title), ['Colours', 'Name'], odd);
    const d = world(t);
    writeFiles(d, { 'notes/shop/notes.md': text.replace('Still open.', '```js\n# a comment\n```') });
    assert.equal(changeNote(d, 'shop', noteBlocks(notes(d))[0].id, null), true);
    assert.match(notes(d), /### 2026-12-18: Name[\s\S]*# a comment[\s\S]*## People/);
    const [stamp] = readdirSync(join(d, 'notes', '_deleted'));
    assert.match(readFileSync(join(d, 'notes', '_deleted', stamp, 'shop-2026-12-19-note.md'), 'utf8'), /Colours/);
  }
});

test('saving a note without a change leaves its headings and code as they were', (t) => {
  const d = world(t);
  const body = 'Intro.\n\n#### Sub\n\n```sh\n# comment\n## two\n```\n\nEnd.';
  writeFiles(d, { 'notes/shop/notes.md': NOTES.replace('Still open.', body) });
  const before = notes(d);
  const b = noteBlocks(before)[1];
  assert.equal(b.body, body);
  changeNote(d, 'shop', b.id, { title: b.title, text: b.body });
  assert.equal(notes(d), before);
  assert.equal(editedText('```\nopen', 3), '```\nopen\n```');
});

test('a topic whose folder is a link in the list, or with a short row above it, is deleted cleanly', (t) => {
  const d = world(t);
  writeFiles(d, { 'notes/index.md': INDEX.replace('| shop |', '| [shop](shop/) |').replace('| Club', '| Short |\n| Club') });
  assert.equal(deleteTopic(d, 'shop'), true);
  assert.doesNotMatch(readFileSync(join(d, 'notes', 'index.md'), 'utf8'), /shop/);
});
