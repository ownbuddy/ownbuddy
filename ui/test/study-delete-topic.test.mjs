// A study topic can be deleted: its files move away, its reviews go, other topics stay. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp } from './helpers.mjs';
import { addQuestion, createTopic, deleteTopic, loadStudy, readReviews, rate } from '../src/data/study.mjs';
import { LEARN_POST } from '../src/study-wiring.mjs';
import { renderRetitle } from '../src/pages/study-card.mjs';

test('deleting a topic keeps the others and their reviews', (t) => {
  const w = makeTemp();
  t.after(() => w.cleanup());
  const d = w.dataDir;
  const today = '2026-12-22';
  for (const name of ['German', 'Python']) {
    const slug = createTopic(d, name);
    addQuestion(d, slug, { q: 'What is new?', a: 'A lot.' }, today);
  }
  for (const x of loadStudy(d, today).topics) rate(d, x.slug, x.questions[0].id, 'good', today);
  assert.equal(readReviews(d).length, 2);
  const page = renderRetitle({ dataDir: d, today, csrf: 'x', params: { topic: 'german' }, query: new URLSearchParams() }).body.__html;
  assert.match(page, /action="\/learn\/drop\/german"/);
  assert.match(page, /its 1 question leave|1 question /);
  deleteTopic(d, 'german');
  assert.deepEqual(loadStudy(d, today).topics.map((x) => x.name), ['Python']);
  assert.deepEqual(readReviews(d).map((r) => r.topic), ['python']);
  assert.equal(existsSync(join(d, 'learning', 'questions', 'german.md')), false);
  assert.equal(readdirSync(join(d, 'learning', '_deleted')).length, 1);
  assert.throws(() => deleteTopic(d, '../x'));
  assert.ok(LEARN_POST.test('/learn/drop/german'));
});
