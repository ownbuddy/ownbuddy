// After Save, Skip or Cancel, and after the thing it was about is deleted, both sides of a question stay readable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { get, makeTemp, startApp, writeFiles } from './helpers.mjs';
import { createRuns } from '../src/run/runs.mjs';

const id = (n) => `20261101-${String(n).padStart(6, '0')}-${String(n).padStart(8, '0')}`;
const run = (n, kind, params, files = {}, extra = {}) => Object.fromEntries([['meta.json', JSON.stringify({ id: id(n), kind, lane: 'claude', label: kind, params, status: 'done', createdAt: '2026-11-01T10:00:00Z', endedAt: '2026-11-01T10:01:00Z', ...extra })], ...Object.entries(files)]
  .map(([name, text]) => [`ui-state/runs/${id(n)}/${name}`, text]));
const json = (name, v) => ({ [name]: JSON.stringify(v) });
const main = (body) => body.slice(body.indexOf('<main>'), body.indexOf('</main>'));

const APP = '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-10-01 | Example Co | Engineer | 4.0/5 | Offer | x | x | |\n';
const RUNS = {
  ...run(1, 'people-ask', { text: 'add Ann' }, json('result.json', { change: { person: '', name: 'Ann Example', relation: 'friend', note: 'likes tea' } })),
  ...run(2, 'people-ask', { text: 'ideas', person: 'gone-person' }, json('result.json', { ideas: ['a warm scarf'], person: 'gone-person', intro: 'Some ideas.' })),
  ...run(3, 'expense-ask', { text: 'bread' }, json('result.json', { title: 'Bakery', rows: [{ date: '2026-11-01', cents: 250, currency: 'EUR', merchant: 'Corner Bakery', note: '', category: '' }], owe: [] })),
  ...run(4, 'learn-ask', { text: 'trees', topic: 'gone-topic' }, json('result.json', { quiz: { topic: 'gone-topic', intro: 'Three to try.', questions: [{ q: 'What is a root?', a: 'The top node.' }] } })),
  ...run(5, 'notes-ask', { topic: 'gone-topic', question: 'what did we plant' }, { 'answer.md': 'We planted beans.' }),
  ...run(6, 'notes-sum', { topic: 'gone-topic' }, json('summary.json', { stands: 'Beans are in.', decisions: ['Water daily'], open: [{ text: 'Buy stakes' }] })),
  ...run(7, 'letter-ask', { id: '2026-10-01-gone', question: 'can I pay later' }, { 'answer.md': 'Yes, in two parts.' }),
  ...run(8, 'interview-prep', { n: '1', note: 'round two' }, json('prep.json', { summary: 'Be ready.', questions: [{ q: 'Why us?' }], stories: [], ask: [], flags: [] })),
  ...run(9, 'outreach-draft', { n: '1', where: 'email', note: 'we met before' }, json('message.json', { subject: 'Hello', message: 'Dear Sam, nice to meet.' })),
  ...run(10, 'offer-help', { n: '1', note: 'remote days' }, json('offer.json', { summary: 'A fair offer.', numbers: [], ask: ['Ask about leave'], words: [], subject: 'Re', message: 'Thank you.' })),
  ...run(11, 'letter-read', { text: 'a letter' }, { ...json('letter.json', { sender: 'Town Office', subject: 'Parking', explanation: 'Pay the fee.' }), ...json('saved.json', { letter: '2026-10-02-town-office' }) }),
  ...run(12, 'letter-read', { text: 'old' }, { ...json('letter.json', { sender: 'Old Office', subject: 'Bins', explanation: 'Nothing to do.' }), ...json('saved.json', { letter: '2026-10-03-gone' }) }),
};
const FILES = {
  ...RUNS,
  'career/data/applications.md': APP,
  'letters/register.md': '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-10-02 | Town Office | Parking | 1 | Pay | 2026-12-15 | open | originals/a.md |\n',
  'ui-state/tasks.json': JSON.stringify(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [id(i + 1), i % 2 && i !== 11 ? 'skipped' : 'applied']))),
};

