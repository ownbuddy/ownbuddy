// When Codex cannot go on: a photo or PDF is refused before anything is kept, a run that was not signed in or was
// stopped offers "Use Claude this time", and no AI is ever changed without that press. A made-up Codex with no program
// and a fake Claude program; made-up data in temp folders only. No AI and no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { get, startApp, writeFiles, TODAY } from './helpers.mjs';
import { createCodex, BLOCKED, SIGNED_OUT, NO_NETWORK, parseCodexLine } from '../src/run/providers/codex.mjs';
import { readAiLine } from '../src/run/run-support.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'a'.repeat(64);
const ID = (n) => `202612${String(n).padStart(2, '0')}-090000-ab12cd34`;
const run = (n, kind, params, more = {}) => ({ [`ui-state/runs/${ID(n)}/meta.json`]: JSON.stringify({ id: ID(n), kind, lane: 'claude', label: '', params, status: 'failed', ai: 'codex', createdAt: `${TODAY}T08:00:00Z`, endedAt: `${TODAY}T08:01:00Z`, ...more }) });
const SETTINGS = JSON.stringify({ ai: { default: 'claude', areas: { letters: 'codex', expenses: 'codex', learn: 'codex', reminders: 'codex' } } });
const cleanups = [];
after(() => cleanUp(cleanups));
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

async function world(files = {}, { claude = true } = {}) {
  const f = makeFakeRoot();
  writeFiles(f.dataDir, { 'ui-state/settings.json': SETTINGS, ...files });
  const fc = makeFakeClaude(f.root);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, claudeReady: () => claude, runsOptions: { claudePath: fc.path, providers: { codex: createCodex({ candidates: [] }) } } });
  cleanups.push(() => app.close());
  const dir = join(f.dataDir, 'ui-state', 'runs');
  const runs = () => (existsSync(dir) ? readdirSync(dir).map((id) => JSON.parse(readFileSync(join(dir, id, 'meta.json'), 'utf8'))) : []);
  const made = () => runs().filter((r) => !/^202612\d\d-090000-/.test(r.id));
  const settled = () => wait(() => made().every((r) => !['queued', 'running'].includes(r.status)));
  const page = async (path) => (await get(app.port, path)).body;
  return { f, fc, app, page, made, settled };
}
const upload = async (w, path, fields, [field, name]) => {
  const fd = new FormData();
  fd.set('csrf', TOKEN);
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  fd.set(field, new Blob([name.endsWith('.png') ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]) : 'made-up file']), name);
  const res = await fetch(`http://localhost:${w.app.port}${path}`, { method: 'POST', body: fd, redirect: 'manual', headers: { origin: `http://localhost:${w.app.port}`, cookie: `lo_csrf=${TOKEN}` } });
  return { status: res.status, to: res.headers.get('location') ?? '', body: await res.text() };
};
const press = async (w, path, fields = {}) => {
  const res = await fetch(`http://localhost:${w.app.port}${path}`, { method: 'POST', body: new URLSearchParams({ csrf: TOKEN, ...fields }), redirect: 'manual', headers: { origin: `http://localhost:${w.app.port}`, cookie: `lo_csrf=${TOKEN}` } });
  return { status: res.status, to: res.headers.get('location') ?? '', body: await res.text() };
};
const kept = (w) => ['letters', 'ui-state/letter-uploads', 'ui-state/expense-uploads', 'expenses/receipts'].flatMap((d) => (existsSync(join(w.f.dataDir, d)) ? readdirSync(join(w.f.dataDir, d), { recursive: true }).map((x) => `${d}/${x}`) : []));

test('a PDF or a photo with Codex chosen: said so, nothing kept or sent, and the typed words survive', async () => {
  const w = await world();
  for (const [path, field, name, again] of [['/letters/upload', 'file', 'letter.pdf', '/letters/pick-again'], ['/expenses/ask', 'files', 'receipt.png', '/expenses/pick-again']]) {
    const r = await upload(w, path, { text: 'Made-up words\nsecond line' }, [field, name]);
    assert.equal(r.status, 400, path);
    for (const want of ['Codex cannot read photos or PDFs.', 'Nothing was uploaded or sent.', 'Paste the text for Codex', 'Use Claude this time', 'With Claude, what is in the file goes to Anthropic.', 'Made-up words', `action="${again}"`]) assert.ok(r.body.includes(want), `${path} ${want}`);
    const codex = await press(w, again, { text: 'Made-up words' });
    assert.match(codex.body, /Ask Codex[\s\S]*>Made-up words<\/textarea>/);
    assert.doesNotMatch(codex.body, /name="once"/);
    const claude = await press(w, again, { text: 'Made-up words', once: 'claude' });
    assert.match(claude.body, /name="once" value="claude"/);
    assert.match(claude.body, />Ask Claude</);
    assert.match(claude.body, /Anthropic/);
    assert.match(claude.body, />Made-up words<\/textarea>/);
  }
  assert.deepEqual([kept(w), w.made(), w.fc.calls()], [[], [], []]);
});

