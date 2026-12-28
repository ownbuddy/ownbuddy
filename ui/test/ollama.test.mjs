// Ollama called directly: a copy of the real script in the temp folder, with only the port changed to a fake local server.
// Run through the real runs manager. Made-up text only; the real Ollama is never asked.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { startApp, get } from './helpers.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createOllama, provider } from '../src/run/providers/ollama.mjs';
import { REGISTRY } from '../src/run/providers/index.mjs';
import { cleanUp } from './clean-up.mjs';

const MODEL = 'made-up:7b';
const PROMPT = 'Made-up letter: Sehr geehrte Damen und Herren, bitte zahlen Sie nichts.';
const SOURCE = readFileSync(new URL('../src/run/ollama-chat.mjs', import.meta.url), 'utf8');
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

const DONE = { done: true, done_reason: 'stop', prompt_eval_count: 40, eval_count: 9 };
const WHOLE = [{ message: { content: '', thinking: 'SECRET-THOUGHT' } }, { message: { content: 'Nothing to ' } }, { message: { content: 'pay.' } }, DONE];

// What /api/show answers for a downloaded model.
const shown = (context = 262144, more = {}) => ({ details: { family: 'made' }, model_info: { 'general.architecture': 'made', 'made.context_length': context }, capabilities: ['completion', 'thinking'], ...more });

// A fake Ollama. show/chat: { status, body } or { lines, hang, headers }. It records every request and every dropped connection.
async function fakeOllama(answers = {}) {
  const fake = { seen: [], dropped: 0, version: { body: { version: '0.40.25' } }, show: { body: shown() }, chat: { lines: WHOLE }, ...answers };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      fake.seen.push({ path: req.url, method: req.method, host: req.headers.host, body: JSON.parse(body || 'null') });
      const a = { '/api/version': fake.version, '/api/show': fake.show }[req.url] ?? fake.chat;
      res.writeHead(a.status ?? 200, a.headers);
      for (const l of a.lines ?? []) res.write(`${JSON.stringify(l)}\n`);
      if (a.raw) res.write(a.raw); // not JSON
      if (a.hang) { res.on('close', () => { fake.dropped += 1; }); return; }
      res.end(a.body === undefined ? undefined : JSON.stringify(a.body));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  cleanups.push(() => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }));
  fake.port = server.address().port;
  fake.paths = () => fake.seen.map((s) => s.path);
  return fake;
}

function copyScript(dir, port) {
  assert.equal(SOURCE.split('const PORT = 11434;').length, 2);
  const path = join(dir, 'ollama-chat.mjs');
  writeFileSync(path, SOURCE.replace('const PORT = 11434;', `const PORT = ${port};`));
  return path;
}

const kind = (scope = 'noTools', prompt = PROMPT) => ({ name: 'letter-ask', lane: 'claude', timeoutMs: 20000, build: () => ({ program: 'claude', prompt, scope }), finalize: () => ({}) });

function setup(port, { model = MODEL, scope, prompt, ...opts } = {}) {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const stateDir = join(f.dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: 'ollama', ...(model === null ? {} : { ollamaModel: model }) } }));
  const ollama = createOllama({ script: copyScript(f.root, port) });
  const make = () => createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: { 'letter-ask': kind(scope, prompt) }, providers: { ollama }, killGraceMs: 200, ...opts });
  return { f, stateDir, make, runs: make() };
}

