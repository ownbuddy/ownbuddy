// Six findings of 23 December 2026, each walked as a person would: the same letter twice, a score without a CV, a chat that
// failed or is still working, a score that failed, and what the AI search page says. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { startApp, get, withCv, makeTemp } from './helpers.mjs';
import { scoreNeeds } from '../src/data/score-ready.mjs';
import { runKind as evaluate } from '../src/run/run-kinds/evaluate.mjs';
import { savedLetterLike } from '../src/data/letters-book.mjs';
import { newChatId } from '../src/data/assistant-chats.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'a'.repeat(64);
const RUN = '20261209-100000-abcdef12';
const NEXT = '20261209-100500-abcdef13';
const UPLOAD = '0a1b2c3d-1111-2222-3333-444455556666.upload';
const closers = [];
after(() => cleanUp(closers));

async function world(list = [], files = {}) {
  const temp = makeTemp();
  const calls = [];
  const runs = {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, active: () => list.filter((r) => r.status === 'running'),
    readFile: (id, name) => files[name] ?? null, notices: () => [], events: () => [], files: () => [], proposal: () => null, on() {}, flags: () => ({}), logPath: () => null,
    start(kind, params) { calls.push([kind, params]); return { ok: true, run: { id: NEXT, kind, params, status: 'running' } }; },
    cancel(id) { calls.push(['cancel', id]); return { ok: true }; },
  };
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, runs });
  closers.push(async () => { await app.close(); temp.cleanup(); });
  const post = (path, fields = {}) => new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location, body }));
    });
    req.on('error', fail); req.end(data);
  });
  return { dataDir: temp.dataDir, calls, post, page: async (p) => (await get(app.port, p)).body };
}
const count = (text, re) => (text.match(re) ?? []).length;

test('the same letter by hand a second time: a warning with a link, no second entry or reminder, and Save it anyway works', async () => {
  const w = await world();
  const letter = { received: '2026-12-08', sender: 'City office', subject: 'Dog tax', ref: '12 345', deadline: '2027-01-15', action: 'Pay', remind: '1' };
  assert.equal((await w.post('/letters/new', letter)).status, 303);
  const again = await w.post('/letters/new', { ...letter, sender: 'city  office' });
  assert.equal(again.status, 400);
  assert.match(again.body, /looks saved already/);
  assert.match(again.body, /href="\/letters\/2026-12-08-city-office"/);
  assert.match(again.body, /name="again" value="1"[^>]*>Save it anyway/);
  const register = () => readFileSync(join(w.dataDir, 'letters', 'register.md'), 'utf8');
  assert.equal(count(register(), /\| Dog tax \|/g), 1);
  assert.equal(count(readFileSync(join(w.dataDir, 'reminders.md'), 'utf8'), /Pay/g), 1);
  assert.equal((await w.post('/letters/new', { ...letter, again: '1' })).status, 303);
  assert.equal(count(register(), /\| Dog tax \|/g), 2);
});

test('the same file read by Claude again is noticed even when Claude words it differently', async () => {
  const run = { id: RUN, kind: 'letter-read', status: 'done', params: { upload: UPLOAD, ext: 'txt' } };
  const w = await world([run], { 'letter.json': JSON.stringify({ sender: 'Office', subject: 'Notice', explanation: 'x' }) });
  mkdirSync(join(w.dataDir, 'letters', 'originals'), { recursive: true });
  mkdirSync(join(w.dataDir, 'ui-state', 'letter-uploads'), { recursive: true });
  writeFileSync(join(w.dataDir, 'letters', 'originals', 'a.txt'), 'made-up letter');
  writeFileSync(join(w.dataDir, 'ui-state', 'letter-uploads', UPLOAD), 'made-up letter');
  writeFileSync(join(w.dataDir, 'letters', 'register.md'), '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | City office | Dog tax | 1 | Pay |  | open | originals/a.txt |\n');
  const fields = { received: '2026-12-09', sender: 'Office', subject: 'Notice' };
  const r = await w.post(`/letters/save/${RUN}`, fields);
  assert.equal(r.status, 400);
  assert.match(r.body, /looks saved already/);
  assert.ok(existsSync(join(w.dataDir, 'ui-state', 'letter-uploads', UPLOAD)), 'the upload still waits');
  assert.equal((await w.post(`/letters/save/${RUN}`, { ...fields, again: '1' })).status, 303);
});

test('two real letters are not taken for one', () => {
  const rows = [{ received: '2026-12-01', sender: 'Bank', subject: 'Statement', ref: 'K-100', deadline: '' }];
  const v = { received: '2026-12-01', sender: 'Bank', subject: 'Statement', ref: 'K-100', deadline: '' };
  assert.ok(savedLetterLike(rows, v));
  assert.equal(savedLetterLike(rows, { ...v, received: '2027-01-01' }), null, 'the next statement with the same customer number');
  assert.equal(savedLetterLike(rows, { ...v, subject: 'New card', ref: '' }), null);
});