test('saved, skipped, cancelled or deleted: the words stay, the actions are gone', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, FILES);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const [path, ...words] of [
      [`/people/ask/${id(1)}`, 'add Ann', 'Ann Example', 'likes tea'],
      [`/people/ask/${id(2)}`, 'a warm scarf', 'This person was deleted.'],
      [`/expenses/ask/${id(3)}`, 'bread', 'Corner Bakery'],
      [`/learn/ask/${id(4)}`, 'trees', 'What is a root?', 'The top node.', 'This topic was deleted.'],
      [`/notes/gone-topic/answer/${id(5)}`, 'what did we plant', 'We planted beans.', 'This topic was deleted.'],
      [`/notes/gone-topic/summary/${id(6)}`, 'Beans are in.', 'Buy stakes', 'This topic was deleted.'],
      [`/letters/answer/${id(7)}`, 'can I pay later', 'Yes, in two parts.', 'This letter was deleted.'],
      [`/letters/review/${id(12)}`, 'Old Office', 'The letter was deleted later.'],
      [`/letters/review/${id(11)}`, 'Town Office', 'Pay the fee.', '/letters/2026-10-02-town-office'],
      [`/career/applications/1/prep/${id(8)}`, 'You asked: “round two”', 'Why us?'],
      [`/career/applications/1/message/${id(9)}`, 'You asked: “we met before”', 'Dear Sam, nice to meet.'],
      [`/career/applications/1/offer/${id(10)}`, 'You asked: “remote days”', 'Ask about leave', 'Thank you.'],
    ]) {
      const r = await get(app.port, path);
      const page = main(r.body);
      assert.equal(r.status, 200, path);
      for (const w of words) assert.ok(page.includes(w), `${path}: ${w}\n${page}`);
      assert.doesNotMatch(page, /action="[^"]*\/(?:save|apply|ideas|point|close|cancel|retry)["/]/, path);
    }
    // the letter Claude read is listed on the letter made from it
    assert.ok((await get(app.port, '/letters/2026-10-02-town-office')).body.includes(`href="/letters/review/${id(11)}"`));
  } finally { await app.close(); t.cleanup(); }
});

test('whatever waits for a yes is listed in Tasks, however many there are and however old', async () => {
  const waiting = Object.assign({}, ...Array.from({ length: 120 }, (_, i) => run(i + 100, 'people-ask', { text: `waiting ${i + 1}.` })));
  const scans = Object.assign({}, ...Array.from({ length: 310 }, (_, i) => run(i + 1000, 'scan-free', {})));
  const t = makeTemp();
  writeFiles(t.dataDir, { ...waiting, ...scans, ...run(1, 'evaluate', {}, {}, { hasProposal: true }) });
  assert.ok(createRuns({ stateDir: join(t.dataDir, 'ui-state') }).get(id(1)), 'an old proposal still waiting is kept');
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const page = main((await get(app.port, '/tasks')).body);
    for (const n of [1, 60, 120]) assert.ok(page.includes(`waiting ${n}.`), `waiting ${n}`);
    assert.match(page, /Needs you \(121\)/);
  } finally { await app.close(); t.cleanup(); }
});

test('a job removed from the tracker: its drafts still open, with one line and no buttons', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { ...RUNS, 'career/data/applications.md': APP.replace('| 1 |', '| 2 |') });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const [path, ...words] of [[`/career/applications/1/prep/${id(8)}`, 'round two', 'Why us?'], [`/career/applications/1/message/${id(9)}`, 'we met before', 'Dear Sam, nice to meet.'], [`/career/applications/1/offer/${id(10)}`, 'remote days', 'Ask about leave', 'Thank you.']]) {
      const r = await get(app.port, path);
      assert.equal(r.status, 200, path);
      for (const w of ['This job is no longer in your Pipeline.', ...words]) assert.ok(main(r.body).includes(w), `${path}: ${w}`);
      assert.doesNotMatch(main(r.body), /<form /, path);
    }
    assert.equal((await get(app.port, `/career/applications/1/prep/${id(9)}`)).status, 404, 'a draft of another kind is still not found');
  } finally { await app.close(); t.cleanup(); }
});

test('a question that stopped or failed shows its words on its own page, and Back never goes to a deleted topic', async () => {
  const t = makeTemp();
  const bad = { status: 'failed', error: 'The limit is reached.' };
  writeFiles(t.dataDir, { ...run(71, 'people-ask', { text: 'gifts for a made up aunt' }, {}, bad), ...run(72, 'expense-ask', { text: 'made up lunch' }, {}, bad),
    ...run(73, 'reminder-draft', { text: 'call the made up dentist' }, {}, { status: 'cancelled' }), ...run(74, 'learn-ask', { text: 'what is a made up thing', topic: 'gone-topic' }, {}, bad) });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const [path, words] of [[`/people/ask/${id(71)}`, 'gifts for a made up aunt'], [`/expenses/ask/${id(72)}`, 'made up lunch'], [`/tasks/confirm/${id(73)}`, 'call the made up dentist'], [`/learn/ask/${id(74)}`, 'what is a made up thing']]) {
      const r = await get(app.port, path);
      assert.equal(r.status, 200, path);
      assert.ok(main(r.body).includes(words), path);
      assert.doesNotMatch(r.body, /href="\/learn\/gone-topic"/);
    }
  } finally { await app.close(); t.cleanup(); }
  const titleOf = (await import('../src/data/asks.mjs')).titleOf;
  assert.equal(titleOf({ kind: 'offer-help', params: { note: 'remote days' } }), 'Help with an offer: remote days');
});
