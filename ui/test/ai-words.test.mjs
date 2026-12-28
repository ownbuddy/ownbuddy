// The words the six areas say about the AI that will do a task, or did it: with Claude as before, with Codex (still
// hidden, given to the app here) its name, OpenAI and Beta. A saved answer keeps the name of its writer. Made-up data
// only; no AI is ever started (this Codex has no program at all).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiWords, aiOfRun, aiOfTask } from '../src/ai-words.mjs';
import { hideHeadings } from '../src/safe-headings.mjs';
import { createCodex } from '../src/run/providers/codex.mjs';
import { get, makeTemp, startApp, writeFiles, TODAY } from './helpers.mjs';

const ID = (n) => `202612${String(n).padStart(2, '0')}-090000-ab12cd34`;
const run = (id, kind, params, files = {}, more = {}) => Object.fromEntries([
  ['meta.json', JSON.stringify({ id, kind, lane: 'claude', label: '', params, status: 'done', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z`, ...more })], ...Object.entries(files),
].map(([name, text]) => [`ui-state/runs/${id}/${name}`, text]));
const row = { date: TODAY, cents: 1250, currency: 'EUR', merchant: 'Example Market', note: '', category: '' };
const LETTER = '2026-12-01-example-office';

// The same questions, answered by the AI given.
const runs = (ai) => ({
  ...run(ID(1), 'learn-ask', { text: 'What is an index?' }, { 'result.json': JSON.stringify({ answer: { title: 'Indexes', answer: 'A made-up answer.', sources: '', topic: '', newTopic: 'Databases', questions: [] } }) }, ai),
  ...run(ID(2), 'notes-ask', { topic: 'garden', question: 'What is open?' }, { 'answer.md': 'A made-up answer.\n' }, ai),
  ...run(ID(3), 'letter-ask', { id: LETTER, question: 'Can I pay later?' }, { 'answer.md': 'A made-up answer.\n' }, ai),
  ...run(ID(4), 'reminder-draft', { text: 'call Sam on Friday' }, { 'draft.json': JSON.stringify({ what: 'Call Sam', due: '2026-12-11', repeat: 'none' }) }, ai),
  ...run(ID(5), 'expense-ask', { text: 'lunch 12.50' }, { 'result.json': JSON.stringify({ title: 'One expense', rows: [row] }) }, ai),
  ...run(ID(6), 'people-ask', { text: 'gift ideas for Sam' }, { 'result.json': JSON.stringify({ ideas: ['A plant'], person: 'sam-example', intro: '' }) }, ai),
});
const SAVED = [`/learn/ask/${ID(1)}`, `/notes/garden/answer/${ID(2)}`, `/letters/answer/${ID(3)}`, `/tasks/confirm/${ID(4)}`, `/expenses/ask/${ID(5)}`, `/people/ask/${ID(6)}`];

const FILES = {
  'people/people.md': '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Sam Example | friend | 14 March | | | |\n',
  'notes/index.md': '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Garden | Made up | garden | 2026-12-01 | Personal | Discussing |\n',
  'notes/garden/notes.md': '# Garden\n\n## Where it stands\nMade up.\n\n## Open points\n\n## Notes\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | Example Office | A made-up letter | 1 | reply | ${TODAY} | open | originals/a.md |\n`,
  'learning/topics/databases.md': '# Topic: Databases\nWhy it matters: made up\n\n## Notes\n',
  'learning/questions/databases.md': '# Databases\n\n### Q: What is an index?\n\n',
};
const AREAS = {
  Study: ['/learn', '/learn/databases', '/learn/new', '/learn/new-topic'],
  Notes: ['/notes', '/notes/garden'],
  Documents: ['/letters', `/letters/${LETTER}`, '/letters/new'],
  Reminders: ['/reminders'],
  Expenses: ['/expenses', '/expenses/bills', '/expenses/new', '/expenses/owed'],
  'Friends & family': ['/people', '/people/sam-example'],
};
const SIX = { default: 'claude', areas: Object.fromEntries(['learn', 'notes', 'letters', 'reminders', 'expenses', 'people'].map((a) => [a, 'codex'])) };

async function serve({ settings, saved = {}, registered = true } = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { ...FILES, ...saved, ...(settings !== undefined && { 'ui-state/settings.json': typeof settings === 'string' ? settings : JSON.stringify(settings) }) });
  const codex = createCodex({ candidates: [] });
  const app = await startApp({ csrfToken: 'a'.repeat(64), dataDir: temp.dataDir, rootDir: temp.rootDir, ...(registered && { runsOptions: { providers: { codex } } }) });
  const page = async (path) => { const r = await get(app.port, path); assert.equal(r.status, 200, path); return r.body; };
  return { page, close: async () => { await app.close(); temp.cleanup(); } };
}
// The words a person reads, without the sentence that says which AI could do a task the chosen one cannot.
const read = (body) => body.replace(/<script[\s\S]*?<\/script>/g, '').replace(/Codex cannot do this task[^<]*Claude can\./g, '').replace(/open a new Claude session/gi, '');

test('the words of an AI: the choice before sending, the saved run afterwards, and a neutral name otherwise', () => {
  assert.deepEqual([aiWords('codex').receiver, aiWords('codex').beta, String(aiWords('claude').name)], ['OpenAI', true, 'Claude']);
  assert.deepEqual([aiOfRun({}), aiOfRun({ ai: 'codex' }), aiOfRun({ ai: null }), aiWords('constructor')].map((a) => String(a.name)), ['Claude', 'Codex', 'the AI you chose', 'the AI you chose']);
  const ctx = (r) => ({ runs: { check: () => r } });
  assert.equal(String(aiOfTask(ctx({ error: 'broken' }), 'learn-ask').name), 'the AI you chose');
  assert.equal(String(aiOfTask(ctx({ ai: { id: 'codex' }, error: 'cannot' }), 'letter-read').name), 'Codex');
  assert.equal(String(aiOfTask({}, 'learn-ask').name), 'Claude');
});

test('with Claude the pages say the same with and without a second AI in the app', async () => {
  const alone = await serve({ saved: runs({ ai: 'claude' }), registered: false });
  const both = await serve({ saved: runs({ ai: 'claude' }) });
  try {
    for (const path of [...Object.values(AREAS).flat(), ...SAVED, '/', '/tasks']) {
      const page = await both.page(path);
      assert.equal(page, await alone.page(path), path);
      assert.doesNotMatch(page, /Codex|OpenAI|the AI you chose|badge-warn">Beta/, path);
    }
    assert.match(await both.page('/learn'), />Ask Claude</);
  } finally { await alone.close(); await both.close(); }
});

test('with Codex each area says so before sending: its name, Beta and OpenAI, and never Anthropic', async () => {
  const s = await serve({ settings: { ai: SIX } });
  try {
    for (const [area, paths] of Object.entries(AREAS)) {
      for (const path of paths) assert.doesNotMatch(read(await s.page(path)).replaceAll('Photos and PDFs need Claude.', ''), /Claude|Anthropic/, `${area} ${path}`);
      const first = await s.page(paths[0]);
      for (const want of [/Codex/, /OpenAI/, /badge-warn">Beta</]) assert.match(first, want, `${area} ${want}`);
    }
    assert.match(await s.page('/learn'), /<h2 id="ask-h">Ask Codex <span class="badge badge-warn">Beta<\/span><\/h2>/);
    assert.match(await s.page('/learn'), /data-speak-ai="Codex"/);
    assert.match(await s.page('/letters'), /Codex sends the text to OpenAI\./);
  } finally { await s.close(); }
});

test('a saved answer names the AI that wrote it, whatever is chosen now', async () => {
  for (const [writer, settings] of [['codex', undefined], ['claude', { ai: SIX }]]) {
    const s = await serve({ settings, saved: runs({ ai: writer }) });
    try {
      for (const path of SAVED) {
        const page = read(await s.page(path));
        if (writer === 'codex') { assert.match(page, /Written by Codex, Beta\./, path); assert.doesNotMatch(page, /Claude|Anthropic/, path); }
        else assert.doesNotMatch(page, /Written by|Codex|OpenAI/, path);
      }
    } finally { await s.close(); }
  }
});

test('a choice that cannot be used gives no page Claude’s name for what was not chosen', async () => {
  const s = await serve({ settings: { ai: 5 } });
  try {
    for (const path of [...Object.values(AREAS).flat(), '/', '/tasks']) {
      const page = await s.page(path);
      if (path !== '/' && path !== '/tasks') assert.doesNotMatch(read(page), /Claude|Anthropic/, path);
    }
    assert.match(await s.page('/learn'), /Ask the AI you chose/);
  } finally { await s.close(); }
});

test('the headings with another AI’s name stay readable when private details are hidden', () => {
  for (const h of ['Ask Codex <span class="badge badge-warn">Beta</span>', 'Codex’s answer', 'Codex is working on it', 'Ask the AI you chose']) assert.equal(hideHeadings(`<h2>${h}</h2>`), `<h2>${h}</h2>`, h);
});
