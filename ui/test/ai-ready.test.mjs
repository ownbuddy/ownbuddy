// "Is the AI ready" goes through the choice of AI: the real app with a made-up second AI (the fake Claude program marked
// --fake) and no Claude at all. Made-up data only; no real AI and no network but this test's own server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { needFor } from '../src/run/ai-choice.mjs';
import { createOllama } from '../src/run/providers/ollama.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'a'.repeat(64);
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const CANNOT = /Fake AI cannot do this task, because the task needs to open files on this computer\. Claude can\./;

function world() {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const d = f.dataDir;
  const put = (rel, text) => { mkdirSync(join(d, rel, '..'), { recursive: true }); writeFileSync(join(d, rel), text); };
  put('career/data/applications.md', '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Brightpay | Engineer | 4.0/5 | Offer | | [1](reports/001-brightpay-2026-12-01.md) | made up |\n');
  put('career/reports/001-brightpay-2026-12-01.md', '# Evaluation: Brightpay\n\n**Score:** 4.0/5\n\nMade-up report.\n');
  put('notes/garden/notes.md', '# Garden\n');
  put('notes/index.md', '| Topic | What it is | Folder | Last | Group | Status |\n|---|---|---|---|---|---|\n| Garden | made up | garden | 2026-01-10 | Personal | open |\n');
  put('letters/register.md', '| ID | Received | Sender | Subject | Amount | Due | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-001 | 2026-12-01 | Stadtwerke Example | Made-up bill | 84.20 EUR | 2026-12-30 | open | |\n');
  const fc = makeFakeClaude(f.root);
  const use = (ai) => put('ui-state/settings.json', JSON.stringify(ai ? { ai: { default: ai } } : {}));
  const fake = { id: 'fake', label: 'Fake AI', can: ['text'], missing: 'Fake AI is not installed.', find: () => ({ path: fc.path }),
    plan: (b, o) => ({ argv: ['--fake'], cwd: o.jobSearchDir, cleanup: () => {} }), parseLine: () => [{ type: 'result', ok: true, subtype: 'success', text: '{}', usd: null, tokens: null }], hint: () => null };
  return { f, d, fc, use, fake };
}

