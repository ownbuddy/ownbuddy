// The words the pages say for Copilot, and its failed boxes, with a made-up adapter: Copilot is not in the registry
// here, and no program is ever started. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aiWords } from '../src/ai-words.mjs';
import { hideHeadings } from '../src/safe-headings.mjs';
import { problemPage } from '../src/pages/problem.mjs';
import * as COPILOT from '../src/run/providers/copilot-words.mjs';
import { createAiChoice, ALWAYS_COPILOT } from '../src/run/ai-choice.mjs';
import { registryFor } from '../src/run/providers/index.mjs';
import { failedBox, filesNote, cannotRead, claudeMayTake } from '../src/pages/codex-failed.mjs';
import { signInBox, canRetry, codexSignInButton, copilotSignInButton } from '../src/pages/sign-in-box.mjs';
import { taskCard } from '../src/pages/task-card.mjs';
import { chosenAis, savedChoice } from '../src/data/codex-state.mjs';
import { KEYS } from '../src/data/health.mjs';
import { get, makeTemp, startApp, writeFiles, TODAY } from './helpers.mjs';

const temps = [];
after(() => { for (const t of temps) t.cleanup(); });
const temp = () => { const t = makeTemp(); temps.push(t); return t; };

const madeUp = Object.freeze({
  id: 'copilot', label: 'Copilot', can: Object.freeze(['text']), refuses: COPILOT.REFUSES, allows: () => true, missing: COPILOT.MISSING,
  find: () => ({ path: '' }), notReady: () => '', account: () => 'out', hint: () => null, parseLine: () => [], plan: () => { throw new Error('never started here'); },
});

