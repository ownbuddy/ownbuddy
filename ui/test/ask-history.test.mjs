// "Earlier questions": what the person asked Claude shows on each tab and item, stays, and is never lost to the run limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { get, makeTemp, startApp, writeFiles, TODAY } from './helpers.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { titleOf, plainName, CONVERSATION_KINDS } from '../src/data/asks.mjs';

const id = (n) => `20261101-${String(n).padStart(6, '0')}-${String(n).padStart(8, '0')}`;
export const runFiles = (n, kind, params, { status = 'done', label = kind, files = {} } = {}) => Object.fromEntries([
  ['meta.json', JSON.stringify({ id: id(n), kind, lane: 'claude', label, params, status, createdAt: '2026-11-01T10:00:00Z', endedAt: '2026-11-01T10:01:00Z' })], ...Object.entries(files),
].map(([name, text]) => [`ui-state/runs/${id(n)}/${name}`, text]));
const main = (body) => body.slice(body.indexOf('<main>'), body.indexOf('</main>'));
const cardOf = (body) => /<section class="card asked-card"[\s\S]*?<\/section>/.exec(body)?.[0] ?? '';

const FILES = {
  'people/people.md': '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Ann Example | friend | 12 May | | | |\n',
  'notes/index.md': '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Garden | plants | garden | 2026-10-01 | Personal | Discussing |\n| Shed | tools | shed | 2026-10-01 | Personal | Discussing |\n',
  'notes/garden/notes.md': '# Garden\n\n## Notes\n',
  'notes/shed/notes.md': '# Shed\n\n## Notes\n',
  'letters/register.md': '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-10-01 | Office | Form | 1 | Reply | 2026-12-15 | open | originals/a.md |\n',
  'learning/topics/graphs.md': '# Topic: Graphs\n\n## Notes\n',
  'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-10-01 | Example Co | Engineer | 4.0/5 | Interview | x | x | |\n',
  ...runFiles(1, 'reminder-draft', { text: 'remind me about the plant' }, { status: 'cancelled' }),
  ...runFiles(2, 'expense-ask', { text: 'how much on food' }, { files: { 'result.json': JSON.stringify({ answer: { title: 'Food', figure: '1 EUR', text: 'One euro.', bars: [] } }) } }),
  ...runFiles(3, 'people-ask', { text: 'gift for Ann', person: 'ann-example' }, { status: 'failed' }),
  ...runFiles(4, 'learn-ask', { text: 'what is a tree', topic: 'graphs' }, { files: { 'result.json': JSON.stringify({ answer: { title: 'Trees', answer: 'A tree.', sources: '', topic: 'graphs', newTopic: '', questions: [] } }) } }),
  ...runFiles(5, 'letter-ask', { id: '2026-10-01-office', question: 'can I pay later' }, { files: { 'answer.md': 'Yes.' } }),
  ...runFiles(6, 'notes-ask', { topic: 'garden', question: 'what did we plant' }, { files: { 'answer.md': 'Beans.' } }),
  ...runFiles(7, 'interview-prep', { n: '1', note: 'second round with the lead' }, { status: 'failed' }),
  ...runFiles(8, 'outreach-draft', { n: '1', name: 'Sam', where: 'email' }, { files: { 'message.json': '{"message":"Hello"}' } }),
};

async function withApp(files, fn) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { return await fn(async (p) => { const r = await get(app.port, p); return { status: r.status, body: main(r.body) }; }); }
  finally { await app.close(); t.cleanup(); }
}

test('each tab shows the own words, date, state and a link; nothing asked shows no card', () => withApp(FILES, async (open) => {
  for (const [path, words, state, href] of [
    ['/reminders', 'remind me about the plant', 'Stopped', `/tasks/confirm/${id(1)}`], ['/expenses', 'how much on food', 'Waiting for you', `/expenses/ask/${id(2)}`],
    ['/people', 'gift for Ann', 'Did not finish', `/people/ask/${id(3)}`], ['/learn', 'what is a tree', 'Waiting for you', `/learn/ask/${id(4)}`],
    ['/letters', 'can I pay later', 'Done', `/letters/answer/${id(5)}`], ['/notes', 'what did we plant', 'Done', `/notes/garden/answer/${id(6)}`],
  ]) {
    const card = cardOf((await open(path)).body);
    for (const part of [words, state, href, '1 November']) assert.ok(card.includes(part), `${path}: ${part}\n${card}`);
    assert.ok(!card.includes('See all'), path);
  }
}));