async function app(w, { claude = false, providers = { fake: w.fake } } = {}) {
  const a = await startApp({ dataDir: w.d, rootDir: w.f.root, csrfToken: TOKEN, runsOptions: { claudePath: claude ? w.fc.path : join(w.f.root, 'no-claude'), providers } });
  cleanups.push(() => a.close());
  const origin = `http://127.0.0.1:${a.port}`;
  const post = async (path, fields = {}) => {
    const headers = { Cookie: `lo_csrf=${TOKEN}`, Origin: origin };
    let body;
    if (fields instanceof FormData) { const ordered = new FormData(); ordered.set('csrf', TOKEN); for (const [k, v] of fields) ordered.append(k, v); const enc = new Response(ordered); body = Buffer.from(await enc.arrayBuffer()); headers['Content-Type'] = enc.headers.get('content-type'); }
    else { body = new URLSearchParams({ ...fields, csrf: TOKEN }).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    const res = await fetch(origin + path, { method: 'POST', redirect: 'manual', headers, body });
    return { status: res.status, to: res.headers.get('location') ?? '', text: await res.text() };
  };
  const runsDir = join(w.d, 'ui-state', 'runs');
  const made = () => (existsSync(runsDir) ? readdirSync(runsDir).map((id) => JSON.parse(readFileSync(join(runsDir, id, 'meta.json'), 'utf8'))) : []);
  return { port: a.port, post, made };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const file = (name, field = 'file') => { const fd = new FormData(); fd.set(field, new Blob([name.endsWith('.png') ? PNG : 'made-up file']), name); return fd; };
const textLetter = () => { const fd = new FormData(); fd.set('text', 'Made-up letter text'); return fd; };

const ASKS = [
  ['/tasks/ask', { tab: 'reminders', text: 'call the dentist friday' }, 'reminder-draft'],
  ['/learn/ask', { text: 'indexes' }, 'learn-ask'],
  ['/people/ask', { text: 'gift ideas' }, 'people-ask'],
  ['/expenses/ask', { text: 'lunch 12 euros' }, 'expense-ask'],
  ['/letters/upload', textLetter(), 'letter-read'],
  ['/letters/upload', file('letter.txt'), 'letter-read'],
  ['/letters/ask/2026-001', { question: 'When is it due?' }, 'letter-ask'],
  ['/speak/fill', { form: 'note-add', topic: 'garden', text: 'a made-up note' }, 'form-fill'],
  ['/notes/garden/ask', { question: 'When?' }, 'notes-ask'],
  ['/notes/garden/summarise', {}, 'notes-sum'],
];
const PACKED = [
  ['/career/applications/7/claude/prep', {}],
  ['/career/applications/7/claude/message', {}],
  ['/career/applications/7/claude/offer', { offer: 'Made-up offer' }],
];
const NEEDS_FILES = [
  ['/letters/upload', file('letter.pdf')],
  ['/expenses/ask', file('receipt.png', 'files')],
];

test('only the second AI and no Claude: every text task is ready and goes to it', async () => {
  const w = world();
  w.use('fake');
  const a = await app(w);
  for (const [path, fields, kind] of ASKS) {
    const before = a.made().length;
    if (fields instanceof FormData) fields.set('named-ai', ''); // what the page sends for the made-up AI it named
    const r = await a.post(path, fields instanceof FormData ? fields : { ...fields, 'named-ai': '' });
    assert.equal(r.status, 303, `${path} ${r.text}`);
    assert.doesNotMatch(r.to, /claude/, path);
    await wait(() => a.made().length === before + 1 && a.made().every((m) => !['queued', 'running'].includes(m.status)));
    assert.deepEqual(a.made().filter((m) => m.kind === kind).map((m) => m.ai).filter((x) => x !== 'fake'), [], path);
  }
});

test('a kind that packs its files is not refused by the page for a text AI', async () => {
  const w = world();
  w.use('fake');
  const a = await app(w, { claude: true });
  for (const [path, fields] of PACKED) assert.equal((await a.post(path, fields)).status, 303, path);
  const r = await a.post('/career/do/ai-offer', { n: '7', offer: 'Made-up offer' });
  assert.doesNotMatch(r.text, CANNOT);
  await wait(() => a.made().every((m) => !['queued', 'running'].includes(m.status)));
});

test('a task the chosen AI cannot do is refused at once: no run, and no uploaded file is kept', async () => {
  const w = world();
  w.use('fake');
  const a = await app(w, { claude: true });
  for (const [path, fields] of NEEDS_FILES) {
    const r = await a.post(path, fields);
    assert.equal(r.status, 400, `${path} ${r.to}`);
    assert.match(r.text, CANNOT, path);
  }
  assert.equal(a.made().length, 0);
  for (const dir of ['letters/uploads', 'ui-state/expense-uploads', 'ui-state/letter-uploads']) {
    if (existsSync(join(w.d, dir))) assert.deepEqual(readdirSync(join(w.d, dir)), [], dir);
  }
});

test('and it is said before the person confirms or uploads', async () => {
  const w = world();
  w.use('fake');
  const a = await app(w, { claude: true });
  for (const [name, fields] of [['run-start', { kind: 'assistant', message: 'hello' }]]) {
    const r = await a.post(`/career/do/${name}`, fields);
    assert.match(r.text, CANNOT, `${name} ${r.status}`);
    assert.doesNotMatch(r.text, /action="\/career\/do\/confirm/, name);
  }
  for (const page of ['/letters', '/expenses']) assert.match((await get(a.port, page)).body, CANNOT, page);
  w.use(null);
  for (const page of ['/letters', '/expenses']) assert.doesNotMatch((await get(a.port, page)).body, /cannot do this task/, page);
});

test('with no AI ready nothing starts; Ollama is judged from files on this Mac, without asking it anything', async () => {
  const w = world();
  let calls = 0;
  const server = createServer((q, s) => { calls += 1; s.end(); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  cleanups.push(() => new Promise((ok) => server.close(ok)));
  const ollama = createOllama();
  w.use('ollama');
  const a = await app(w, { providers: { ollama } });
  const none = await a.post('/people/ask', { text: 'gift ideas', 'named-ai': 'ollama' });
  assert.equal(none.status, 400);
  assert.match(none.text, /No Ollama model is chosen, so nothing was sent\./);
  assert.equal(a.made().length, 0);
  assert.equal(ollama.notReady({ stateDir: join(w.d, 'ui-state') }).startsWith('No Ollama model'), true);
  writeFileSync(join(w.d, 'ui-state', 'settings.json'), JSON.stringify({ ai: { default: 'ollama', ollamaModel: 'made-up:7b' } }));
  assert.equal(ollama.notReady({ stateDir: join(w.d, 'ui-state') }), '');
  await get(a.port, '/letters');
  await get(a.port, '/expenses');
  assert.equal(calls, 0);
  w.use(null);
  const claudeMissing = await a.post('/people/ask', { text: 'gift ideas' });
  assert.deepEqual([claudeMissing.status, claudeMissing.to], [303, '/people?ask=claude#ask']);
});

// The quick answer must say what the gate says: checked against what Claude really receives for every kind and form.
test('what a task needs before it is built matches what its run asks for', () => {
  const golden = JSON.parse(readFileSync(new URL('./fixtures/claude-golden.json', import.meta.url), 'utf8'));
  const cases = {};
  const walk = (o, name) => {
    if (o && typeof o === 'object' && Array.isArray(o.argv)) { cases[name] = o.argv; return; }
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, k);
  };
  walk(golden, '');
  const params = (name) => {
    if (name === 'letter-read / PDF file') return { upload: 'x.pdf', ext: 'pdf' };
    if (name === 'letter-read / photo') return { upload: 'x.png', ext: 'png' };
    if (name === 'letter-read / text file') return { upload: 'x.txt', ext: 'txt' };
    if (name === 'cv-ingest / PDF file') return { input: { inputId: 'x', file: 'cv-input.pdf' } };
    if (name === 'cv-ingest / text file') return { input: { inputId: 'x', file: 'cv-upload.txt' } };
    if (/^expense-ask \/ (receipt|two receipts)/.test(name)) return { receipts: ['x'] };
    if (name === 'expense-ask / message') return { mode: 'message' };
    return {};
  };
  assert.ok(Object.keys(cases).length > 80);
  for (const [name, argv] of Object.entries(cases)) {
    const kind = name.split(' / ')[0];
    const at = argv.indexOf('--allowedTools');
    const want = at < 0 || RUN_KINDS[kind].pack ? 'text' : argv[at + 1].includes('WebSearch') ? 'web' : 'files'; // Claude's list: a packed kind needs only text
    assert.equal(needFor(kind, params(name), RUN_KINDS[kind]), want, name);
  }
  assert.equal(needFor('cover', {}, RUN_KINDS.cover), 'text');
});

test('Try again after a refusal that sent nothing takes the current choice; a run that started keeps its AI', async () => {
  const w = world();
  const note = (scope, extra = {}) => ({ name: 'letter-ask', lane: 'claude', build: () => ({ program: 'claude', prompt: 'Made-up', scope }), finalize: () => ({}), ...extra });
  const closed = createServer();
  await new Promise((ok) => closed.listen(0, '127.0.0.1', ok));
  const { port } = closed.address();
  await new Promise((ok) => closed.close(ok));
  const script = join(w.f.root, 'ollama-chat.mjs');
  writeFileSync(script, readFileSync(new URL('../src/run/ollama-chat.mjs', import.meta.url), 'utf8').replace('const PORT = 11434;', `const PORT = ${port};`));
  const ollama = createOllama({ script });
  const failing = { ...w.fake, id: 'fake', parseLine: () => [{ type: 'result', ok: false, subtype: 'error', text: 'It broke', usd: null, tokens: null }] };
  const stateDir = join(w.d, 'ui-state');
  const settings = (ai) => { mkdirSync(stateDir, { recursive: true }); writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: ai, ollamaModel: 'made-up:7b' } })); };
  const manager = (scope) => createRuns({ stateDir, jobSearchDir: w.f.jobSearchDir, dataDir: w.d, claudePath: w.fc.path, kinds: { 'letter-ask': note(scope) }, providers: { fake: failing, ollama } });
  for (const [ai, scope, next] of [['fake', 'localReadOnly', 'claude'], ['ollama', 'noTools', 'claude'], ['fake', 'noTools', 'fake']]) {
    const runs = manager(scope);
    settings(ai);
    const end = async (id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
    const first = await end(runs.start('letter-ask', {}).run.id);
    assert.equal(first.status, 'failed', ai);
    settings('claude');
    const again = runs.start('letter-ask', {}, { after: first.id });
    assert.equal(again.run.ai, next, `${ai} ${scope} ${first.error}`);
    await end(again.run.id);
    assert.equal(manager(scope).start('letter-ask', {}, { after: first.id }).run.ai, next, `after a restart: ${ai} ${scope}`);
  }
});

// --- which AI a run that sent nothing holds on to ---
const talkKinds = () => {
  const kind = (name) => ({ name, lane: 'claude', timeoutMs: 20000, finalize: () => ({}),
    build: (p) => (p.broken ? { error: 'Made-up refusal' } : { program: 'claude', prompt: 'Made-up', scope: 'noTools', label: name }) });
  return { assistant: kind('assistant'), 'letter-ask': kind('letter-ask') };
};
const CHAT = '11111111-2222-3333-4444-555555555555';

function talk() {
  const w = world();
  const stateDir = join(w.d, 'ui-state');
  const manager = () => createRuns({ stateDir, jobSearchDir: w.f.jobSearchDir, dataDir: w.d, claudePath: w.fc.path, kinds: talkKinds(), providers: { fake: w.fake, other: { ...w.fake, id: 'other' } } });
  let runs = manager();
  const send = async (kind, params, from) => {
    const { run } = runs.start(kind, params, from);
    await wait(() => !['queued', 'running'].includes(runs.get(run.id).status));
    await new Promise((r) => setTimeout(r, 5)); // runs of one test never share a time
    return runs.get(run.id);
  };
  // the next chat message, as the page sends it: after the newest run of the chat
  const say = (more = {}) => send('assistant', { chatId: CHAT, ...more }, { after: runs.list().filter((r) => r.params.chatId === CHAT).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]?.id });
  return { w, use: w.use, send, say, restart: () => { runs = manager(); }, get: () => runs };
}

