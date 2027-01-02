import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, get, writeFiles, withCv } from './helpers.mjs';
import { createState } from '../src/state.mjs';
import { parseEnvelopes, cardFor, replyParts, pendingActOpenerStart } from '../src/data/assistant-actions.mjs';
import { saveChat, readChat, listChats, deleteChat, syncChat, newChatId, buildConversationContext } from '../src/data/assistant-chats.mjs';
import { addToShortlist, readShortlist, scoreBatch, scoreTarget, MAX_SCORE } from '../src/data/shortlist.mjs';
import { runKind } from '../src/run/run-kinds/assistant.mjs';
import { startShortlistRuns, EVAL_COST_USD } from '../src/actions/assistant.mjs';

const TOKEN = 'a'.repeat(64);
const tmp = mkdtempSync(join(tmpdir(), 'ownbuddy-w9-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

test('envelope parser: valid, malformed and unknown requests', () => {
  const parts = parseEnvelopes('Hi\n<<act:setStatus {"n":"4","status":"applied"}>>\n<<act:navigate {oops}>>\n<<act:nothing');
  assert.deepEqual(parts.map((p) => p.type), ['text', 'act', 'text', 'bad', 'text', 'bad']);
  assert.equal(pendingActOpenerStart('abc <<ac'), 4);
});

test('cards: known actions map to existing actions, unknown or bad are text only', () => {
  assert.deepEqual(cardFor('setStatus', { n: '7', status: 'applied' }).post, { action: 'status', fields: [['n', '7'], ['status', 'Applied']] });
  assert.equal(cardFor('setStatus', { n: '7', status: 'Bogus' }), null);
  assert.equal(cardFor('setStatus', { n: '-1', status: 'Applied' }), null);
  assert.equal(cardFor('remember', { fact: 'Likes Berlin' }).post.action, 'memory-add');
  assert.equal(cardFor('evaluate', { url: 'javascript:alert(1)' }), null);
  assert.equal(cardFor('evaluate', { url: 'https://example.com/j/1' }).post.action, 'run-start');
  assert.equal(cardFor('navigate', { path: 'https://evil.example' }), null);
  assert.equal(cardFor('navigate', { path: '/pipeline/12' }).link, '/career/applications/12');
  assert.equal(cardFor('setApplyField', { field: 'a', value: 'b' }), null);
  assert.equal(cardFor('deleteEverything', {}), null);
  const parts = replyParts('x <<act:deleteEverything {"a":1}>> y');
  assert.ok(parts.some((p) => p.type === 'plain' && p.text.includes('deleteEverything')));
  assert.ok(!parts.some((p) => p.type === 'card'));
});

test('chat store: save, list, open, delete, sync from finished runs', () => {
  const state = createState(join(tmp, 'state1'));
  const id = newChatId();
  assert.throws(() => saveChat(state, id, []), /Empty/);
  saveChat(state, id, [{ role: 'user', text: 'Hello there' }, { role: 'assistant', text: 'Hi' }]);
  assert.equal(listChats(state)[0].title, 'Hello there');
  assert.equal(readChat(state, id).messages.length, 2);
  const chat = syncChat(state, id, [{ id: 'r1', status: 'done', params: { message: 'More' }, reply: 'Sure' }, { id: 'r2', status: 'running', params: { message: 'x' } }]);
  assert.equal(chat.messages.length, 4);
  assert.equal(syncChat(state, id, [{ id: 'r1', status: 'done', params: { message: 'More' }, reply: 'Sure' }]).messages.length, 4);
  assert.match(buildConversationContext(chat.messages), /User: More/);
  assert.equal(deleteChat(state, id), true);
  assert.equal(readChat(state, id), null);
  assert.equal(listChats(state).length, 0);
  assert.throws(() => saveChat(state, '../x', [{ role: 'user', text: 'a' }]), /Invalid/);
});

test('run kind: prompt, scope, refusals, finalize', () => {
  const state = createState(join(tmp, 'state2'));
  const id = newChatId();
  saveChat(state, id, [{ role: 'user', text: 'Earlier question' }, { role: 'assistant', text: 'Earlier answer' }]);
  const b = runKind.build({ message: 'Next one', chatId: id, page: '/career/inbox' }, { state, memory: 'Prefers Berlin' });
  assert.equal(b.program, 'claude');
  assert.equal(b.scope, 'localReadOnly'); // reads their files, no web
  assert.doesNotMatch(b.prompt, /never leaves their machine/);
  assert.match(b.prompt, /sent to Anthropic/);
  assert.match(b.prompt, /no web access/);
  assert.match(b.prompt, /Earlier answer/);
  assert.match(b.prompt, /Prefers Berlin/);
  assert.match(b.prompt, /\/career\/inbox/);
  assert.ok(!/job-search/.test(b.prompt));
  assert.ok(runKind.build({ message: '  ' }).error);
  assert.ok(runKind.build({ message: 'x', chatId: 'bad' }).error);
  assert.ok(runKind.build({ message: 'x'.repeat(5000) }).error);
  assert.equal(runKind.build({ message: 'x', page: 'http://evil' }).prompt.includes('CURRENT PAGE'), false);
  assert.deepEqual(runKind.finalize('Hello').artifacts, { 'reply.md': 'Hello' });
  assert.equal(runKind.finalize('').proposal, null);
});

test('shortlist store and helpers', () => {
  const state = createState(join(tmp, 'state3'));
  assert.deepEqual(readShortlist(state), []);
  assert.equal(addToShortlist(state, { url: 'javascript:x' }).ok, false);
  addToShortlist(state, { url: 'https://example.com/a', company: 'A Example', role: 'Dev' });
  addToShortlist(state, { url: 'https://example.com/a', company: 'A Example', role: 'Dev' });
  assert.equal(readShortlist(state).length, 1);
  const many = Array.from({ length: 15 }, (_, i) => ({ url: `https://example.com/${i}`, company: 'C', role: 'R' }));
  assert.equal(scoreBatch(many, many).length, MAX_SCORE);
  assert.equal(scoreBatch(many, many.slice(0, 3)).length, 3);
  assert.deepEqual(scoreTarget({ runId: 'r', running: true, score: null }), { evaluated: true, href: '/career/runs/r', showScore: false });
  assert.equal(scoreTarget({ runId: 'r', running: false, score: 4.2, reportN: 7 }).href, '/career/applications/7');
  assert.equal(scoreTarget(null).evaluated, false);
});

let app;
const post = (path, body = '') => new Promise((ok, fail) => {
  const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
  const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
    Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
    Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
    let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
  });
  req.on('error', fail); req.end(data);
});

