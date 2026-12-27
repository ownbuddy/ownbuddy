// Set up Ollama, its choice in Settings and what a person meets when it fails, through the real server. Ollama is a small
// made-up server on this computer, asked by a copy of the real script. The real Ollama is never asked.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createOllama } from '../src/run/providers/ollama.mjs';
import { registryFor } from '../src/run/providers/index.mjs';
import { CHECK_PROMPT, WRONG } from '../src/run/run-kinds/ollama-check.mjs';
import { withoutItalics } from '../src/run/run-kinds/shared.mjs';
import { modelsOf, suggestion, tooBig } from '../src/data/ollama-state.mjs';
import { sizeOf } from '../src/pages/settings-ollama.mjs';
import { buildChecklist } from '../src/data/getting-ready.mjs';
import { chosenAis } from '../src/data/codex-state.mjs';
import { pageType } from '../src/page-type.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'f'.repeat(64);
const PARTS = ['learn', 'notes', 'letters', 'reminders', 'expenses', 'people'];
const GOOD = '{"amount":"84.20","date":"2027-01-15"}';
const MODELS = [{ name: 'made-up:9b', size: 6.6e8 }, { name: 'made-up:1b', size: 8e7 }]; // small, so both fit any computer the tests run on
const SCRIPT = readFileSync(new URL('../src/run/ollama-chat.mjs', import.meta.url), 'utf8');
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