for (const [first, second] of [['fake', 'claude'], ['claude', 'fake']]) {
  test(`a chat begun with ${first} stays with it after a refused message, when the choice is ${second}, also after a restart`, async () => {
    const t = talk();
    t.use(first);
    assert.equal((await t.say()).ai, first);
    const refused = await t.say({ broken: true });
    assert.deepEqual([refused.ai, refused.unsent, refused.inherited], [first, true, true]);
    t.use(second);
    assert.equal(t.get().check('assistant', {}, { after: refused.id }).ai.id, first);
    assert.equal((await t.say()).ai, first);
    t.restart();
    assert.equal((await t.say({ broken: true })).ai, first);
    t.restart();
    assert.equal((await t.say()).ai, first);
  });

  test(`"Try again" on a refused follow-up of a ${first} run stays with ${first}, when the choice is ${second}`, async () => {
    const t = talk();
    t.use(first);
    const a = await t.send('letter-ask', {});
    const b = await t.send('letter-ask', { broken: true }, { after: a.id });
    t.use(second);
    const again = await t.send('letter-ask', { broken: true }, { after: b.id });
    assert.equal(again.ai, first);
    t.restart();
    assert.equal((await t.send('letter-ask', {}, { after: again.id })).ai, first);
  });

  test(`a first message refused with ${first} holds nobody: the next one takes ${second}, and a retry of the first follows the chat`, async () => {
    const t = talk();
    t.use(first);
    const refused = await t.say({ broken: true });
    assert.ok(refused.unsent && !refused.inherited);
    t.use(second);
    t.restart();
    assert.equal((await t.say()).ai, second);
    t.use(first);
    assert.equal((await t.send('assistant', { chatId: CHAT }, { after: refused.id })).ai, second);
  });
}