const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const end = async (runs, id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
const go = async (runs) => { const s = runs.start('letter-ask', {}); assert.equal(s.ok, true, s.error); return end(runs, s.run.id); };

test('a whole answer: one chat request to this Mac, no tools, its own size limit, no thinking in anything kept', async () => {
  const o = await fakeOllama();
  const { runs } = setup(o.port);
  const r = await go(runs);
  assert.deepEqual([r.status, r.ai, r.cli, r.output, r.cost], ['done', 'ollama', 'ollama', 'Nothing to pay.', { tokens: 49, usd: null }]);
  assert.deepEqual(o.seen.map((s) => [s.method, s.path, s.host]), [['GET', '/api/version', `127.0.0.1:${o.port}`], ['POST', '/api/show', `127.0.0.1:${o.port}`], ['POST', '/api/chat', `127.0.0.1:${o.port}`]]);
  assert.deepEqual([o.seen[0].body, o.seen[1].body], [null, { model: `${MODEL}:local` }]);
  assert.deepEqual(o.seen[2].body, { model: `${MODEL}:local`, messages: [{ role: 'user', content: PROMPT }], stream: true, truncate: false, shift: false, options: { num_ctx: 32768 } });
  assert.deepEqual(runs.events(r.id).map((e) => e.type), ['step', 'step', 'step', 'text', 'result']);
  assert.deepEqual(runs.files(r.id), ['events.ndjson', 'meta.json', 'output.md', 'prompt.txt']);
  for (const name of runs.files(r.id)) assert.doesNotMatch(runs.readFile(r.id, name), /SECRET-THOUGHT/);
});

test('the adapter: text only, the model as the one argument, the prompt on stdin, an empty environment', () => {
  const { stateDir } = setup(1);
  assert.deepEqual([provider.id, provider.can, Object.hasOwn(REGISTRY, 'ollama'), Object.hasOwn(REGISTRY, 'claude')], ['ollama', ['text'], true, true]);
  const plan = provider.plan({ prompt: PROMPT }, { stateDir });
  assert.deepEqual([plan.argv, plan.env, plan.stdin], [[MODEL], {}, PROMPT]);
});

test('a task that needs files or the web is never started', async () => {
  const o = await fakeOllama();
  for (const scope of ['localReadOnly', 'networkReadOnly']) {
    const r = await go(setup(o.port, { scope }).runs);
    assert.match(r.error, /^Ollama cannot do this task/);
  }
  assert.equal(o.seen.length, 0);
});

test('no model, or a setting that is not a model name: nothing is asked', async () => {
  const o = await fakeOllama();
  for (const model of [null, '', '--flag', 'two words', 'x'.repeat(300)]) {
    const r = await go(setup(o.port, { model }).runs);
    assert.deepEqual([r.status, r.error.startsWith('No Ollama model is chosen')], ['failed', true], String(model));
  }
  assert.equal(o.seen.length, 0);
});

test('not downloaded, and Ollama not open, each say so', async () => {
  const o = await fakeOllama({ show: { status: 404, body: { error: 'model not found' } } });
  assert.match((await go(setup(o.port).runs)).error, /^The model "made-up:7b" is not downloaded on this computer, so nothing was sent\./);
  assert.deepEqual(o.paths(), ['/api/version', '/api/show']);
  const closed = createServer();
  await new Promise((ok) => closed.listen(0, '127.0.0.1', ok));
  const { port } = closed.address();
  await new Promise((ok) => closed.close(ok));
  assert.match((await go(setup(port).runs)).error, /^Ollama is not open, so nothing was sent\./);
});

test('a cloud model is refused before the text is sent, and it is checked again before every run', async () => {
  const o = await fakeOllama();
  for (const model of ['made-up:cloud', 'made-up:120b-cloud']) assert.match((await go(setup(o.port, { model }).runs)).error, /runs on Ollama's computers/);
  assert.equal(o.seen.length, 0);
  const { runs } = setup(o.port);
  assert.equal((await go(runs)).status, 'done');
  for (const body of [shown(4096, { remote_host: 'somewhere' }), shown(4096, { remote_model: 'big' })]) {
    o.seen.length = 0;
    o.show = { body };
    assert.match((await go(runs)).error, /runs on Ollama's computers, not on this computer, so nothing was sent/);
    assert.deepEqual(o.paths(), ['/api/version', '/api/show']);
  }
  o.show = { body: shown() };
  o.chat = { lines: [{ remote_model: 'big', message: { content: 'x' } }, DONE] };
  assert.match((await go(runs)).error, /so the answer was thrown away/);
});

test('anything that is not a whole answer is a failure, and nothing of it is kept', async () => {
  const text = { message: { content: 'Half an ans' } };
  const cases = [
    [{ status: 400, body: { error: 'input length exceeds the context length' } }, /^This is too long for Ollama/],
    [{ lines: [text, { error: 'the input is too long' }] }, /^This is too long for Ollama/],
    [{ lines: [text, { ...DONE, prompt_eval_count: 32761 }] }, /^This is too long for Ollama/], // Ollama ignored the limit
    [{ lines: [text, { ...DONE, done_reason: 'length' }] }, /^Ollama ran out of room/],
    [{ lines: [text] }, /^Ollama stopped before the answer was finished/],
    [{ lines: [text, { done: true, done_reason: 'stop' }] }, /^Ollama stopped before the answer was finished/],
    [{ lines: [text, { ...DONE, done_reason: 'unload' }] }, /^Ollama stopped before the answer was finished/],
    [{ lines: [{ message: { content: '', thinking: 'only thoughts' } }, DONE] }, /^Ollama gave no answer/],
    [{ lines: [{ message: { content: '<think>never closed' } }, DONE] }, /^Ollama gave no answer/],
    [{ status: 500, body: { error: 'boom' } }, /^Ollama could not answer/],
  ];
  for (const [chat, sentence] of cases) {
    const o = await fakeOllama({ chat });
    const { runs } = setup(o.port);
    const r = await go(runs);
    assert.equal(r.status, 'failed', JSON.stringify(chat));
    assert.match(r.error, sentence, JSON.stringify(chat));
    assert.equal(runs.readFile(r.id, 'output.md'), null);
    assert.equal(runs.events(r.id).some((e) => e.type === 'text'), false);
  }
});

test('thinking written into the answer between think marks is taken out', async () => {
  for (const content of ['<think>SECRET-THOUGHT</think>\n\nNothing to pay.', 'SECRET-THOUGHT</think>Nothing to pay.']) {
    const o = await fakeOllama({ chat: { lines: [{ message: { content } }, DONE] } });
    assert.equal((await go(setup(o.port).runs)).output, 'Nothing to pay.');
  }
});

test('a redirect is not followed', async () => {
  const other = await fakeOllama();
  const location = `http://127.0.0.1:${other.port}/api/chat`;
  for (const answers of [{ show: { status: 307, headers: { location } } }, { chat: { status: 307, headers: { location } } }]) {
    const o = await fakeOllama(answers);
    assert.match((await go(setup(o.port).runs)).error, /^Ollama could not answer/);
  }
  assert.equal(other.seen.length, 0);
});

const HANG = { chat: { lines: [{ message: { content: 'Still wri' } }], hang: true } };
const asking = (o) => wait(() => o.paths().includes('/api/chat'));

test('cancel drops the connection, so Ollama stops', async () => {
  const o = await fakeOllama(HANG);
  const { runs } = setup(o.port);
  const { run } = runs.start('letter-ask', {});
  await asking(o);
  assert.equal(runs.cancel(run.id).ok, true);
  await wait(() => o.dropped === 1);
  assert.equal(runs.get(run.id).status, 'cancelled');
});

test('the time limit stops it, and a server stop leaves it interrupted', async () => {
  const o = await fakeOllama(HANG);
  const slow = await go(setup(o.port, { timeoutMs: 1500 }).runs);
  assert.deepEqual([slow.status, slow.error], ['failed', 'The run took too long and was stopped.']);
  await wait(() => o.dropped === 1);
  o.seen.length = 0;
  const { runs, make } = setup(o.port);
  const { run } = runs.start('letter-ask', {});
  await asking(o);
  const restarted = make();
  assert.deepEqual([restarted.get(run.id).status, restarted.get(run.id).ai, restarted.hint(run.id).kind], ['interrupted', 'ollama', 'interrupted']);
  runs.shutdown();
  await wait(() => o.dropped === 2);
});

test('the real app: Ollama only by the saved choice and with a form that named it, never by a request, and nothing without a model', async () => {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const fc = makeFakeClaude(f.root);
  const stateDir = join(f.dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(join(f.root, 'job-search'), { recursive: true });
  const settings = join(stateDir, 'settings.json');
  const TOKEN = 'a'.repeat(64);
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, csrfToken: TOKEN, claudeReady: () => true, runsOptions: { claudePath: fc.path } });
  cleanups.push(() => app.close());
  const ask = async (extra = '') => {
    const origin = `http://127.0.0.1:${app.port}`;
    const res = await fetch(`${origin}/people/ask`, { method: 'POST', redirect: 'manual', body: `csrf=${TOKEN}&text=gift+ideas${extra}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, Origin: origin } });
    return { status: res.status, location: res.headers.get('location'), body: await res.text() };
  };
  writeFileSync(settings, JSON.stringify({ ai: { areas: { people: 'ollama' } } })); // no model, so the real Ollama is never asked
  const old = await ask(); // the form named Claude
  assert.deepEqual([old.status, old.body.includes('This task now goes to Ollama.')], [409, true]);
  const none = await ask('&named-ai=ollama');
  assert.equal(none.status, 400);
  assert.match(none.body, /No Ollama model is chosen, so nothing was sent\./);
  assert.equal(fc.calls().length, 0);
  rmSync(settings);
  const named = await ask('&ai=ollama');
  assert.equal(named.status, 303);
  await wait(() => fc.calls().length === 1);
  const id = named.location.split('/').pop();
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'runs', id, 'meta.json'), 'utf8')).ai, 'claude');
  await get(app.port, `/people/ask/${id}`);

  // an AI saved with an earlier job or list reaches the manager the app builds (no providers): the guard of the tests stops the real script
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds: { 'letter-ask': kind() } });
  const s = runs.start('letter-ask', {}, { ai: 'ollama' });
  assert.match((await end(runs, s.run.id)).error, /^Refusing to run a program outside the temp folder/);
  assert.equal(fc.calls().length, 1);
});

// Made-up text without repeats, about 6000 characters: a real model reads about 1400 tokens of it.
const LONG = Array.from({ length: 90 }, (_, i) => `Item ${i}: the made-up garden club met on day ${i * 7} to talk about plant number ${i * 13}.`).join('\n');
const reads = (count, evals = 9) => ({ lines: [{ message: { content: 'Fine.' } }, { ...DONE, prompt_eval_count: count, eval_count: evals }] });
const outcome = async (answers, opts) => { const o = await fakeOllama(answers); const x = setup(o.port, opts); return { o, runs: x.runs, r: await go(x.runs) }; };

test('the limit is the smaller of the model\'s own context length and ours, when asking and when checking', async () => {
  for (const [context, limit] of [[2048, 2048], [262144, 32768]]) {
    const show = { body: shown(context) };
    const fits = await outcome({ show, chat: reads(limit - 100, 100) });
    assert.deepEqual([fits.r.status, fits.o.seen[2].body.options], ['done', { num_ctx: limit }]);
    assert.match((await outcome({ show, chat: reads(limit - 100, 101) })).r.error, /^This is too long for Ollama/);
  }
});

test('a count far too small for the text means Ollama cut it: refused', async () => {
  const cut = await outcome({ chat: reads(300) }, { prompt: LONG });
  assert.match(cut.r.error ?? '', /^Ollama read only part of the text, so nothing was kept\./);
  assert.equal(cut.runs.readFile(cut.r.id, 'output.md'), null);
  assert.equal((await outcome({ chat: reads(1400) }, { prompt: LONG })).r.status, 'done');
});

test('honest text that packs into few tokens is not refused: runs, padding, rules and leaders', async () => {
  // counts as measured on the real model (rounded down), so none of these may be called cut
  for (const [prompt, count] of [[`A${' '.repeat(20000)}B`, 12], [`A${'\n'.repeat(20000)}B`, 12], ['-'.repeat(20000), 320], ['-+'.repeat(5000), 640],
    [('name' + ' '.repeat(120) + '|\n').repeat(100), 500], [`A${' \n\t \r\n'.repeat(2000)}B`, 12], ['internationalization responsibilities '.repeat(300), 900]]) {
    assert.equal((await outcome({ chat: reads(count) }, { prompt })).r.status, 'done', JSON.stringify(prompt.slice(0, 30)));
  }
});

test('a model description without the expected fields is refused before the text is sent', async () => {
  const bodies = [{}, [], shown(0), shown('4096'), shown(4096, { details: undefined }), shown(4096, { model_info: undefined }),
    shown(4096, { capabilities: undefined }), shown(4096, { details: [] }), shown(4096, { model_info: {} })];
  for (const body of bodies) {
    const { o, r } = await outcome({ show: { body } });
    assert.match(r.error ?? '', /^Ollama did not describe the model as Ownbuddy expects, so nothing was sent\./, JSON.stringify(body));
    assert.deepEqual(o.paths(), ['/api/version', '/api/show'], JSON.stringify(body));
  }
});

test('a think mark inside a real answer stays; thinking is cut at the first closing mark only', async () => {
  const said = (content, thinking) => ({ chat: { lines: [{ message: { content: '', thinking } }, { message: { content } }, DONE] } });
  const whole = 'Write </think> to close the mark.';
  assert.equal((await outcome(said(whole, 'thought'))).r.output, whole);
  assert.equal((await outcome(said(`<think>thought</think>${whole}`))).r.output, whole);
  assert.equal((await outcome(said(`thought</think>${whole}`))).r.output, whole);
});

test('Ollama\'s own error text is never written down: it can repeat the text that was sent', async () => {
  for (const [chat, note] of [[{ status: 400, body: { error: `input too long: ${PROMPT}` } }, /status 400, type too-long/],
    [{ lines: [{ error: `bad message: ${PROMPT}` }] }, /status 200, type other/], [{ raw: `${PROMPT}\n` }, /SyntaxError/]]) {
    const { runs, r } = await outcome({ chat });
    assert.equal(r.status, 'failed');
    const stderr = runs.events(r.id).filter((e) => e.type === 'stderr').map((e) => e.text).join('');
    assert.match(stderr, note);
    for (const name of ['events.ndjson', 'meta.json']) assert.doesNotMatch(runs.readFile(r.id, name), /Sehr|zahlen/);
  }
});

test('content that is not text, anything after the end, and tool calls are all failures', async () => {
  const good = { message: { content: 'Fine.' } };
  for (const chat of [
    { lines: [{ message: { content: 42 } }, DONE] },
    { lines: [{ message: { content: { text: 'x' } } }, good, DONE] },
    { lines: [good, DONE, { message: { content: ' More.' } }] },
    { lines: [good, DONE, DONE] },
    { lines: [good, DONE], body: { message: { content: 'no newline' } } },
    { lines: [{ message: { content: 'Fine.', tool_calls: [{ function: { name: 'read_file' } }] } }, DONE] },
  ]) {
    const { runs, r } = await outcome({ chat });
    assert.match(r.error ?? '', /^Ollama sent an answer that Ownbuddy could not read, so nothing was kept\./, JSON.stringify(chat));
    assert.equal(runs.readFile(r.id, 'output.md'), null);
  }
});

// A made-up dense table: a real model needs about one token for every 2 characters, and nothing in it squeezes out.
const table = (chars) => Array.from({ length: 2000 }, (_, i) => `|${i}|${(i * 37) % 997}.${i % 89}|`).join('\n').slice(0, chars);

test('text that cannot fit is refused before it is sent, and says so', async () => {
  const show = { body: shown(2048) };
  const long = await outcome({ show, chat: reads(2000, 1) }, { prompt: table(10500) });
  assert.equal(long.r.error, 'This is too long for Ollama to read in one go, so nothing was sent. Try again with a shorter text.');
  assert.deepEqual(long.o.paths(), ['/api/version', '/api/show']);
  // under 5 characters for each token of the limit it is sent, and padding does not count
  for (const prompt of [table(10000), `A${' '.repeat(30000)}B`]) assert.equal((await outcome({ show, chat: reads(1500) }, { prompt })).r.status, 'done');
});

test('a prompt count at or just under the limit means dense text was cut to fit: refused', async () => {
  const show = { body: shown(2048) };
  const dense = { prompt: table(8000) }; // fits the estimate, but is about 4000 tokens for a real model
  for (const read of [2048, 2047, 2044, 2017]) {
    const { runs, r } = await outcome({ show, chat: reads(read, 1) }, dense);
    assert.match(r.error ?? '', /^This is too long for Ollama to read in one go, so there is no answer\./, String(read));
    assert.equal(runs.readFile(r.id, 'output.md'), null);
  }
  assert.equal((await outcome({ show, chat: reads(2016, 1) }, dense)).r.status, 'done');
});

test('the model is asked for as ":local", once, so Ollama itself refuses one that runs elsewhere; people see the plain name', async () => {
  for (const model of [MODEL, `${MODEL}:local`]) {
    const { o, r, runs } = await outcome({}, { model });
    assert.deepEqual([r.status, o.seen[1].body.model, o.seen[2].body.model], ['done', `${MODEL}:local`, `${MODEL}:local`]);
    assert.equal(runs.events(r.id)[0].label, `Asking ${MODEL} through Ollama`);
  }
  const gone = await outcome({ show: { status: 404, body: {} } }, { model: `${MODEL}:local` });
  assert.match(gone.r.error, /^The model "made-up:7b" is not downloaded/);
  assert.match((await outcome({}, { model: 'made-up:cloud:local' })).r.error, /runs on Ollama's computers/);
});

test('an Ollama older than 0.18.0, or with no readable version, gets nothing', async () => {
  const versions = [{ body: { version: '0.17.9' } }, { body: { version: '0.6.0' } }, { body: { version: 'new' } }, { body: { version: 18 } }, { body: {} }, { raw: 'not json' },
    { status: 404, body: { version: '0.40.0' } }, { status: 307, headers: { location: '/api/show' } }];
  for (const version of versions) {
    const { o, r } = await outcome({ version });
    assert.equal(r.error, 'Ollama needs an update before Ownbuddy can use it, so nothing was sent. Update the Ollama app, then try again.', JSON.stringify(version));
    assert.deepEqual(o.paths(), ['/api/version'], JSON.stringify(version));
  }
  for (const version of ['0.18.0', '0.18.0-rc1', '1.0.0']) assert.equal((await outcome({ version: { body: { version } } })).r.status, 'done', version);
});

test('an answer count that is negative or not a whole number is refused', async () => {
  for (const count of [-1, -40, 2.5, '9', null]) {
    const { r, runs } = await outcome({ chat: reads(40, count) });
    assert.match(r.error ?? '', /^Ollama sent an answer that Ownbuddy could not read/, String(count));
    assert.equal(runs.readFile(r.id, 'output.md'), null);
  }
});

test('a table of digits is refused at once for a Qwen model, which reads each digit on its own; other text is not', async () => {
  const digits = Array.from({ length: 33000 }, (_, i) => (i * 7919) % 10).join('').replace(/(.{5})/g, '$1 ');
  const qwen = { body: shown(262144, { details: { family: 'qwen35moe' } }) };
  const { o, r } = await outcome({ show: qwen }, { prompt: digits });
  assert.match(r.error, /^This is too long for Ollama to read in one go, so nothing was sent\./);
  assert.equal(o.paths().includes('/api/chat'), false);
  assert.equal((await outcome({ show: qwen, ...{ chat: reads(1400) } }, { prompt: LONG })).r.status, 'done');
});
