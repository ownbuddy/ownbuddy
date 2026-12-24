// Job hunt G8: the assistant's suggestions are "Claude wants to" cards. Allow on a run card starts the task at once (the
// card is read again on the server, the form only names it), Skip hides a card, each card is decided once, a change card
// keeps its confirmation page, and the decided card shows the task state. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withCv } from './helpers.mjs';
import { createState } from '../src/state.mjs';
import { saveChat, newChatId, readCardChoices, setCardChoice, cardKey } from '../src/data/assistant-chats.mjs';
import { drafts, cardOfTurn, allowsAtOnce } from '../src/actions/assistant.mjs';
import { render } from '../src/pages/career-assistant.mjs';
import { runKind } from '../src/run/run-kinds/assistant.mjs';

const TURN = '20261218-100000-abcdef01';
const OLD = '20261218-090000-abcdef00';
const NEW = '20261218-100500-abcdef02';
const REPLY = 'Two ideas.\n<<act:evaluate {"url":"https://example.com/jobs/123"}>>\n<<act:setStatus {"n":"7","status":"Applied"}>>\n<<act:navigate {"path":"/pipeline"}>>';

function world({ startOk = true } = {}) {
  const dataDir = withCv(mkdtempSync(join(tmpdir(), 'assistant-allow-')));
  const state = createState(join(dataDir, 'ui-state'));
  const chatId = newChatId();
  const list = [{ id: TURN, kind: 'assistant', status: 'done', params: { chatId, message: 'What next?' }, output: REPLY }];
  const runs = {
    started: [], list: () => list, get: (id) => list.find((r) => r.id === id) ?? null,
    start(kind, params) {
      if (!startOk) return { ok: false, error: 'Claude Code is not installed on this Mac.' };
      this.started.push({ kind, params }); const r = { id: NEW, kind, params, status: 'running', label: 'Evaluate a job' }; list.push(r); return { ok: true, run: r };
    },
  };
  return { dataDir, state, chatId, runs, list };
}
const choose = (w, op, card, turn = TURN) => drafts.assistant({ state: w.state, runs: w.runs, dataDir: w.dataDir, fields: new URLSearchParams({ op, chatId: w.chatId, turn, card: String(card) }) });
const page = async (w, query = '') => (await render({ state: w.state, runs: w.runs, dataDir: w.dataDir, csrf: 'tok', params: { chatId: w.chatId }, query: new URLSearchParams(query) })).body.__html;

test('cardOfTurn: the card is read from the finished run or the saved chat, never from the form', () => {
  const w = world();
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, TURN, '0').post.action, 'run-start');
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, TURN, '1').post.action, 'status');
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, TURN, '2').link, '/career/applications');
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, TURN, '3'), null);
  assert.equal(cardOfTurn(w.state, w.runs, newChatId(), TURN, '0'), null); // another chat
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, 'nope', '0'), null);
  saveChat(w.state, w.chatId, [{ role: 'user', text: 'Earlier' }, { role: 'assistant', text: REPLY, runId: OLD }]);
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, OLD, '0').sentence, 'Evaluate https://example.com/jobs/123');
  w.list[0].status = 'running';
  assert.equal(cardOfTurn(w.state, w.runs, w.chatId, TURN, '0'), null);
});