function seed(w, id, kind, more = {}, result) {
  const dir = join(w.d, 'ui-state', 'runs', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'meta.json'), JSON.stringify({ id, kind, lane: 'claude', status: 'done', createdAt: '2026-01-01T00:00:00.000Z', ai: 'claude', params: {}, ...more }));
  if (result) writeFileSync(join(dir, 'result.json'), JSON.stringify(result));
}
const ID = '20260101-000000-abababab';
const closed = (w) => { const p = join(w.d, 'ui-state', 'tasks.json'); return existsSync(p) && readFileSync(p, 'utf8').includes(ID); };

test('a chat begun with Claude is not refused at the confirm page once the choice is a text AI', async () => {
  const w = world();
  w.use('fake');
  seed(w, ID, 'assistant', { params: { chatId: CHAT, message: 'hello' } });
  const a = await app(w, { claude: true });
  const r = await a.post('/career/do/run-start', { kind: 'assistant', message: 'and then?', chatId: CHAT });
  assert.doesNotMatch(r.text, CANNOT);
  assert.equal(r.status, 303, r.text);
});

const RECEIPT = '0f0f0f0f-1111-2222-3333-444444444444.png';
function failedExpense(w, more) {
  seed(w, ID, 'expense-ask', { status: 'failed', params: { text: 'lunch', receipts: [RECEIPT] }, ...more });
  mkdirSync(join(w.d, 'ui-state', 'expense-uploads'), { recursive: true });
  writeFileSync(join(w.d, 'ui-state', 'expense-uploads', RECEIPT), PNG);
  return () => existsSync(join(w.d, 'ui-state', 'expense-uploads', RECEIPT));
}