const ID = (n) => `202612${String(n).padStart(2, '0')}-090000-ab12cd34`;
const run = (id, kind, params, files = {}, more = {}) => Object.fromEntries([
  ['meta.json', JSON.stringify({ id, kind, lane: 'claude', label: '', params, status: 'done', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z`, ai: 'copilot', ...more })], ...Object.entries(files),
].map(([name, text]) => [`ui-state/runs/${id}/${name}`, text]));
const row = { date: TODAY, cents: 1250, currency: 'EUR', merchant: 'Example Market', note: '', category: '' };
const LETTER = '2026-12-01-example-office';
const KINDS = [['learn-ask', { text: 'What is an index?' }], ['notes-ask', { topic: 'garden', question: 'What is open?' }], ['letter-ask', { id: LETTER, question: 'Can I pay later?' }],
  ['reminder-draft', { text: 'call Sam on Friday' }], ['expense-ask', { text: 'lunch 12.50' }], ['people-ask', { text: 'gift ideas for Sam' }], ['letter-read', { text: 'A made-up letter.' }]];
const pageOf = [(id) => `/learn/ask/${id}`, (id) => `/notes/garden/answer/${id}`, (id) => `/letters/answer/${id}`, (id) => `/tasks/confirm/${id}`, (id) => `/expenses/ask/${id}`, (id) => `/people/ask/${id}`, (id) => `/letters/review/${id}`];
const DONE = Object.assign({},
  run(ID(1), ...KINDS[0], { 'result.json': JSON.stringify({ answer: { title: 'Indexes', answer: 'A made-up answer.', sources: '', topic: '', newTopic: 'Databases', questions: [] } }) }),
  run(ID(2), ...KINDS[1], { 'answer.md': 'A made-up answer.\n' }),
  run(ID(3), ...KINDS[2], { 'answer.md': 'A made-up answer.\n' }),
  run(ID(4), ...KINDS[3], { 'draft.json': JSON.stringify({ what: 'Call Sam', due: '2026-12-11', repeat: 'none' }) }),
  run(ID(5), ...KINDS[4], { 'result.json': JSON.stringify({ title: 'One expense', rows: [row] }) }),
  run(ID(6), ...KINDS[5], { 'result.json': JSON.stringify({ ideas: ['A plant'], person: 'sam-example', intro: '' }) }),
);
const failed = (error) => Object.assign({}, ...KINDS.map(([kind, params], i) => run(ID(i + 1), kind, params, {}, { status: 'failed', error })));

const FILES = {
  'people/people.md': '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Sam Example | friend | 14 March | | | |\n',
  'notes/index.md': '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Garden | Made up | garden | 2026-12-01 | Personal | Discussing |\n',
  'notes/garden/notes.md': '# Garden\n\n## Where it stands\nMade up.\n\n## Open points\n\n## Notes\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | Example Office | A made-up letter | 1 | reply | ${TODAY} | open | originals/a.md |\n`,
  'learning/topics/databases.md': '# Topic: Databases\nWhy it matters: made up\n\n## Notes\n',
  'learning/questions/databases.md': '# Databases\n\n### Q: What is an index?\n\n',
};
const PARTS = ['/learn', '/learn/databases', '/learn/new', '/learn/new-topic', '/notes', '/notes/garden', '/letters', `/letters/${LETTER}`, '/letters/new',
  '/reminders', '/expenses', '/expenses/bills', '/expenses/new', '/expenses/owed', '/people', '/people/sam-example'];
const SIX = { default: 'claude', areas: Object.fromEntries(['learn', 'notes', 'letters', 'reminders', 'expenses', 'people'].map((a) => [a, 'copilot'])) };
const OTHERS = /Claude|Anthropic|Codex|OpenAI|Ollama/;

async function serve(saved) {
  const t = temp();
  writeFiles(t.dataDir, { ...FILES, ...saved, 'ui-state/settings.json': JSON.stringify({ ai: SIX }) });
  const app = await startApp({ csrfToken: 'a'.repeat(64), dataDir: t.dataDir, rootDir: t.rootDir, runsOptions: { providers: { copilot: madeUp } } });
  const page = async (path) => { const r = await get(app.port, path); assert.equal(r.status, 200, path); return r.body; };
  return { page, close: () => app.close() };
}
// The words a person reads. "With Claude, ... Anthropic" under the button that hands the task over is meant.
const read = (body) => body.replace(/<script[\s\S]*?<\/script>/g, '').replace(/open a new Claude session/gi, '').replace(/Photos and PDFs need Claude\./g, '')
  .replace(/Use Claude this time/g, '').replace(/With Claude, the text goes to Anthropic\./g, '');

test('the words of Copilot: its name, GitHub and Beta', () => {
  const a = aiWords('copilot');
  assert.deepEqual([String(a.name), String(a.Name), a.receiver, a.beta], ['Copilot', 'Copilot', 'GitHub', true]);
  for (const h of ['Ask Copilot <span class="badge badge-warn">Beta</span>', 'Ask Copilot about this topic', 'Copilot’s answer', 'Copilot asks', 'Copilot could not finish', 'New questions from Copilot']) assert.equal(hideHeadings(`<h2>${h}</h2>`), `<h2>${h}</h2>`, h);
});

test('no page of the six parts names another AI as receiver, and a saved answer says Copilot wrote it', async () => {
  const s = await serve(DONE);
  try {
    for (const path of [...PARTS, ...pageOf.slice(0, 6).map((f, i) => f(ID(i + 1)))]) assert.doesNotMatch(read(await s.page(path)), OTHERS, path);
    const learn = await s.page('/learn');
    assert.match(learn, /<h2 id="ask-h">Ask Copilot <span class="badge badge-warn">Beta<\/span><\/h2>/);
    assert.match(learn, /What you send goes to GitHub\./);
    assert.match(await s.page('/letters'), /Copilot sends the text to GitHub\./);
    for (let i = 0; i < 6; i++) assert.match(await s.page(pageOf[i](ID(i + 1))), /Written by Copilot, Beta\./, pageOf[i](''));
  } finally { await s.close(); }
});

test('a failed Copilot task on every result page: its own box, and never Claude as not signed in', async () => {
  for (const error of [COPILOT.LIMIT, COPILOT.SIGNED_OUT, COPILOT.STOPPED, COPILOT.MISSING]) {
    const s = await serve(failed(error));
    try {
      const paths = [...pageOf.map((f, i) => f(ID(i + 1))), `/career/runs/${ID(2)}`, '/tasks'];
      for (const path of paths) {
        const page = await s.page(path);
        assert.doesNotMatch(page, /Claude is not signed in|Sign in to Claude|Claude Code is not installed|Try a sharper photo/, `${error} ${path}`);
        assert.doesNotMatch(read(page.replace(/<nav[\s\S]*?<\/nav>/g, '')), /Anthropic|Codex|OpenAI|Ollama/, `${error} ${path}`);
        if (error === COPILOT.SIGNED_OUT) assert.match(page, /action="\/career\/do\/copilot-signin-start"/, path);
      }
      for (const path of pageOf.map((f, i) => f(ID(i + 1)))) assert.match(await s.page(path), /Use Claude this time/, path);
    } finally { await s.close(); }
  }
});

test('the failed box says the sentences of the design', () => {
  const ctx = { csrf: 'tok' };
  const box = (error, more) => failedBox(ctx, { id: ID(1), ai: 'copilot', kind: 'learn-ask', status: 'failed', error }, '', more).__html;
  for (const error of [COPILOT.LIMIT, COPILOT.NO_NETWORK, COPILOT.TOO_LONG, COPILOT.FAILED, 'The run took too long and was stopped.']) {
    const b = box(error);
    for (const want of ['<strong>Copilot could not do this.</strong>', error, 'Use Claude this time', 'With Claude, the text goes to Anthropic. You can also press Try again.']) assert.ok(b.includes(want), `${error}: ${want}`);
    assert.ok(!b.includes('Sign in to'), error);
  }
  const out = box(COPILOT.SIGNED_OUT);
  for (const want of ['<strong>Copilot needs you to sign in again.</strong>', 'This was not sent. Its text is kept here.', 'Sign in to Copilot', 'After you sign in, you can press Try again.']) assert.ok(out.includes(want), want);
  const rejected = box(COPILOT.REJECTED);
  assert.equal(rejected.split('needs you to sign in again').length, 2, 'said once');
  for (const want of ['<strong>Copilot needs you to sign in again.</strong>', 'Its text is kept here.', 'Sign in to Copilot']) assert.ok(rejected.includes(want), want);
  assert.doesNotMatch(rejected + box(COPILOT.TOO_LONG), /nothing was sent|not sent/i);
  const stop = box(COPILOT.STOPPED, { retry: true });
  for (const want of ['<strong>Ownbuddy stopped Copilot.</strong>', 'Copilot tried to do something other than answer. Its answer was thrown away, and nothing was changed.', '>Try again</button>']) assert.ok(stop.includes(want), want);
  // Job hunt stays with Claude, so nothing is offered to take over there.
  assert.equal(claudeMayTake({ ai: 'copilot', status: 'failed', kind: 'evaluate' }), false);
});

test('sign in buttons, Try again after a sign in, the task card and the upload words', () => {
  const out = { id: ID(1), ai: 'copilot', kind: 'learn-ask', status: 'failed', error: COPILOT.SIGNED_OUT };
  assert.equal(canRetry(out), true);
  const rejected = { ...out, error: COPILOT.REJECTED };
  assert.equal(canRetry(rejected), true);
  assert.match(signInBox({ csrf: 'tok' }, rejected, 'other').__html, /did not accept[\s\S]*Sign in to Copilot/);
  assert.equal(canRetry({ ...out, error: COPILOT.LIMIT }), false);
  assert.equal(canRetry({ ...out, error: 'No authentication information found' }), false);
  assert.equal(signInBox({ csrf: 'tok' }, { ...out, error: 'No authentication information found' }, 'other'), 'other');
  const signing = (ai) => ({ csrf: 'tok', signIn: { get: () => ({ phase: 'waiting', ai }) } });
  assert.match(copilotSignInButton(signing('copilot')).__html, /href="\/sign-in\/copilot">Finish the sign in/);
  assert.match(codexSignInButton(signing('copilot')).__html, /href="\/sign-in\/copilot"/);
  assert.match(copilotSignInButton(signing('codex')).__html, /href="\/sign-in\/codex"/);
  const card = taskCard({ ...out, error: COPILOT.MISSING, params: {} }, { csrf: 'tok', hint: { kind: 'auth', text: 'Claude is not signed in.' } }).__html;
  assert.ok(card.includes(COPILOT.MISSING));
  assert.doesNotMatch(card, /Claude is not signed in|Sign in to Claude/);
  assert.equal(filesNote(aiWords('copilot'), 'x'), 'Photos and PDFs need Claude. Text that you paste or type works with Copilot.');
  assert.equal(String(cannotRead({ check: () => ({ ai: madeUp, error: 'no' }) }, 'letter-read', {}).name), 'Copilot');
});

test('the lists: health keys, the AIs that do some of the work, and the test of Copilot', () => {
  const t = temp();
  writeFiles(t.dataDir, { 'ui-state/settings.json': JSON.stringify({ ai: { default: 'claude', areas: { notes: 'copilot' } } }) });
  assert.equal(savedChoice(t.dataDir).understood, true);
  assert.deepEqual(chosenAis(t.dataDir, { career: true }), ['claude', 'copilot']);
  assert.ok(KEYS.indexOf('ai:copilot') === KEYS.indexOf('ai:codex') + 1);
  assert.deepEqual(ALWAYS_COPILOT, ['copilot-check']);
});

test('a damaged settings file counts Copilot only while it is in the registry', () => {
  const t = temp();
  const stateDir = join(t.dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  const before = process.env.HOME;
  process.env.HOME = join(realpathSync(t.rootDir), 'home'); // a made-up person, so the real sign in is never looked for
  try {
    mkdirSync(process.env.HOME, { recursive: true });
    const trouble = (text, providers) => {
      writeFileSync(join(stateDir, 'settings.json'), text);
      return createAiChoice({ stateDir, providers, registry: registryFor('linux'), runs: { get: () => null, all: () => [] } }).trouble();
    };
    assert.equal(trouble('{ broken copilot', { copilot: madeUp }), true);
    assert.equal(trouble('{ broken copilot', undefined), false);
    assert.equal(trouble('{ broken', { copilot: madeUp }), false);
    const own = join(process.env.HOME, 'Library', 'Application Support', 'Ownbuddy', 'copilot');
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, 'config.json'), '{}');
    assert.equal(trouble('{ broken', { copilot: madeUp }), true);
    assert.equal(trouble('{ broken', undefined), false);
  } finally { process.env.HOME = before; }
});

test('a refusal before the task starts leads to the AI choice in Settings, and only for Copilot', () => {
  for (const words of COPILOT.AT_SETTINGS) assert.match(problemPage(409, words, '/learning/ask').body.__html, /href="\/settings#ai"/, words);
  for (const words of ['Saved already.', COPILOT.LIMIT, undefined]) assert.doesNotMatch(problemPage(409, words, '/learning/ask').body.__html, /\/settings#ai/);
});