function post(port, path, fields = {}, token = TOKEN, form = null) {
  return new Promise((ok, fail) => {
    const b = form ?? new URLSearchParams({ csrf: token, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': form ? 'multipart/form-data; boundary=XX' : 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

const letter = (port, text, file) => post(port, '/letters/upload', {}, TOKEN, `--XX\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${TOKEN}\r\n--XX\r\nContent-Disposition: form-data; name="named-ai"\r\n\r\nollama\r\n--XX\r\nContent-Disposition: form-data; name="text"\r\n\r\n${text}\r\n--XX\r\nContent-Disposition: form-data; name="file"; filename="${file}"\r\n\r\n${file && '%PDF-1.4'}\r\n--XX--\r\n`);

// said: what the model answers. tags: what is downloaded. hold: the answer waits for release().
async function fakeOllama(more = {}) {
  const fake = { seen: [], version: '0.40.26', tags: MODELS, said: GOOD, hold: false, waiting: [], ...more };
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      fake.seen.push({ path: req.url, method: req.method, body: JSON.parse(body || 'null') });
      const say = (v) => res.end(JSON.stringify(v));
      if (req.url === '/api/version') return say({ version: fake.version });
      if (req.url === '/api/tags') return say({ models: fake.tags });
      if (req.url === '/api/show') return say({ details: { family: 'made' }, model_info: { 'general.architecture': 'made', 'made.context_length': 262144 }, capabilities: ['completion'] });
      const answer = () => res.end(`${JSON.stringify({ message: { content: fake.said } })}\n${JSON.stringify({ done: true, done_reason: 'stop', prompt_eval_count: 400, eval_count: 9 })}\n`);
      if (fake.hold) fake.waiting.push(answer); else answer();
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  fake.port = server.address().port;
  fake.close = () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); });
  fake.release = () => { fake.hold = false; for (const f of fake.waiting.splice(0)) f(); };
  cleanups.push(fake.close);
  return fake;
}

async function setup({ ollama = {}, settings } = {}) {
  const f = makeFakeRoot();
  const o = await fakeOllama(ollama);
  assert.equal(SCRIPT.split('const PORT = 11434;').length, 2);
  const script = join(f.root, 'ollama-chat.mjs');
  writeFileSync(script, SCRIPT.replace('const PORT = 11434;', `const PORT = ${o.port};`));
  const stateDir = join(f.dataDir, 'ui-state');
  const file = join(stateDir, 'settings.json');
  const keep = (value) => { mkdirSync(stateDir, { recursive: true }); writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  if (settings) keep(settings);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: join(f.root, 'no-claude'), registry: registryFor('linux'), providers: { ollama: createOllama({ script }) } } });
  cleanups.push(async () => { await app.close(); rmSync(f.root, { recursive: true, force: true }); });
  const page = async (path = '/settings/ollama') => (await get(app.port, path)).body;
  const until = async (words, path) => {
    const t = Date.now();
    for (;;) {
      const body = await page(path);
      if (body.includes(words)) return body;
      if (Date.now() - t > 10000) throw new Error(`not on ${path}: ${words}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const settled = async () => { const t = Date.now(); while ((await page()).includes('http-equiv="refresh"')) { if (Date.now() - t > 10000) throw new Error('did not end'); await new Promise((r) => setTimeout(r, 40)); } return page(); };
  const act = (name, fields, token) => post(app.port, `/career/do/${name}`, fields, token);
  const look = async () => { const r = await act('ollama-look'); assert.deepEqual([r.status, r.headers.location], [303, '/settings/ollama'], r.body); return settled(); };
  const check = async (model = 'made-up:9b') => { const r = await act('ollama-check', { model }); assert.deepEqual([r.status, r.headers.location], [303, '/settings/ollama'], r.body); return settled(); };
  const card = async (path = '/settings') => /<section class="gr-settings" id="ai">.*?<\/section>/s.exec(await page(path))[0];
  const save = (fields, was = 'claude') => act('ai-set', { ...Object.fromEntries(PARTS.map((p) => [`part-${p}`, was])), ...fields });
  return { f, o, app, page, until, settled, act, look, check, card, save, keep, file, settings: () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) };
}

test('from nothing to a chosen AI: look, test, choose, and drawing the pages never asks Ollama', async () => {
  const s = await setup();
  let card = await s.card();
  assert.match(card, /<strong>Ollama<\/strong> <span class="badge badge-warn">Beta<\/span> <span class="badge badge-neutral">Not set up<\/span>/);
  assert.match(card, /href="\/settings\/ollama">Set up Ollama<\/a>/);
  assert.doesNotMatch(card, /ai-set/);
  let page = await s.page();
  for (const words of ['Good to know first', 'You need no account and no paid plan.', 'What you write goes only to Ollama on this computer.', 'Check amounts and dates', 'Look for Ollama</button>', 'This step opens when Ownbuddy has found Ollama.']) assert.ok(page.includes(words), words);
  assert.equal((await s.save({ ai: 'ollama' })).status, 409);
  assert.deepEqual([s.o.seen, s.settings().ai], [[], undefined]);

  page = await s.look();
  assert.deepEqual(s.o.seen.map((x) => [x.method, x.path, x.body]), [['GET', '/api/version', null], ['GET', '/api/tags', null]]);
  assert.match(page, /Ownbuddy found Ollama on this computer\./);
  assert.match(page, /value="made-up:1b">.*80 MB.*value="made-up:9b" checked>.*660 MB/s); // the smallest first, the biggest that fits is picked
  assert.equal((await s.save({ ai: 'ollama' })).status, 409); // found is not tested

  s.o.seen.length = 0;
  page = await s.check();
  assert.equal(s.o.seen.at(-1).body.messages[0].content, CHECK_PROMPT);
  assert.match(page, /<strong>made-up:9b<\/strong> passed the test\./);
  assert.match(page, /href="\/settings#ai">Choose what Ollama does<\/a>/);

  s.o.seen.length = 0;
  card = await s.card();
  for (const words of ['Ollama, and Claude for Job hunt', 'Their text goes only to Ollama on this computer.', 'Model: made-up:9b.', '>Ready</span>', 'Ollama has to be open while it works.', 'value="claude" checked']) assert.ok(card.includes(words), words);
  assert.doesNotMatch(card, /value="codex"|OpenAI:/); // no Codex on this system
  assert.equal((await s.save({ ai: 'ollama' })).status, 303);
  assert.deepEqual(s.settings().ai, { default: 'claude', areas: Object.fromEntries(PARTS.map((p) => [p, 'ollama'])), ollamaModel: 'made-up:9b' });
  assert.match(await s.page('/settings?saved=ai'), /Saved\. Ollama now does everything except Job hunt\./);
  assert.match(await s.card(), /value="ollama" checked/);
  assert.equal((await s.save({ ai: 'parts', 'part-notes': 'claude' }, 'ollama')).status, 303);
  assert.match(await s.page('/settings?saved=ai'), /Saved\. Ollama now does: Study notes, Documents, Reminders, Expenses, Friends &amp; family\. Claude does the rest\./);
  assert.equal((await s.save({ ai: 'claude' }, 'ollama')).status, 303);
  assert.equal(s.settings().ai, undefined);
  assert.match(await s.page('/settings?saved=ai'), /Claude does everything again\. Old answers from another AI keep its name\./);
  assert.deepEqual(s.o.seen, []);
});

test('what a look can find, each with its own words and the way on', async () => {
  for (const [name, ollama, want, not] of [
    ['too old', { version: '0.9.1' }, ['too old for Ownbuddy', 'Look again</button>'], /ollama-check/],
    ['no model', { tags: [] }, ['There is no model on this computer yet', '<code>ollama pull qwen3'], /ollama-check/],
    ['only a cloud model', { tags: [{ name: 'big:120b-cloud', size: 400 }, { name: 'far:1b', size: 400, remote_host: 'x' }] }, ['There is no model on this computer yet'], /120b|far:1b/],
  ]) {
    const page = await (await setup({ ollama })).look();
    for (const w of want) assert.ok(page.includes(w), `${name}: ${w}`);
    assert.doesNotMatch(page, not, name);
  }
  const s = await setup();
  await s.o.close();
  assert.match(await s.look(), /Ollama is not open on this computer\. Open Ollama, then look again\./);
});

test('a model that gets the test bill wrong is not used; one that passed before stays', async () => {
  const s = await setup();
  await s.look();
  s.o.said = '{"amount":"310.00","date":"2027-01-15"}';
  let page = await s.check('made-up:1b');
  assert.ok(page.includes(WRONG));
  assert.match(page, /<strong>made-up:1b<\/strong> did not pass the test\./);
  assert.match(await s.card(), /Needs a look/);
  assert.equal((await s.save({ ai: 'ollama' })).status, 409);
  s.o.said = GOOD;
  await s.check('made-up:9b');
  await s.save({ ai: 'ollama' });
  s.o.said = 'ready';
  await s.check('made-up:1b');
  assert.deepEqual([s.settings().ollama.model, s.settings().ai.ollamaModel], ['made-up:9b', 'made-up:9b']);
  s.o.said = GOOD;
  await s.check('made-up:1b'); // passed: in use from now on, also for the parts that Ollama does already
  assert.deepEqual([s.settings().ollama.model, s.settings().ai.ollamaModel], ['made-up:1b', 'made-up:1b']);
});

test('a model that was removed later: the page and Settings say so, and the saved choice stays', async () => {
  const s = await setup();
  await s.look();
  await s.check();
  await s.save({ ai: 'ollama' });
  s.o.tags = [MODELS[1]];
  const page = await s.look();
  assert.doesNotMatch(page, /passed the test|Choose what Ollama does/);
  assert.match(page, /<strong>made-up:9b<\/strong> is not on this computer any more\. Choose and test another model/);
  assert.match(await s.card(), /The model made-up:9b is not on this computer any more\./);
  assert.match(await s.card(), /Needs a look/);
  assert.equal(s.settings().ai.ollamaModel, 'made-up:9b');
  assert.equal((await s.save({ ai: 'claude' }, 'ollama')).status, 303);
});

test('italic stars go, sums and lists stay; a slow model gets 15 minutes, the test its own limit', () => {
  assert.equal(withoutItalics('The *Jahresabrechnung* is **due**.\n* one\n* two'), 'The Jahresabrechnung is **due**.\n* one\n* two');
  for (const same of ['Total: 3 * 25.00 * 2 = 150', '**bold**', '* a *', '2*3*4']) assert.equal(withoutItalics(same), same);
  const { timeLimit } = createOllama();
  assert.deepEqual([timeLimit('letter-read'), timeLimit('ollama-check'), timeLimit('ollama-look')], [900000, undefined, undefined]);
});

test('tested and chosen but never used, then a damaged settings file: nothing goes to Claude', async () => {
  const s = await setup();
  await s.look();
  await s.check();
  await s.save({ ai: 'ollama' });
  for (const text of ['', ' \n', '{"claudeLanes": 1,']) {
    s.keep(text);
    assert.match(await s.page('/settings'), /it sends nothing to any AI/, JSON.stringify(text));
  }
});

test('while it tests: the page says so, and a second press starts no second test', async () => {
  const s = await setup();
  await s.look();
  s.o.hold = true;
  await s.act('ollama-check', { model: 'made-up:9b' });
  await s.act('ollama-check', { model: 'made-up:1b' });
  const page = await s.until('Ownbuddy is testing the model with a small made-up bill.', '/settings/ollama');
  assert.match(page, /http-equiv="refresh"/);
  assert.doesNotMatch(page, /ollama-check|ollama-look/);
  const t = Date.now();
  while (!s.o.waiting.length && Date.now() - t < 8000) await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.o.seen.filter((x) => x.path === '/api/chat').length, 1);
  const stop = await post(s.app.port, /action="(\/tasks\/cancel\/[^"]+)"/.exec(page)[1], { stay: '1' });
  assert.deepEqual([stop.status, stop.headers.location], [303, '/settings/ollama']);
  assert.match(await s.settled(), /Test and use this model/);
  assert.doesNotMatch(await s.page('/tasks'), /Test Ollama|Look for Ollama/); // steps of the page, not tasks
});

test('refused: a model that was not found, a wrong token, and a damaged settings file, which stays as it was', async () => {
  const s = await setup();
  await s.look();
  for (const model of ['', 'other:1b', '--flag', 'big:120b-cloud']) assert.equal((await s.act('ollama-check', { model })).status, 400, model);
  for (const name of ['ollama-look', 'ollama-check', 'ai-set']) assert.equal((await s.act(name, { model: 'made-up:9b', ai: 'ollama' }, 'x')).status, 403, name);
  assert.equal(s.o.seen.filter((x) => x.path === '/api/chat').length, 0);
  s.keep('{ damaged');
  await s.look();
  assert.equal(readFileSync(s.file, 'utf8'), '{ damaged');
  assert.equal((await s.save({ ai: 'claude' })).status, 500);
  assert.equal((await s.act('ai-reset')).status, 303); // the way out works on every system
  assert.match(await s.page('/settings?saved=fresh'), /Claude does every task\. The old settings file is kept/);
});

test('a saved choice always has a way back, and odd words in the settings file are never drawn', async () => {
  const s = await setup({ settings: { ai: { default: 'claude', areas: { letters: 'ollama' }, ollamaModel: 'made-up:9b' }, ollama: { look: { state: 'found', models: [{ name: '<b>x', size: 5 }, { name: 'ok:1b', size: 'big' }] }, test: 'x', model: '<i>' } } });
  const card = await s.card();
  assert.match(card, /<option value="ollama" selected>Ollama<\/option>/);
  assert.match(card, /Not set up/);
  assert.doesNotMatch(await s.page(), /<b>x|<i>/);
  assert.equal((await s.save({ ai: 'claude' })).status, 303);
  assert.equal(s.settings().ai, undefined);
});

test('a photo for Ollama is refused before anything is kept, and a letter that fails offers Ollama again or Claude once', async () => {
  const s = await setup();
  await s.look();
  await s.check();
  await s.save({ ai: 'ollama' });
  s.o.seen.length = 0;
  const pdf = await letter(s.app.port, 'my own words', 'scan.pdf');
  for (const words of ['Ollama cannot read photos or PDFs.', 'Paste the text for Ollama', 'my own words']) assert.ok(pdf.body.includes(words), words);
  assert.deepEqual([s.o.seen, existsSync(join(s.f.dataDir, 'letters', 'originals'))], [[], false]);
  assert.match(await s.page('/letters'), /Photos and PDFs need Claude\. Text that you paste or type works with Ollama\./);
  assert.match(await s.page('/expenses'), /Photos and PDFs need Claude\./);
  await s.o.close();
  const r = await letter(s.app.port, 'Made-up letter: please pay 5 euros.', '');
  assert.equal(r.status, 303, r.body);
  const page = await s.until('Ollama could not do this.', r.headers.location);
  for (const words of ['Ollama is not open, so nothing was sent.', 'Try again', 'With Claude, the text goes to Anthropic.']) assert.ok(page.includes(words), words);
  assert.doesNotMatch(page, /Codex|sharper photo/);
});

test('Getting ready: a free way without a paid plan, and Claude is optional when Ollama does every part that is on', () => {
  const list = (claudeNeeded) => buildChecklist({ careerOn: false, claudeNeeded });
  assert.deepEqual([list(true).requiredCount, list(true).allDone], [2, false]);
  assert.deepEqual([list(false).requiredCount, list(false).allDone], [0, true]);
  assert.match(list(false).items[0].sentence, /^Optional\. Another AI does every part that is on\./);
});

test('which AIs are in use, and the page has its own name in a problem report', async () => {
  const s = await setup({ settings: { ai: { default: 'claude', areas: Object.fromEntries(PARTS.map((p) => [p, 'ollama'])), ollamaModel: 'made-up:9b' } } });
  assert.deepEqual(chosenAis(s.f.dataDir, { career: false }), ['ollama']);
  assert.deepEqual(chosenAis(s.f.dataDir, {}), ['claude', 'ollama']);
  assert.equal(pageType('/settings/ollama'), '/settings/ollama');
});

test('the model to start with fits the memory, and sizes read as Ollama says them', () => {
  const GB = 1024 ** 3;
  assert.deepEqual([8, 16, 24, 32, 64].map((n) => suggestion(n * GB).name), ['qwen3.5:4b', 'qwen3.5:9b', 'qwen3.5:9b', 'qwen3.6:35b-a3b', 'qwen3.6:35b-a3b']);
  assert.deepEqual([tooBig(23e9, 16 * GB), tooBig(6.6e9, 16 * GB), tooBig(4e9, 8 * GB), tooBig(23e9, 64 * GB)], [true, false, false, false]);
  assert.deepEqual([sizeOf(23938333128), sizeOf(8e8), sizeOf(3)], ['23.9 GB', '800 MB', '1 MB']);
  assert.deepEqual(modelsOf([{ name: 'b:1', size: 2 }, { name: 'a:1', size: 1 }, null, { name: '--x', size: 1 }, { name: 'c', size: -1 }]), [{ name: 'a:1', size: 1 }, { name: 'b:1', size: 2 }]);
  assert.deepEqual([modelsOf('x'), modelsOf(null)], [[], []]);
});