test('"Try again" on an expense with Claude not set up keeps the receipt and the question, and works later', async () => {
  const w = world();
  const kept = failedExpense(w);
  const none = await app(w);
  const r = await none.post(`/expenses/again/${ID}`);
  assert.deepEqual([r.status, r.to], [303, '/expenses?ask=claude#ask']);
  assert.ok(kept() && !closed(w));
  const ready = await app(w, { claude: true });
  assert.match((await ready.post(`/expenses/again/${ID}`)).to, /^\/expenses\/ask\//);
  assert.ok(kept() && closed(w));
});

test('"Try again" on an expense the chosen AI cannot do keeps the receipt and the question, and works later', async () => {
  const w = world();
  w.use('fake');
  const kept = failedExpense(w, { ai: 'fake', unsent: true });
  const a = await app(w, { claude: true });
  assert.equal((await a.post(`/expenses/again/${ID}`)).status, 400);
  assert.ok(kept() && !closed(w));
  w.use(null);
  assert.match((await a.post(`/expenses/again/${ID}`)).to, /^\/expenses\/ask\//);
  assert.ok(kept());
});

for (const [path, kind, extra] of [['/expenses', 'expense-ask', { receipts: [RECEIPT] }], ['/people', 'people-ask', {}], ['/learn', 'learn-ask', {}]]) {
  test(`an answer to ${kind} with Claude not set up leaves the question open, and a second try works`, async () => {
    const w = world();
    if (extra.receipts) failedExpense(w);
    seed(w, ID, kind, { params: { text: 'made up', ...extra } }, { ask: 'Which day?', choices: [] });
    const none = await app(w);
    const r = await none.post(`${path}/answer/${ID}`, { answer: 'Monday' });
    assert.match(r.to, /ask=claude/, r.text);
    assert.ok(!closed(w));
    if (extra.receipts) assert.ok(existsSync(join(w.d, 'ui-state', 'expense-uploads', RECEIPT)));
    const ready = await app(w, { claude: true });
    assert.match((await ready.post(`${path}/answer/${ID}`, { answer: 'Monday' })).to, /\/ask\/2/);
    assert.ok(closed(w));
  });
}

test('a CV file whose run is refused leaves no copy of its text on disk', async () => {
  const w = world();
  w.use('fake');
  writeFileSync(join(w.d, 'ui-state', 'settings.json'), JSON.stringify({ ai: { default: 'nobody' } }));
  const a = await app(w, { claude: true });
  const fd = new FormData();
  fd.set('file', new Blob(['Made-up CV\n\nExperience: made up.\n'.repeat(5)]), 'cv.txt');
  const r = await a.post('/career/do/cv-upload', fd);
  assert.equal(r.status, 400, r.text);
  const inputs = join(w.d, 'ui-state', 'inputs');
  assert.deepEqual(existsSync(inputs) ? readdirSync(inputs, { recursive: true }).filter((n) => String(n).endsWith('.txt')) : [], []);
});

// --- one mark on the kind says it packs its files ---
test('a kind carries the pack mark exactly when it hands a list of files to the packer', () => {
  const dir = new URL('../src/run/run-kinds/', import.meta.url);
  const packing = readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== 'index.mjs').filter((f) => /\bwithPack\(env/.test(readFileSync(new URL(f, dir), 'utf8'))).map((f) => f.slice(0, -4));
  const marked = Object.values(RUN_KINDS).filter((k) => k.pack).map((k) => k.name);
  assert.equal(packing.length, 11);
  assert.equal(marked.length, 11, marked.join(', '));
  for (const [name, def] of Object.entries(RUN_KINDS)) assert.equal(needFor(name, {}, def) === 'text' && !!def.pack, !!def.pack, name);
});