before(async () => {
  app = await startApp({ csrfToken: TOKEN, runsOptions: { claudePath: process.execPath } }); // found, never started here
  withCv(app.temp.dataDir);
  const lines = ['- [ ] https://example.com/jobs/1 | One Example | Engineer | Berlin', '- [ ] https://example.com/jobs/2 | Two <b>Example</b> | Analyst | Remote', '- [x] https://example.com/jobs/3 | Three Example | Dev | Berlin'];
  writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': `# Pipeline\n\n## Pending\n\n${lines.join('\n')}\n\n## Processed\n\n` });
});
after(() => app.close());

test('assistant page: new chat form posts to run-start, escapes, shows no brand', async () => {
  const r = await get(app.port, '/career/assistant?page=%2Fcareer%2Finbox');
  assert.equal(r.status, 200);
  assert.match(r.body, /action="\/career\/do\/run-start"/);
  assert.match(r.body, /name="kind" value="assistant"/);
  assert.match(r.body, /name="page" value="\/career\/inbox"/);
  assert.ok(!/job-search/.test(r.body));
  assert.ok(!/ style="/.test(r.body));
  const odd = await get(app.port, '/career/assistant/not-a-chat'); // an unknown id opens a fresh chat
  assert.equal(odd.status, 200);
  assert.ok(!odd.body.includes('not-a-chat'));
});

test('assistant page: a saved chat renders Markdown, cards, plain text for bad requests', async () => {
  const state = createState(join(app.temp.dataDir, 'ui-state'));
  const id = newChatId();
  saveChat(state, id, [
    { role: 'user', text: '<script>alert(1)</script>' },
    { role: 'assistant', text: 'Here is **bold**.\n<<act:setStatus {"n":"3","status":"Applied"}>>\n<<act:evaluate {"url":"javascript:alert(1)"}>>\n<<act:wipe {}>>' },
  ]);
  const b = (await get(app.port, `/career/assistant/${id}`)).body;
  assert.match(b, /<strong>bold<\/strong>/);
  assert.ok(!b.includes('<script>alert(1)</script>'));
  assert.match(b, /action="\/career\/do\/status"[\s\S]*name="n" value="3"[\s\S]*name="status" value="Applied"/);
  assert.match(b, /assistant-plain[^>]*>&lt;&lt;act:wipe/);
  assert.ok(!/javascript:alert/.test(b.replace(/&lt;&lt;act:evaluate[^<]*/, '')));
  assert.match(b, /Saved chats/);
  assert.match(b, /name="op" value="delete"/);
});

test('draft assistant delete: removes the chat, bad ids refused', async () => {
  const state = createState(join(app.temp.dataDir, 'ui-state'));
  const id = newChatId();
  saveChat(state, id, [{ role: 'user', text: 'To remove' }]);
  const r = await post('/career/draft/assistant', `op=delete&chatId=${id}`);
  assert.equal(r.status, 303);
  assert.equal(readChat(state, id), null);
  assert.equal((await post('/career/draft/assistant', 'op=delete&chatId=../x')).status, 400);
  assert.equal((await post('/career/draft/assistant', `op=other&chatId=${id}`)).status, 400);
});

test('shortlist drafts and the score confirm page', async () => {
  const state = createState(join(app.temp.dataDir, 'ui-state'));
  assert.equal((await post('/career/draft/shortlist', 'op=add&line=5')).status, 303); // line 5 is the first job
  assert.equal((await post('/career/draft/shortlist', 'op=add&line=7')).status, 400);  // skipped line refused
  assert.equal((await post('/career/draft/shortlist', 'op=add&line=x')).status, 400);
  await post('/career/draft/shortlist', 'op=add&line=6');
  assert.equal(readShortlist(state).length, 2);
  const d = await post('/career/do/shortlist-score', 'back=%2Fcareer%2Finbox');
  assert.equal(d.status, 303);
  const c = await get(app.port, d.headers.location);
  assert.match(c.body, /Queue 2 evaluation runs/);
  assert.match(c.body, new RegExp(`\\$${(2 * EVAL_COST_USD).toFixed(2)}`));
  assert.match(c.body, /Two &lt;b&gt;Example&lt;\/b&gt;/);
  await post('/career/draft/shortlist', `op=remove&url=${encodeURIComponent('https://example.com/jobs/1')}`);
  assert.equal(readShortlist(state).length, 1);
  await post('/career/draft/shortlist', 'op=clear');
  assert.equal(readShortlist(state).length, 0);
  assert.equal((await post('/career/do/shortlist-score')).status, 400);
});

test('startShortlistRuns queues one evaluate run per job on the fake runs', async () => {
  const { createRuns } = await import('../src/run/runs.mjs');
  const runs = createRuns({});
  const out = startShortlistRuns(runs, { startRuns: [{ kind: 'evaluate', params: { url: 'https://example.com/1' } }, { kind: 'nope', params: {} }] });
  assert.deepEqual(out, { started: 1, failed: 1 });
  assert.equal(runs.list().length, 1);
});

test('shortlist panel renders on its own', async () => {
  const { shortlistPanel, shortlistAddForm } = await import('../src/pages/career-inbox-shortlist.mjs');
  const state = createState(join(tmp, 'state4'));
  addToShortlist(state, { url: 'https://example.com/jobs/1', company: '<i>X</i>', role: 'R' });
  const out = shortlistPanel({ state, dataDir: app.temp.dataDir, today: '2026-12-09', csrf: TOKEN }).__html;
  assert.match(out, /&lt;i&gt;X&lt;\/i&gt;/);
  assert.match(out, /Score 1/);
  assert.match(out, /action="\/career\/do\/shortlist-score"/);
  assert.equal(shortlistAddForm({ url: 'ftp://x', line: 1 }, TOKEN), '');
  void readdirSync; void readFileSync;
});

test('a chat page read never writes; the chat is stored when the run settles', async () => {
  const { viewChat, syncChatOfRun } = await import('../src/data/assistant-chats.mjs');
  const { createRuns } = await import('../src/run/runs.mjs');
  const { makeFakeRoot } = await import('./fake-job-search.mjs');
  const { makeFakeClaude } = await import('./fake-claude.mjs');
  const { RUN_KINDS } = await import('../src/run/run-kinds/index.mjs');
  // viewChat adds the finished turn in memory and leaves the state folder alone
  const stateDir = join(tmp, 'view-state');
  const state = createState(stateDir);
  const id = newChatId();
  const seen = viewChat(state, id, [{ id: 'r1', status: 'done', params: { message: 'Hello' }, reply: 'Hi there' }]);
  assert.equal(seen.messages.length, 2);
  assert.deepEqual(readdirSync(tmp).includes('view-state') ? readdirSync(stateDir) : [], []);
  // a settled assistant run saves its chat through the onSettled hook
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root);
  const chatId = newChatId();
  const dir = join(f.dataDir, 'ui-state');
  let runs;
  runs = createRuns({ stateDir: dir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds: { assistant: RUN_KINDS.assistant }, killGraceMs: 200,
    onSettled: (r) => syncChatOfRun(dir, runs, r) });
  const { run } = runs.start('assistant', { message: 'Made-up question', chatId });
  const t0 = Date.now();
  while (readChat(createState(dir), chatId) === null) {
    if (Date.now() - t0 > 8000) throw new Error('the chat was not saved');
    await new Promise((r) => setTimeout(r, 25));
  }
  const saved = readChat(createState(dir), chatId);
  assert.deepEqual(saved.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(saved.messages[0].runId, run.id);
  assert.match(saved.messages[1].text, /Made-up answer from the fake Claude/);
  rmSync(f.root, { recursive: true, force: true });
});