test('the file picked again after the press goes to Claude, once; the saved choice stays', async () => {
  const w = await world();
  const r = await upload(w, '/letters/upload', { once: 'claude' }, ['file', 'letter.pdf']);
  assert.match(r.to, /^\/letters\/review\//);
  await w.settled();
  assert.deepEqual(w.made().map((m) => [m.kind, m.ai]), [['letter-read', 'claude']]);
  assert.equal(readFileSync(join(w.f.dataDir, 'ui-state', 'settings.json'), 'utf8'), SETTINGS);
  const e = await upload(w, '/expenses/ask', { once: 'claude' }, ['files', 'receipt.png']);
  assert.match(e.to, /^\/expenses\/ask\//);
  await w.settled();
  assert.ok(w.made().every((m) => m.ai === 'claude'));
});

test('without Claude set up every "Use Claude this time" leads to Getting ready and starts nothing', async () => {
  const w = await world(run(1, 'letter-read', { text: 'Made-up' }, { error: SIGNED_OUT }), { claude: false });
  assert.equal((await press(w, '/letters/pick-again', { once: 'claude' })).to, '/getting-ready');
  assert.equal((await press(w, '/expenses/pick-again', { once: 'claude' })).to, '/getting-ready');
  assert.equal((await upload(w, '/letters/upload', { once: 'claude' }, ['file', 'letter.pdf'])).to, '/getting-ready');
  assert.equal((await upload(w, '/expenses/ask', { once: 'claude' }, ['files', 'receipt.png'])).to, '/getting-ready');
  assert.equal((await press(w, `/tasks/claude/${ID(1)}`)).to, '/getting-ready');
  assert.deepEqual([w.made(), kept(w).filter((x) => /\./.test(x))], [[], []]);
});

test('a run that was not signed in, or was stopped, says so and offers Claude for that one task', async () => {
  const w = await world({ ...run(1, 'letter-read', { text: 'Made-up' }, { error: SIGNED_OUT }), ...run(2, 'learn-ask', { text: 'indexes' }, { error: BLOCKED }),
    ...run(3, 'reminder-draft', { text: 'call Sam' }, { error: BLOCKED }), ...run(4, 'letter-ask', { id: 'x', question: 'When?' }, { error: 'Another made-up failure.' }) });
  const out = await w.page(`/letters/review/${ID(1)}`);
  for (const want of ['Codex needs you to sign in again.', 'This was not sent. Its text is kept here.', 'Sign in to Codex', 'Use Claude this time', `action="/tasks/claude/${ID(1)}"`]) assert.ok(out.includes(want), want);
  for (const [path, again] of [[`/learn/ask/${ID(2)}`, false], [`/tasks/confirm/${ID(3)}`, true]]) {
    const page = await w.page(path);
    for (const want of ['Ownbuddy stopped Codex.', 'Its answer was thrown away, and nothing was changed.', 'Use Claude this time', 'Try again']) assert.ok(page.includes(want), `${path} ${want}`);
    if (again) assert.match(page, /action="\/tasks\/retry\//);
  }
  assert.doesNotMatch(await w.page(`/letters/answer/${ID(4)}`), /Use Claude this time/);
  assert.deepEqual(w.made(), []);
});

test('the press starts that one task with Claude, a double press starts one, and a follow-up stays with Claude', async () => {
  const w = await world(run(3, 'reminder-draft', { text: 'call Sam' }, { error: BLOCKED }));
  const both = await Promise.all([press(w, `/tasks/claude/${ID(3)}`), press(w, `/tasks/claude/${ID(3)}`)]);
  await w.settled();
  assert.equal(w.made().length, 1);
  const [made] = w.made();
  assert.deepEqual([made.kind, made.ai, made.params.text], ['reminder-draft', 'claude', 'call Sam']);
  assert.deepEqual(both.map((r) => r.to), [`/tasks/confirm/${made.id}`, `/tasks/confirm/${made.id}`]);
  assert.equal((await press(w, `/tasks/retry/${made.id}`)).status, 303);
  await w.settled();
  assert.deepEqual(w.made().map((m) => m.ai), ['claude', 'claude']);
  assert.equal(readFileSync(join(w.f.dataDir, 'ui-state', 'settings.json'), 'utf8'), SETTINGS);
});

test('refused: an unknown run, a Claude run, one still going or done, a Job hunt task, and a press without the token', async () => {
  const w = await world({ ...run(1, 'reminder-draft', { text: 'a' }, { ai: 'claude', error: 'x' }), ...run(2, 'reminder-draft', { text: 'a' }, { status: 'done' }),
    ...run(3, 'evaluate', { url: 'https://example.com/jobs/1' }, { error: BLOCKED }), ...run(4, 'form-fill', { form: 'no-such-form', text: 'a' }, { error: BLOCKED }), ...run(5, 'reminder-draft', { text: 'a' }, { error: BLOCKED }) });
  assert.equal((await press(w, `/tasks/claude/${ID(9)}`)).status, 404);
  for (const n of [1, 2, 3, 4]) assert.equal((await press(w, `/tasks/claude/${ID(n)}`)).status, 409, String(n));
  assert.equal((await press(w, `/tasks/claude/${ID(5)}`, { csrf: 'b'.repeat(64) })).status, 403);
  assert.deepEqual(w.made(), []);
});

test('"waiting for network" ends the run at once with the network words; the numbered retry does not', () => {
  const line = (message) => JSON.stringify({ type: 'error', message });
  assert.deepEqual(parseCodexLine(line('Reconnecting... 1/5')), []);
  for (const message of ['Reconnecting... waiting for network (stream disconnected before completion)', 'Reconnecting... waiting for network']) {
    const got = { texts: [], result: null, blocked: false };
    let stopped = 0;
    readAiLine({ strict: true, parseLine: parseCodexLine }, line(message), got, () => {}, () => { stopped += 1; });
    assert.deepEqual([stopped, got.result.ok, got.result.text, got.blocked], [1, false, NO_NETWORK, false], message);
  }
});
