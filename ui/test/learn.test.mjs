import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLearning } from '../src/data/learn.mjs';
import { makeTemp, writeFiles, startApp, get, TODAY } from './helpers.mjs';

const FIXTURE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8');

const INDEX = `# Learning index

## Topics
| Topic | Level | Notes |
|---|---|---|
| LangGraph | basics | see example.com |
| Claude Code | working | <b>bold</b> |

## Questions
| Question | Topic | Next review |
|---|---|---|
| What is a subagent? | Claude Code | 2026-12-20 |
| What is a graph? | LangGraph | 2026-12-09 |
| What is a tool? | Claude Code | 2026-12-01 |
| What is a state? | LangGraph | |
`;

test('parseLearning reads every table, sorts by review date, marks due', () => {
  const { tables } = parseLearning(INDEX, TODAY);
  assert.equal(tables.length, 2);
  assert.equal(tables[0].reviewCol, null);
  assert.deepEqual(tables[0].headers, ['Topic', 'Level', 'Notes']);
  assert.equal(tables[0].rows[0].cells[0], 'LangGraph');
  const q = tables[1];
  assert.equal(q.reviewCol, 'Next review');
  assert.deepEqual(q.rows.map((r) => r.cells[0]),
    ['What is a tool?', 'What is a graph?', 'What is a subagent?', 'What is a state?']);
  assert.deepEqual(q.rows.map((r) => r.due), [true, true, false, false]);
  assert.equal(q.dueCount, 2);
});

test('/learn shows the topics from the topic and question files, escaping text', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, {
      'learning/index.md': INDEX,
      'learning/topics/langgraph.md': '# Topic: LangGraph <b>x</b>\n\n## Notes\n\n### Nodes\n\nA node is a step.\n',
      'learning/questions/langgraph.md': '### Q: What is a graph?\n- Next review: 2026-12-01\n\nNodes and edges.\n',
    });
    const r = await get(app.port, '/learn');
    assert.equal(r.status, 200);
    assert.match(r.body, /<h2>Topics<\/h2>/);
    assert.match(r.body, /LangGraph &lt;b&gt;x/);
    assert.match(r.body, /1 note · 1 question/);
    assert.match(r.body, /1 due/);
    assert.match(r.body, /Start review \(1\)/);
  } finally { await app.close(); }
});

test('/learn with nothing to study shows a friendly empty state', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/learn');
    assert.equal(r.status, 200);
    assert.match(r.body, /Nothing to study yet/);
  } finally { await app.close(); }
});

test('/learn shows no preview or roadmap notice', async () => {
  const t = makeTemp();
  const planned = FIXTURE.replace('**Working v1**; push notifications in Phase 2', '**Planned in Phase 5**');
  assert.notEqual(planned, FIXTURE);
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': planned });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/learn');
    const main = r.body.slice(r.body.indexOf('<main>'));
    assert.doesNotMatch(r.body, /In progress, ready soon/);
    assert.equal(r.body.split('class="notice"').length - 1, 0);
  } finally { await app.close(); t.cleanup(); }
});

test('only exact review headers count as the review column', () => {
  const mk = (h) => parseLearning(`## T\n| Q | ${h} |\n|---|---|\n| a | 2026-12-01 |\n`, TODAY).tables[0];
  for (const h of ['Overdue notes', 'Reviewed on', 'Undue', 'Due soon']) {
    assert.equal(mk(h).reviewCol, null, h);
    assert.equal(mk(h).dueCount, 0, h);
  }
  for (const h of ['next review', ' Review Date ', 'REVIEW DUE', 'Review on', 'Due', 'Due date']) {
    assert.equal(mk(h).reviewCol, h.trim() === h ? h : h.trim(), h);
    assert.equal(mk(h).dueCount, 1, h);
  }
});

test('/learn shows the too-big note for a 6 MB topic file', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, { 'learning/topics/big.md': 'x'.repeat(6 * 1024 * 1024) });
    const r = await get(app.port, '/learn');
    assert.match(r.body, /too big/);
    assert.match(r.body, /big\.md/);
  } finally { await app.close(); }
});