test('Allow starts the run card task once with the params from the reply; the card then shows the task', async () => {
  const w = world();
  assert.deepEqual(await choose(w, 'allow', 0), { redirect: `/career/assistant/${w.chatId}?did=started&run=${NEW}` });
  assert.deepEqual(w.runs.started, [{ kind: 'evaluate', params: { url: 'https://example.com/jobs/123' } }]);
  assert.equal(readCardChoices(w.state)[cardKey(TURN, 0)], `run:${NEW}`);
  await assert.rejects(choose(w, 'allow', 0), /handled already/);
  await assert.rejects(choose(w, 'allow', '00'), /handled already/); // the same card written another way
  assert.equal(w.runs.started.length, 1);
  await assert.rejects(choose(w, 'allow', 1), /own confirmation page/);
  await assert.rejects(choose(w, 'allow', 2), /not known/);
  const html = await page(w, `did=started&run=${NEW}`);
  assert.match(html, /Started\. You can follow it here and under Tasks\./);
  assert.match(html, /tag-success">Started<\/span><span class="tag tag-info">Working<\/span><\/div><p class="assistant-ask-what">Claude wants to: Evaluate https:\/\/example\.com\/jobs\/123<\/p>[\s\S]*href="\/career\/runs\/20261218-100500-abcdef02">Open task/);
  w.list[1].status = 'failed';
  assert.match(await page(w), /tag-danger">Failed<\/span>[\s\S]*The task stopped\. Open it to see why and try again\./);
});

test('a refused start leaves the card open; Skip hides a card once; bad ids refused', async () => {
  const w = world({ startOk: false });
  await assert.rejects(choose(w, 'allow', 0), /not installed/);
  assert.equal(readCardChoices(w.state)[cardKey(TURN, 0)], '');
  assert.deepEqual(await choose(w, 'skip', 1), { redirect: `/career/assistant/${w.chatId}` });
  await assert.rejects(choose(w, 'skip', 1), /handled already/);
  await assert.rejects(drafts.assistant({ state: w.state, runs: w.runs, fields: new URLSearchParams({ op: 'allow', chatId: '../x', turn: TURN, card: '0' }) }), /chat is not known/);
  await assert.rejects(drafts.assistant({ state: w.state, runs: w.runs, fields: new URLSearchParams({ op: 'wipe', chatId: w.chatId }) }), /not known/);
  const html = await page(w);
  assert.match(html, /tag-warning">Needs you<\/span><\/div><p class="assistant-ask-what">Claude wants to: Evaluate https:\/\/example\.com\/jobs\/123<\/p><p class="note">Runs on your Claude login: uses your Claude plan\. Claude reads your CV and job files[\s\S]*name="op" value="allow"[\s\S]*aria-label="Allow \(Evaluate https:\/\/example\.com\/jobs\/123\)"/);
  assert.match(html, /assistant-ask is-skipped[\s\S]*Skipped<\/span><\/div><p class="assistant-ask-what">Claude wants to: Set application 7 to Applied/);
  assert.match(html, /<p>Open \/career\/applications<\/p><a class="btn btn-sm btn-secondary" href="\/career\/applications">Open<\/a>/);
});

test('a change card keeps its confirm page; an old reply without its turn shows only Review and allow; the prompt explains Allow', async () => {
  const w = world();
  let html = await page(w);
  assert.match(html, /Set application 7 to Applied<\/p><p class="note">Nothing changes until you check it and allow it\.[\s\S]*action="\/career\/do\/status"[\s\S]*Review and allow[\s\S]*name="card" value="1"[\s\S]*>Skip</);
  const w2 = world();
  w2.list.length = 0;
  saveChat(w2.state, w2.chatId, [{ role: 'user', text: 'Old' }, { role: 'assistant', text: REPLY }]);
  html = await page(w2);
  assert.doesNotMatch(html, /name="op" value="(allow|skip)"/);
  assert.match(html, /action="\/career\/do\/run-start"[\s\S]*name="kind" value="evaluate"[\s\S]*Review and allow/);
  setCardChoice(w.state, cardKey(TURN, 2), 'skipped');
  assert.match(runKind.build({ message: 'hi' }, {}).prompt, /"Claude wants to" card for each request\. Allow starts a read only task/);
});

test('review fixes: a start that throws frees the card; research and private links keep the confirm page', async () => {
  const w = world();
  w.runs.start = () => { throw new Error('boom'); };
  await assert.rejects(choose(w, 'allow', 0), /not available/);
  assert.equal(readCardChoices(w.state)[cardKey(TURN, 0)], '');
  const at = (url) => allowsAtOnce({ post: { action: 'run-start', fields: [['kind', 'evaluate'], ['url', url]] } });
  assert.equal(at('https://example.com/jobs/1'), true);
  for (const u of ['http://example.com/j', 'https://localhost/x', 'https://192.168.1.4/x', 'https://10.0.0.1/', 'https://printer.local/', 'https://[::1]/', 'https://intranet/']) assert.equal(at(u), false, u);
  assert.equal(allowsAtOnce({ post: { action: 'run-start', fields: [['kind', 'research'], ['target', 'x']] } }), false);
  assert.equal(allowsAtOnce({ post: { action: 'run-start', fields: [['kind', 'pdf'], ['n', '7']] } }), true);
  const r = world();
  r.list[0].output = 'Look.\n<<act:research {"target":"https://example.com/me"}>>';
  await assert.rejects(choose(r, 'allow', 0), /own confirmation page/);
  const html = await page(r);
  assert.match(html, /You see what it reads and what it costs before it starts\.[\s\S]*action="\/career\/do\/run-start"[\s\S]*Review and allow[\s\S]*>Skip</);
});