test('an item shows only its own questions', () => withApp(FILES, async (open) => {
  for (const [path, words] of [['/notes/garden', 'what did we plant'], ['/learn/graphs', 'what is a tree'], ['/letters/2026-10-01-office', 'can I pay later'], ['/people/ann-example', 'gift for Ann']]) {
    assert.ok(cardOf((await open(path)).body).includes(words), path);
  }
  assert.equal(cardOf((await open('/notes/shed')).body), '');
  const job = cardOf((await open('/career/applications/1')).body);
  for (const part of ['Interview prep: second round with the lead', 'Message to Sam', `/career/applications/1/message/${id(8)}`, `/career/applications/1/prep/${id(7)}`]) assert.ok(job.includes(part), part);
}));

test('nothing asked: no card anywhere', () => withApp({}, async (open) => {
  for (const p of ['/reminders', '/expenses', '/people', '/learn', '/letters', '/notes']) assert.equal(cardOf((await open(p)).body), '', p);
}));

test('newest five, then See all with every question, paged', () => {
  const many = Object.assign({}, ...Array.from({ length: 60 }, (_, i) => runFiles(i + 1, 'people-ask', { text: `question number ${i + 1}.` })));
  return withApp(many, async (open) => {
    const card = cardOf((await open('/people')).body);
    assert.equal((card.match(/class="doc-item"/g) ?? []).length, 5);
    assert.ok(card.includes('question number 60.') && card.includes('href="/people/earlier-questions">See all 60'));
    assert.ok((await open('/people/earlier-questions')).body.includes('question number 11.'));
    assert.ok((await open('/people/earlier-questions?page=2')).body.includes('question number 1.'));
    const tasks = (await open('/tasks')).body; // 60 finished drafts wait for a yes
    assert.ok(tasks.includes('question number 1.'));
  });
});

test('every tab has its own See all page', () => withApp(FILES, async (open) => {
  for (const [tab, words] of [['reminders', 'remind me about the plant'], ['expenses', 'how much on food'], ['people', 'gift for Ann'], ['learn', 'what is a tree'], ['letters', 'can I pay later'], ['notes', 'what did we plant'], ['career', 'Message to Sam']]) {
    const r = await open(`/${tab}/earlier-questions`);
    assert.equal(r.status, 200, tab);
    assert.ok(r.body.includes(words), tab);
  }
}));

test('Tasks pages through every earlier task', () => {
  const many = Object.assign({}, ...Array.from({ length: 70 }, (_, i) => runFiles(i + 1, 'letter-ask', { id: 'x', question: `old question ${i + 1}.` })));
  return withApp(many, async (open) => {
    const one = (await open('/tasks')).body;
    assert.ok(one.includes('Earlier (70)') && one.includes('old question 70.') && !one.includes('old question 1.'));
    assert.ok((await open('/tasks?page=2')).body.includes('old question 1.'));
  });
});

test('a stopped question keeps the words in Tasks, and no kind name is shown', () => withApp(FILES, async (open) => {
  const tasks = (await open('/tasks')).body;
  assert.ok(tasks.includes('Reminders: remind me about the plant'));
  for (const kind of Object.keys(RUN_KINDS).filter((k) => k.includes('-'))) assert.ok(!new RegExp(`>\\s*${kind}\\b|Kind:`).test(tasks), kind);
  for (const kind of Object.keys(RUN_KINDS)) assert.notEqual(plainName(kind), 'Claude task', kind);
  assert.equal(titleOf({ kind: 'reminder-draft', label: 'reminder-draft', params: {} }), 'Reminders');
}));

test('answer pages say what was asked', () => withApp(FILES, async (open) => {
  assert.ok((await open(`/expenses/ask/${id(2)}`)).body.includes('You asked: “how much on food”'));
  assert.ok((await open(`/learn/ask/${id(4)}`)).body.includes('You asked: “what is a tree”'));
}));

test('the run limit never removes a conversation; other runs are still cleaned', () => {
  const t = makeTemp();
  const scans = Object.assign({}, ...Array.from({ length: 320 }, (_, i) => runFiles(i + 100, 'scan-free', {})));
  writeFiles(t.dataDir, { ...scans, ...runFiles(1, 'people-ask', { text: 'the oldest question' }), ...runFiles(2, 'scan-free', {}) });
  const stateDir = join(t.dataDir, 'ui-state');
  const runs = createRuns({ stateDir, now: () => new Date(`${TODAY}T10:00:00Z`) });
  assert.equal(runs.list().length, 301);
  assert.ok(runs.get(id(1)) && existsSync(join(stateDir, 'runs', id(1))));
  assert.ok(!existsSync(join(stateDir, 'runs', id(2))));
  assert.ok(CONVERSATION_KINDS.has('assistant'));
  t.cleanup();
});
