// What a review of the second AI found: runs without AI say nothing about who works; a form sends nothing when the AI
// it named is not the one the task would get now; the words after a failed test or run; what is sent to OpenAI.
// A made-up Codex with no program, a fake Claude, made-up data in temp folders only. No AI and no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { get, startApp, writeFiles, TODAY } from './helpers.mjs';
import { createCodex, BLOCKED, SIGNED_OUT, NO_NETWORK } from '../src/run/providers/codex.mjs';
import { recordCodexRun } from '../src/data/codex-state.mjs';
import { NOTE_ACTIONS } from '../src/actions/notes.mjs';
import { cleanUp } from './clean-up.mjs';
import { askBack } from '../src/pages/ask-back.mjs';
import { aiWords } from '../src/ai-words.mjs';

const TOKEN = 'a'.repeat(64);
const ID = (n) => `202612${String(n).padStart(2, '0')}-090000-ab12cd34`;
const run = (n, kind, params, more = {}) => ({ [`ui-state/runs/${ID(n)}/meta.json`]: JSON.stringify({ id: ID(n), kind, lane: 'claude', label: '', params, status: 'failed', ai: 'codex', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z`, ...more }) });
const PARTS = ['learn', 'notes', 'letters', 'reminders', 'expenses', 'people'];
const chosen = (id) => JSON.stringify(id === 'codex' ? { ai: { default: 'claude', areas: Object.fromEntries(PARTS.map((a) => [a, 'codex'])) } } : {});
const LETTER = '2026-12-01-example-office';
const FILES = {
  'people/people.md': '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| Sam Example | friend | 14 March | | | |\n',
  'notes/index.md': '# Notes\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Garden | Made up | garden | 2026-12-01 | Personal | Discussing |\n',
  'notes/garden/notes.md': '# Garden\n\n## Where it stands\nMade up.\n\n## Open points\n\n## Notes\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | Example Office | A made-up letter | 1 | reply | ${TODAY} | open | originals/a.md |\n`,
  'learning/topics/databases.md': '# Topic: Databases\nWhy it matters: made up\n\n## Notes\n',
  'learning/questions/databases.md': '# Databases\n\n### Q: What is an index?\n\n',
};
const cleanups = [];
after(() => cleanUp(cleanups));
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

async function world({ ai = 'codex', files = {}, registered = true, look } = {}) {
  const f = makeFakeRoot();
  writeFiles(f.dataDir, { ...FILES, 'ui-state/settings.json': chosen(ai), ...files });
  const fc = makeFakeClaude(f.root);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, claudeReady: () => true, look, runsOptions: { claudePath: fc.path, ...(registered && { providers: { codex: createCodex({ candidates: [] }) } }) } });
  cleanups.push(() => app.close());
  const dir = join(f.dataDir, 'ui-state', 'runs');
  const made = () => (existsSync(dir) ? readdirSync(dir).filter((id) => !/^202612\d\d-090000-/.test(id)).map((id) => JSON.parse(readFileSync(join(dir, id, 'meta.json'), 'utf8'))) : []);
  const settled = () => wait(() => made().every((r) => !['queued', 'running'].includes(r.status)));
  const page = async (path) => (await get(app.port, path)).body;
  const press = async (path, fields = {}) => {
    let body = new URLSearchParams({ csrf: TOKEN, ...fields });
    if (path === '/letters/upload' || fields instanceof FormData) { // a file form: the token goes first
      body = new FormData();
      body.set('csrf', TOKEN);
      for (const [k, v] of fields instanceof FormData ? fields : Object.entries(fields)) body.append(k, v);
    }
    const res = await fetch(`http://localhost:${app.port}${path}`, { method: 'POST', body, redirect: 'manual', headers: { origin: `http://localhost:${app.port}`, cookie: `lo_csrf=${TOKEN}` } });
    return { status: res.status, to: res.headers.get('location') ?? '', body: await res.text() };
  };
  const choose = (id) => writeFileSync(join(f.dataDir, 'ui-state', 'settings.json'), chosen(id));
  return { f, fc, app, page, press, made, settled, choose };
}

test('a run that uses no AI changes no word on Home and Tasks', async () => {
  const scan = { 'today/2026-12-09.json': JSON.stringify({ v: 1, date: TODAY, writtenAt: `${TODAY}T07:00:00Z`, summary: 'Made up.', first: null, next: null, groups: [{ key: 'needs', count: 1, rows: [{ what: 'Scan', when: 'waiting', module: 'tasks' }] }] }), ...run(1, 'scan-free', {}, { lane: 'scan', ai: null, status: 'done', hasProposal: true }) };
  const [alone, both] = [await world({ ai: 'claude', files: scan, registered: false }), await world({ ai: 'claude', files: scan })];
  const tasks = await both.page('/tasks');
  assert.match(tasks, /What Claude is doing for you/);
  const home = await both.page('/');
  assert.match(home, /Claude needs you/);
  assert.doesNotMatch(`${home}${tasks}`, /the AI is doing|Waiting for you|the AI you chose/);
  const same = (s) => s.replace(/\d{8}-\d{6}-[0-9a-f]{8}/g, 'ID').replace(/\d\d:\d\d(:\d\d)?/g, 'T').replace(/\d+ s\b/g, 'N s');
  assert.equal(same(await alone.page('/tasks')), same(tasks));
});

// Every form that starts an AI task: [the page it stands on, where it posts, what it sends]
const FORMS = [
  ['/reminders', '/tasks/ask', { tab: 'reminders', text: 'call Sam on Friday' }],
  ['/learn', '/learn/ask', { text: 'what is an index' }],
  ['/learn/databases', '/learn/fill/databases/what-is-an-index', {}],
  ['/learn/new', '/learn/new', { question: 'What is a key?', topic: 'databases' }],
  ['/learn/new-topic', '/learn/new-topic', { name: 'German', goal: 'speak at work', starter: '1' }],
  ['/notes/garden', '/notes/garden/ask', { question: 'What is open?' }],
  ['/notes/garden', '/notes/garden/summarise', {}],
  ['/letters', '/letters/upload', { text: 'A made-up letter' }],
  [`/letters/${LETTER}`, `/letters/ask/${LETTER}`, { question: 'Can I pay later?' }],
  ['/expenses', '/expenses/ask', { text: 'lunch 12.50' }],
  ['/people', '/people/ask', { text: 'gift ideas for Sam' }],
  ['/people/sam-example', '/people/ask', { person: 'sam-example', text: 'Gift ideas for Sam' }],
  ['/learn/new', '/speak/fill', { form: 'learn-add', text: 'a made-up question' }],
];
const NAMED = '<input type="hidden" name="named-ai" value="codex">';

test('the form carries the AI its page named, only when that is not Claude', async () => {
  const w = await world();
  for (const [page, action] of FORMS) {
    const path = action.startsWith('/learn/fill') ? '/learn/databases/what-is-an-index' : page;
    const body = await w.page(path);
    assert.ok(body.split(`action="${action}"`).slice(1).some((form) => form.split('</form>')[0].includes(NAMED)), `${path} ${action}`);
  }
  w.choose('claude');
  for (const [page] of FORMS) assert.ok(!(await w.page(page)).includes('named-ai'), page);
});

for (const [from, to, fields, words] of [['claude', 'codex', {}, /This task now goes to Codex\.[\s\S]*goes to OpenAI\./], ['codex', 'claude', { 'named-ai': 'codex' }, /This task now goes to Claude\.[\s\S]*goes to Anthropic\./]]) {
  test(`the page named ${from}, the task would now go to ${to}: nothing is sent and the text is kept`, async () => {
    const w = await world({ ai: to });
    for (const [, action, sent] of FORMS) {
      const r = await w.press(action, { ...sent, ...fields });
      assert.equal(r.status, 409, `${action} ${r.body.slice(0, 200)}`);
      assert.match(r.body, words, action);
      assert.ok(r.body.includes(`action="${action}"`), action);
      for (const v of [sent.text, sent.question, sent.goal].filter(Boolean)) assert.ok(r.body.includes(v), `${action} ${v}`);
    }
    assert.deepEqual([w.made(), w.fc.calls()], [[], []]);
    assert.ok(!existsSync(join(w.f.dataDir, 'learning', 'topics', 'german.md')), 'no topic was made');
  });
}

test('the button on that page sends it, and an uploaded file is not kept', async () => {
  const w = await world({ ai: 'claude' });
  const r = await w.press('/learn/ask', { text: 'what is an index', 'named-ai': 'codex' });
  const send = /<form method="post" action="\/learn\/ask"[\s\S]*?<\/form>/.exec(r.body)[0];
  assert.doesNotMatch(send, /named-ai/);
  assert.match((await w.press('/learn/ask', { text: 'what is an index' })).to, /^\/learn\/ask\//);
  w.choose('codex');
  for (const [path, field] of [['/letters/upload', 'file'], ['/expenses/ask', 'files']]) {
    w.choose(path === '/expenses/ask' ? 'claude' : 'codex');
    const fd = new FormData();
    if (path === '/expenses/ask') fd.set('named-ai', 'codex');
    fd.set('text', 'Made-up words');
    fd.set(field, new Blob(['made-up file']), path === '/expenses/ask' ? 'receipt.pdf' : 'letter.txt');
    const out = await w.press(path, fd);
    assert.equal(out.status, 409, `${path} ${out.body.slice(0, 200)}`);
    for (const want of ['The file was not kept.', 'Pick the file again', 'Made-up words']) assert.ok(out.body.includes(want), `${path} ${want}`);
    assert.doesNotMatch(out.body, /Send to /);
  }
  for (const d of ['ui-state/letter-uploads', 'ui-state/expense-uploads']) assert.deepEqual(existsSync(join(w.f.dataDir, d)) ? readdirSync(join(w.f.dataDir, d)) : [], [], d);
});

test('a recording confirmed after the AI changed is not sent on', () => {
  const started = [];
  const ctx = { runs: { check: () => ({ ai: { id: 'codex' } }), start: (...a) => started.push(a) } };
  assert.throws(() => NOTE_ACTIONS['recording-add'].confirmed({ args: { folder: 'garden', ai: 'claude' } }, ctx), /now goes to Codex\. Nothing was sent/);
  assert.deepEqual(started, []);
});

test('a test of Codex without network or past its time limit says so, not that the plan lacks Codex', async () => {
  const words = 'Codex could not reach the internet. Check the connection, then test again.';
  for (const [error, state] of [[NO_NETWORK, 'offline'], ['The run took too long and was stopped.', 'offline'], ['Codex could not finish: stream disconnected before completion', 'offline'], ['Codex could not finish: your plan does not include this.', 'no-answer']]) {
    const w = await world();
    recordCodexRun(w.f.dataDir, { ai: 'codex', kind: 'codex-check', status: 'failed', error });
    assert.equal(JSON.parse(readFileSync(join(w.f.dataDir, 'ui-state', 'settings.json'), 'utf8')).codexCheck.state, state, error);
  }
  const { codexState } = await import('../src/data/codex-state.mjs');
  const w = await world();
  recordCodexRun(w.f.dataDir, { ai: 'codex', kind: 'codex-check', status: 'failed', error: NO_NETWORK });
  assert.equal(codexState({ dataDir: w.f.dataDir, signIn: { codexFacts: () => ({ installed: true, lockable: true, signedIn: true }) } }).state, 'offline');
  const { aiCard } = await import('../src/pages/settings-ai.mjs');
  const card = String(aiCard({ dataDir: w.f.dataDir, csrf: 'x', signIn: { hasCodex: true, codexFacts: () => ({ installed: true, lockable: true, signedIn: true }) } }).__html);
  assert.ok(card.includes(words));
  assert.doesNotMatch(card, /ChatGPT plan does not include/);
});

test('a failed run of Codex: Try again is named only where it is, Claude says where the text goes, and Tasks offers the sign in', async () => {
  const w = await world({ files: { ...run(1, 'reminder-draft', { text: 'a' }, { error: SIGNED_OUT }), ...run(2, 'letter-read', { text: 'Made-up' }, { error: SIGNED_OUT }), ...run(3, 'learn-ask', { text: 'a' }, { error: BLOCKED }) } });
  assert.doesNotMatch(await w.page(`/tasks/confirm/${ID(1)}`), /you can press Try again/);
  assert.match(await w.page(`/letters/review/${ID(2)}`), /you can press Try again/);
  assert.match(await w.page(`/learn/ask/${ID(3)}`), /Ownbuddy stopped Codex\.[\s\S]*With Claude, the text goes to Anthropic\./);
  const card = (await w.page('/tasks')).split('<article').find((a) => a.includes(ID(1)));
  assert.match(card, /action="\/career\/do\/codex-signin-start"[\s\S]*>Sign in to Codex<\/button>/);
});

test('the Notes summary buttons and an empty study answer say that the text goes to OpenAI, with Beta', async () => {
  const w = await world();
  for (const path of ['/notes', '/notes/garden']) {
    const body = await w.page(path);
    assert.match(body, /action="\/notes\/garden\/summarise"(?:(?!<\/form>)[\s\S])*badge-warn">Beta/, path);
    assert.match(body, path === '/notes' ? /Summarise: What you send goes to OpenAI\./ : /action="\/notes\/garden\/summarise"(?:(?!<\/form>)[\s\S])*What you send goes to OpenAI\./, path);
  }
  assert.match(await w.page('/learn/new'), /leave it empty and Codex writes it\) <span class="badge badge-warn">Beta<\/span> What you send goes to OpenAI\./);
});

test('Try again of a run refused before sending names the AI it will really use', async () => {
  const unsent = { error: 'Sign in to Codex, then try again. Nothing was sent.', unsent: true };
  const files = { ...run(1, 'letter-read', { text: 'Made-up' }, unsent), ...run(2, 'learn-ask', { text: 'a' }, unsent), ...run(3, 'expense-ask', { text: 'a' }, unsent), ...run(4, 'reminder-draft', { text: 'a' }, { ...unsent, error: BLOCKED }),
    ...run(5, 'notes-ask', { topic: 'garden', question: 'When?' }, unsent), ...run(6, 'letter-ask', { id: LETTER, question: 'When?' }, unsent) };
  const w = await world({ ai: 'claude', files });
  for (const path of [`/letters/review/${ID(1)}`, `/learn/ask/${ID(2)}`, `/expenses/ask/${ID(3)}`, `/tasks/confirm/${ID(4)}`, `/notes/garden/answer/${ID(5)}`, `/letters/answer/${ID(6)}`, '/tasks', `/career/runs/${ID(1)}`]) {
    assert.match(await w.page(path), /Try again now uses Claude\. What it sends goes to Anthropic\./, path);
  }
  w.choose('codex');
  const page = await w.page(`/letters/review/${ID(1)}`);
  assert.doesNotMatch(page, /Try again now uses/);
  assert.ok(page.includes(`action="/tasks/retry/${ID(1)}"><input type="hidden" name="csrf" value="${TOKEN}">${NAMED}`));
  w.choose('claude');
  assert.equal((await w.press(`/tasks/retry/${ID(1)}`, { 'named-ai': 'codex' })).status, 409);
  assert.deepEqual(w.made(), []);
});

test('discarding the reading Claude made leaves the upload that the failed run still reads', async () => {
  const upload = '00000000-0000-4000-8000-000000000001.upload';
  const at = `ui-state/letter-uploads/${upload}`;
  const w = await world({ files: { [at]: 'A made-up letter', ...run(1, 'letter-read', { upload, ext: 'txt', filename: 'a.txt' }, { error: BLOCKED }) } });
  const to = (await w.press(`/tasks/claude/${ID(1)}`)).to;
  await w.settled();
  await w.press(`/letters/discard/${to.split('/').pop()}`);
  assert.ok(existsSync(join(w.f.dataDir, at)), 'kept for the failed run');
  await w.press(`/letters/discard/${ID(1)}`);
  assert.ok(!existsSync(join(w.f.dataDir, at)), 'gone once every reading of it is discarded');
});

test('Good to know first and Settings say what each part sends, and about the sign in', async () => {
  const w = await world();
  const know = await w.page('/sign-in/codex/set-up');
  for (const want of ['every person you saved (up to 300)', 'Codex may ask you to sign in again from time to time, or stop working when it renews your sign in.']) assert.ok(know.includes(want), want);
  const settings = await w.page('/settings');
  for (const want of ['With Codex, each part sends OpenAI:', 'the people you saved (up to 300)', 'up to 13 months of totals per category', 'for Study notes the topic’s notes too', 'or stop working when it renews your sign in.']) assert.ok(settings.includes(want), want);
});

test('the Runs pages name Codex for its runs and say nothing new for Claude', async () => {
  const w = await world({ files: { ...run(1, 'letter-read', { text: 'a' }, { status: 'done' }), ...run(2, 'letter-read', { text: 'a' }, { status: 'done', ai: 'claude' }) } });
  assert.match(await w.page(`/career/runs/${ID(1)}`), /AI for this run: Codex, Beta\./);
  assert.doesNotMatch(await w.page(`/career/runs/${ID(2)}`), /AI for this run|Codex/);
  const list = await w.page('/career/runs?tab=done');
  assert.equal(list.match(/badge-warn">Beta/g).length, 1);
});

test('an answer page of Codex names it under the title; a Claude answer says nothing new', async () => {
  const answer = (n, kind, params, ai, file, text) => ({ ...run(n, kind, params, { status: 'done', ai }), [`ui-state/runs/${ID(n)}/${file}`]: text });
  for (const ai of ['codex', 'claude']) {
    const w = await world({ files: { ...answer(1, 'letter-ask', { id: LETTER, question: 'When?' }, ai, 'answer.md', 'Made up.\n'), ...answer(2, 'notes-ask', { topic: 'garden', question: 'When?' }, ai, 'answer.md', 'Made up.\n'),
      ...answer(3, 'learn-ask', { text: 'indexes' }, ai, 'result.json', JSON.stringify({ answer: { title: 'Indexes', answer: 'Made up.', sources: '', topic: '', newTopic: 'Databases', questions: [] } })) } });
    for (const path of [`/letters/answer/${ID(1)}`, `/notes/garden/answer/${ID(2)}`, `/learn/ask/${ID(3)}`]) {
      const page = await w.page(path);
      if (ai === 'codex') assert.match(page, /<\/header>\s*<p class="note">Written by Codex, Beta\.<\/p>/, path);
      assert.equal(page.match(/Written by/g)?.length ?? 0, ai === 'codex' ? 1 : 0, path);
    }
  }
});

test('a page with a Save button names Codex above it, once; with Claude it says nothing new', async () => {
  const saved = (n, kind, params, ai, file, value) => ({ ...run(n, kind, params, { status: 'done', ai }), [`ui-state/runs/${ID(n)}/${file}`]: JSON.stringify(value) });
  for (const ai of ['codex', 'claude']) {
    const w = await world({ files: {
      ...saved(1, 'expense-ask', { text: 'lunch 12.50' }, ai, 'result.json', { title: 'One expense', rows: [{ date: '2026-12-01', cents: 1250, currency: 'EUR', category: '', merchant: 'Example Bakery', note: '' }] }),
      ...saved(2, 'letter-read', { text: 'Made-up' }, ai, 'letter.json', { sender: 'Example Office', subject: 'A made-up letter', ref: '', received: '2026-12-01', deadline: '', action: '', reminder: '', explanation: 'Made up.' }),
      ...saved(3, 'notes-sum', { topic: 'garden' }, ai, 'summary.json', { stands: 'Made up.', decisions: [], open: [] }),
      ...saved(4, 'people-ask', { text: 'Sam likes plants' }, ai, 'result.json', { change: { person: 'sam-example', name: 'Sam Example', relation: '', birthday: '', gift: 'A plant', note: '', keep: '' } }) } });
    for (const [path, save] of [[`/expenses/ask/${ID(1)}`, '/expenses/save/'], [`/letters/review/${ID(2)}`, '/letters/save/'], [`/notes/garden/summary/${ID(3)}`, '/save"'], [`/people/ask/${ID(4)}`, '/people/save/'], [`/people/ask/${ID(4)}?change=1`, '/people/save/']]) {
      const page = await w.page(path);
      assert.ok(page.includes(save), `${path} has its Save form`);
      assert.equal(page.match(/Written by/g)?.length ?? 0, ai === 'codex' ? 1 : 0, path);
      if (ai === 'codex') assert.match(page.slice(0, page.indexOf(save)), /<\/header>\s*<p class="note">Written by Codex, Beta\.<\/p>/, path);
    }
  }
});

test('a question of Codex says where the answer goes above the first button that sends it', () => {
  const card = (ai) => String(askBack({ csrf: TOKEN }, { ask: 'Which one?', choices: ['A', 'B'], action: '/x', ai: aiWords(ai) }).__html);
  const codex = card('codex');
  assert.equal(codex.split('What you send goes to OpenAI.').length, 2);
  assert.ok(codex.indexOf('goes to OpenAI.') < codex.indexOf('<button'));
  assert.doesNotMatch(card('claude'), /What you send goes|OpenAI/);
});

test('the list of runs is called "Claude runs" until another AI has a run', async () => {
  const look = (ai) => world({ ai: 'claude', look: 'route', files: { ...run(1, 'letter-read', { text: 'a' }, { status: 'done', ai }) } });
  for (const [ai, want, not] of [['claude', />Claude runs</, />AI runs</], ['codex', />AI runs</, />Claude runs</]]) {
    const w = await look(ai);
    const page = await w.page('/tasks');
    assert.match(page, want, ai);
    assert.doesNotMatch(page, not, ai);
  }
});

test('a signed out Codex letter with no photo gets no hint about a sharper photo', async () => {
  const w = await world({ files: { ...run(1, 'letter-read', { text: 'a' }, { error: SIGNED_OUT }), ...run(2, 'letter-read', { text: 'a' }, { error: 'Made up failure.' }), ...run(3, 'letter-read', { text: 'a' }, { error: SIGNED_OUT, ai: 'claude' }) } });
  assert.doesNotMatch(await w.page(`/letters/review/${ID(1)}`), /sharper photo/);
  for (const n of [2, 3]) assert.match(await w.page(`/letters/review/${ID(n)}`), /Try a sharper photo in good light/, String(n));
});