test('no CV yet: no way to score a job starts a run, each one leads to the CV page', async () => {
  const w = await world();
  const url = 'https://example.com/jobs/1';
  for (const [name, fields] of [['ai-evaluate', { url }], ['one-click-start', { url }], ['paste-jobs', { text: `${url}\nhttps://example.com/jobs/2` }], ['run-start', { kind: 'evaluate', url }]]) {
    const r = await w.post(`/career/do/${name}`, fields);
    assert.equal(r.location, '/career/cv?need=cv', name);
  }
  assert.match(await w.page('/career/cv?need=cv'), /Add your CV first[^<]*nothing was charged/);
  assert.deepEqual(w.calls, []);
  assert.match(evaluate.build({ url }, { today: '2026-12-09', dataDir: w.dataDir }).error, /Add your CV first/);
  withCv(w.dataDir);
  writeFileSync(join(w.dataDir, 'career', 'config', 'profile.yml'), '');
  assert.equal(scoreNeeds(w.dataDir), 'profile');
  assert.equal((await w.post('/career/do/ai-evaluate', { url })).location, '/getting-ready?need=profile');
  assert.match(await w.page('/getting-ready?need=profile'), /Fill in your profile first/);
  withCv(w.dataDir);
  assert.match((await w.post('/career/do/ai-evaluate', { url })).location, /^\/career\/confirm\//);
});

const chatRun = (chatId, more) => ({ id: RUN, kind: 'assistant', params: { chatId, message: 'Hello' }, time: '2026-12-09T10:00:00.000Z', ...more });

test('a failed chat says why, offers Try again and comes back to the chat; the sign-in button shows when that is the reason', async () => {
  const chatId = newChatId();
  const list = [chatRun(chatId, { status: 'failed', error: 'Claude took too long and was stopped.' })];
  const w = await world(list);
  let page = await w.page(`/career/assistant/${chatId}`);
  assert.match(page, /Claude could not answer this message/);
  assert.match(page, /took too long/);
  assert.doesNotMatch(page, /ended without an answer/);
  assert.match(page, new RegExp(`action="/tasks/retry/${RUN}"[\\s\\S]*?name="stay" value="1"[\\s\\S]*?Try again`));
  const r = await w.post(`/tasks/retry/${RUN}`, { stay: '1' });
  assert.equal(r.location, `/career/assistant/${chatId}`);
  assert.equal(w.calls[0][0], 'assistant');
  list[0].error = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_1"}';
  page = await w.page(`/career/assistant/${chatId}`);
  assert.match(page, /Claude is very busy/);
  assert.doesNotMatch(page, /request_id|overloaded_error/);
  list[0].error = 'Not logged in · Please run /login';
  page = await w.page(`/career/assistant/${chatId}`);
  assert.match(page, /Sign in to Claude/);
});

test('a chat that is working has a Stop button that comes back to the chat', async () => {
  const chatId = newChatId();
  const w = await world([chatRun(chatId, { status: 'running' })]);
  assert.match(await w.page(`/career/assistant/${chatId}`), new RegExp(`action="/tasks/cancel/${RUN}"[\\s\\S]*?>Stop<`));
  assert.equal((await w.post(`/tasks/cancel/${RUN}`, { stay: '1' })).location, `/career/assistant/${chatId}`);
  assert.deepEqual(w.calls, [['cancel', RUN]]);
});

test('a failed score has Try again on its page, a step of Apply for me does not', async () => {
  const run = { id: RUN, kind: 'evaluate', params: { url: 'https://example.com/jobs/1' }, status: 'failed', error: 'It broke.', time: '2026-12-09T10:00:00.000Z' };
  const w = await world([run]);
  assert.equal((await w.post(`/tasks/retry/${RUN}`, { stay: '1' })).location, '/career/cv?need=cv');
  assert.deepEqual(w.calls, []);
  withCv(w.dataDir);
  assert.match(await w.page(`/career/runs/${RUN}`), new RegExp(`action="/tasks/retry/${RUN}"`));
  assert.equal((await w.post(`/tasks/retry/${RUN}`, { stay: '1' })).location, `/career/runs/${NEXT}`);
  run.params = { ...run.params, oneClick: NEXT };
  assert.doesNotMatch(await w.page(`/career/runs/${RUN}`), /tasks\/retry/);
});

test('the AI search page says what Claude gets: the typed words, none of your files', async () => {
  const page = await (await world()).page('/career/scan?tab=ai');
  assert.match(page, /none of your files/);
  assert.doesNotMatch(page, /can read files and the web/);
});
