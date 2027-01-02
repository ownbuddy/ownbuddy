// Follow-ups stay with the AI that was asked first, and the refusals around the choice of AI. Real runs manager, real
// pages' write paths, a made-up second AI (the fake Claude program, marked --fake). Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { createPasteRun } from '../src/run/paste-run.mjs';
import { createTasksWiring } from '../src/tasks/wiring.mjs';
import { createStudyWiring } from '../src/study-wiring.mjs';
import { createPeopleWiring } from '../src/people-wiring.mjs';
import { createExpensesWiring } from '../src/expenses-wiring.mjs';
import { createNotesClaude } from '../src/notes-claude-wiring.mjs';
import { createCareerClaude } from '../src/career-claude-wiring.mjs';
import { makeActions } from '../src/actions/runs.mjs';
import { actions as signIn } from '../src/actions/signin.mjs';
import { registryFor } from '../src/run/providers/index.mjs';

const roots = [];
after(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }); });
const ASK = JSON.stringify({ ask: 'Which day?', choices: [] });
const TODAY = '2026-12-18';
const CHAT = '00000000-0000-4000-8000-000000000001';
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const note = (name, scope = 'noTools') => ({ name, lane: 'claude', build: () => ({ program: 'claude', prompt: 'Made-up', scope }), finalize: () => ({}) });

// kinds: the real ones, so each page reads the question back as it does in the app.
function setup({ settings, kinds = RUN_KINDS, solo = false } = {}) {
  const f = makeFakeRoot();
  roots.push(f.root);
  const stateDir = join(f.dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, 'settings.json');
  if (settings !== undefined) writeFileSync(path, settings);
  const fc = makeFakeClaude(f.root);
  const fake = { id: 'fake', label: 'Fake AI', can: ['text', 'files', 'web'], missing: '', find: () => ({ path: fc.path }), plan: (b, o) => ({ argv: ['--fake'], cwd: o.jobSearchDir, cleanup: () => {} }),
    parseLine: () => [{ type: 'result', ok: true, subtype: 'success', text: ASK, usd: null, tokens: null }], hint: () => null };
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds, providers: solo ? undefined : { fake }, registry: solo ? registryFor('linux') : undefined, today: TODAY });
  const use = (id) => writeFileSync(path, JSON.stringify({ ai: { default: id } }));
  const end = async (id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
  return { f, fc, runs, use, end, stateDir, path, dataDir: f.dataDir };
}

// A page sends the AI it named with its form (named-ai); '' is the made-up AI, which has no words of its own.
const NAMED = { 'named-ai': '' };
async function post(wiring, path, fields = {}) {
  const body = Buffer.from(new URLSearchParams({ ...fields, csrf: 'tok' }).toString());
  const req = Readable.from([body]);
  req.method = 'POST';
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  const out = {};
  const run = wiring.post ?? wiring.handle; // the tasks wiring names it post, the module wirings handle
  await run(req, { writeHead: (s, h) => { out.to = h.Location ?? h.location; }, end() {}, setHeader() {} }, path, { csrf: 'tok', headers: {}, send: (s, type, text) => { out.error = `${s} ${text ?? type}`; }, page: (s) => { out.error = String(s); } });
  assert.equal(out.error, undefined);
  return out.to;
}

// Asks on the fake AI, switches to Claude, follows up, and checks the follow-up also went to the fake AI.
async function follows(kind, params, follow) {
  const x = setup();
  x.use('fake');
  const first = x.runs.start(kind, params).run;
  const done = await x.end(first.id);
  assert.deepEqual([done.status, done.cli], ['done', 'fake'], done.error);
  x.use('claude');
  await follow(x, first.id);
  await wait(() => x.runs.list().length === 2);
  const next = await x.end(x.runs.list().find((r) => r.id !== first.id).id);
  assert.deepEqual([next.kind, next.ai, next.cli], [kind, 'fake', 'fake']);
}
const deps = (x, make) => make({ dataDir: x.dataDir, rootDir: x.f.root, stateDir: x.stateDir, getRuns: () => x.runs, today: () => TODAY, claudeReady: () => true, modules: () => ({ learn: true, people: true, expenses: true }) });

test('reminders: the answer to a question stays with the first AI', () => follows('reminder-draft', { text: 'call the dentist' },
  (x, id) => post(deps(x, createTasksWiring), `/tasks/answer/${id}`, { answer: 'Friday', ...NAMED })));
test('study notes: the answer to a question stays with the first AI', () => follows('learn-ask', { text: 'indexes', topics: [] },
  (x, id) => post(deps(x, createStudyWiring), `/learn/answer/${id}`, { answer: 'SQL', ...NAMED })));
test('friends and family: the answer to a question stays with the first AI', () => follows('people-ask', { text: 'gift ideas', people: [] },
  (x, id) => post(deps(x, createPeopleWiring), `/people/answer/${id}`, { answer: 'Sam', ...NAMED })));
test('expenses: the answer to a question stays with the first AI', () => follows('expense-ask', { text: 'lunch', home: 'EUR', cats: [], months: [], today: TODAY },
  (x, id) => post(deps(x, createExpensesWiring), `/expenses/answer/${id}`, { answer: 'ten euros', ...NAMED })));
test('the assistant: the next message of a chat stays with the first AI', () => follows('assistant', { message: 'hello', chatId: CHAT },
  (x) => makeActions()['run-start'].confirmed({ args: { kind: 'assistant', params: { message: 'and then?', chatId: CHAT } } }, { runs: x.runs })));
test('Try again, on the tasks page and after signing in, stays with the first AI', async () => {
  await follows('reminder-draft', { text: 'call' }, (x, id) => signIn['signin-retry'].runDirect({ runId: id }, { runs: { get: () => ({ ...x.runs.get(id), status: 'failed', error: 'not logged in' }), start: x.runs.start }, signIn: { forget() {} } }));
});

test('Try again on the tasks page, and "again" on an expense question that stopped, keep the first AI', async () => {
  for (const [kind, params, again] of [
    ['reminder-draft', { text: 'call' }, (x, id) => post(deps(x, createTasksWiring), `/tasks/retry/${id}`, NAMED)],
    ['expense-ask', { text: 'lunch', home: 'EUR', cats: [], months: [], today: TODAY }, (x, id) => post(deps(x, createExpensesWiring), `/expenses/again/${id}`, NAMED)],
  ]) {
    const x = setup();
    x.use('fake');
    const first = x.runs.start(kind, params).run;
    x.runs.cancel(first.id);
    x.use('claude');
    await again(x, first.id);
    await wait(() => x.runs.list().length === 2);
    const next = x.runs.list().find((r) => r.id !== first.id);
    assert.deepEqual([next.kind, next.ai], [kind, 'fake'], kind);
    for (const r of x.runs.list()) await x.end(r.id);
  }
});

test('notes and study notes: Try again after a stopped task stays with the first AI', async () => {
  for (const [kind, params, again] of [
    ['notes-ask', { topic: 'garden', question: 'When?' }, (x, id) => { mkdirSync(join(x.dataDir, 'notes', 'garden'), { recursive: true }); writeFileSync(join(x.dataDir, 'notes', 'garden', 'notes.md'), '# Garden\n'); writeFileSync(join(x.dataDir, 'notes', 'index.md'), '| Topic | What it is | Folder | Last | Group | Status |\n|---|---|---|---|---|---|\n| Garden | made up | garden | 2026-01-10 | Personal | open |\n'); createNotesClaude({ dataDir: x.dataDir, getRuns: () => x.runs, today: () => TODAY, claudeReady: () => true }).act(`/notes/garden/answer/${id}/retry`, new URLSearchParams(NAMED)); }],
    ['learn-ask', { text: 'indexes', topics: [] }, (x, id) => post(deps(x, createStudyWiring), '/learn/ask', { text: 'indexes', after: id, ...NAMED })],
  ]) {
    const kinds = { [kind]: note(kind) };
    const x = setup({ kinds });
    x.use('fake');
    const first = x.runs.start(kind, params).run;
    x.runs.cancel(first.id);
    x.use('claude');
    await again(x, first.id);
    await wait(() => x.runs.list().length === 2);
    assert.equal(x.runs.list().find((r) => r.id !== first.id).ai, 'fake', kind);
    for (const r of x.runs.list()) await x.end(r.id);
  }
});

test('job hunt: Try again on a prep sheet, a message and an offer stays with the first AI', async () => {
  for (const [page, kind] of [['prep', 'interview-prep'], ['message', 'outreach-draft'], ['offer', 'offer-help']]) {
    const x = setup({ kinds: { [kind]: note(kind) } });
    mkdirSync(join(x.dataDir, 'career', 'data'), { recursive: true });
    writeFileSync(join(x.dataDir, 'career', 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Brightpay | Engineer | 4.0/5 | Offer | | | made up |\n');
    x.use('fake');
    const first = x.runs.start(kind, { n: '7' }).run;
    x.runs.cancel(first.id);
    x.use('claude');
    createCareerClaude({ dataDir: x.dataDir, getRuns: () => x.runs, today: () => TODAY, claudeReady: () => true }).act(`/career/applications/7/${page}/${first.id}/retry`, new URLSearchParams());
    assert.equal(x.runs.list().find((r) => r.id !== first.id)?.ai, 'fake', kind);
    for (const r of x.runs.list()) await x.end(r.id);
  }
});

test('study notes: only a run that did not finish can hand on its AI', async () => {
  const x = setup();
  x.use('fake');
  const done = await x.end(x.runs.start('learn-ask', { text: 'indexes', topics: [] }).run.id);
  x.use('claude');
  await post(deps(x, createStudyWiring), '/learn/ask', { text: 'something new', after: done.id });
  const next = x.runs.list().find((r) => r.id !== done.id);
  assert.equal(next.ai, 'claude');
  await x.end(next.id);
});

// Every place that starts a run, reviewed by hand: a run that goes on from an earlier one (Try again, an answer to a
// question, a queued step) must hand that run's AI on. A scan of the code's words cannot judge that, so any new or moved
// call fails here until someone has looked at it and updated the count. Counted: "x.start(" and the local helpers start(,
// startAsk( and startNext(, their definitions and comments included.
const REVIEWED_STARTS = {
  'actions/ai-app.mjs': 1,
  'actions/ai-choice.mjs': 3, // codex-check and copilot-check: always that AI, one fixed sentence; the look and the test of Ollama: always Ollama, nothing personal
  'actions/assistant.mjs': 2,
  'actions/cv-upload.mjs': 1,
  'actions/getting-ready.mjs': 1,
  'actions/notes.mjs': 1,
  'actions/one-click.mjs': 1,
  'actions/paste-jobs.mjs': 1,
  'actions/care.mjs': 1, // Back up now: the backup, a script without AI
  'actions/registry.mjs': 1,
  'actions/runs.mjs': 1,
  'actions/signin.mjs': 2,
  'care-wiring.mjs': 5, // backup and restore, scripts without AI: start(), runs.start('backup') and runs.start('restore')
  'career-claude-wiring.mjs': 3,
  'data/report-sections.mjs': 1,
  'expenses-wiring.mjs': 6,
  'letters-wiring.mjs': 2,
  'notes-claude-wiring.mjs': 4,
  'people-wiring.mjs': 3,
  'run/ai-choice.mjs': 1,
  'run/one-click-run.mjs': 2, // the step itself, and the cover letter started together with the CV, both with the AI of the job
  'run/one-click.mjs': 2,
  'run/paste-apply.mjs': 2,
  'run/paste-run.mjs': 3,
  'run/run-settle.mjs': 1,
  'run/runs.mjs': 4,
  'run/signin.mjs': 7,
  'speak-wiring.mjs': 2,
  'study-wiring.mjs': 5,
  'tasks/wiring.mjs': 5,
  'today/schedule.mjs': 1,
};

test('every call that starts a run is on the reviewed list', () => {
  const src = new URL('../src/', import.meta.url);
  const found = {};
  const hidden = [];
  for (const f of readdirSync(src, { recursive: true }).map(String).filter((n) => n.endsWith('.mjs')).sort()) {
    const text = readFileSync(new URL(f, src), 'utf8');
    const n = text.match(/\.start\s*(\?\.)?\(|(?<![.\w])start(Ask|Next)?\s*\(/g)?.length;
    if (n) found[f] = n;
    // ways to call it that the count would not see: taken out of the manager, or reached by its name as text
    const odd = text.match(/runs\w*(\(\))?\??\.start\b(?!\s*(\?\.)?\()|\{[^{}]*\bstart\b[^{}]*\}\s*=[^=>]|\[\s*['"`]start['"`]\s*\]/g);
    if (odd) hidden.push(`${f}: ${odd[0]}`);
  }
  assert.deepEqual(found, REVIEWED_STARTS);
  assert.deepEqual(hidden, []);
});

// The list above cannot see an { after } taken away from a call that is already on it, so the lines are scanned too.
// plan.run is a new task the person just confirmed, not an earlier run. The one call that may change the AI of an earlier
// run is the press of "Use Claude this time", which names Claude itself (codex-wrong.test.mjs).
test('no caller starts a run from an earlier run\'s params without naming that run', () => {
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true }).filter((f) => String(f).endsWith('.mjs'));
  const bad = files.flatMap((f) => readFileSync(new URL(String(f), src), 'utf8').split('\n')
    .filter((l) => /\bstart(Ask)?\(/.test(l) && /(?<!plan\.)\b(run|old)\.params\b/.test(l) && !/\{ after: /.test(l) && !(f === join('tasks', 'wiring.mjs') && l.includes("runs.start(run.kind, run.params, { ai: 'claude' })"))).map((l) => `${f}: ${l.trim().slice(0, 120)}`));
  assert.deepEqual(bad, []);
});

test('with a second AI, a settings file that is not a JSON object refuses only when it names Codex; else Claude runs', async () => {
  const broken = { 'no quotes': '{ai: {default: x}}', empty: '', blank: ' \n', 'cut off': '{"claudeLanes": 1,', list: '[]', word: 'null',
    'UTF-16': Buffer.from('\ufeff{"ai":{"default":"x"}}', 'utf16le') };
  const named = { 'no quotes': '{ai: {default: codex}}', 'cut off': '{"ai": "CODEX",', list: '["codex"]', word: '"Codex"', 'UTF-16': Buffer.from('\ufeff{"ai":{"default":"codex"}}', 'utf16le') };
  for (const [name, settings] of Object.entries(named)) assert.match(setup({ settings, kinds: { 'letter-ask': note('letter-ask') } }).runs.start('letter-ask', {}).error ?? '', /could not be understood.*Open Settings, AI/, name);
  for (const [name, settings] of Object.entries(broken)) {
    for (const solo of [false, true]) {
      const x = setup({ settings, kinds: { 'letter-ask': note('letter-ask') }, solo });
      const s = x.runs.start('letter-ask', {});
      assert.equal(s.ok, true, name);
      assert.equal((await x.end(s.run.id)).cli, 'claude', name);
    }
  }
});

test('"ai" written in other letters is refused as not understood, also with Claude alone', () => {
  for (const settings of ['{"Ai": {"default": "fake"}}', '{"AI": {}}', '{"ai": {}, "aI": {}}']) {
    for (const solo of [false, true]) assert.match(setup({ settings, solo, kinds: { 'letter-ask': note('letter-ask') } }).runs.start('letter-ask', {}).error ?? '', /could not be understood/, settings);
  }
});

test('a kind without an area: refused when there is an "ai" entry, Claude when there is none', async () => {
  const kinds = { 'new-kind': note('new-kind') };
  assert.match(setup({ kinds, settings: '{"ai":{"default":"fake"}}' }).runs.start('new-kind', {}).error, /does not know which part this task belongs to/);
  const x = setup({ kinds, settings: '{"claudeLanes":1}' });
  assert.equal((await x.end(x.runs.start('new-kind', {}).run.id)).cli, 'claude');
});

test('a pasted list shows why the AI choice refused a scoring, and keeps today\'s words for anything else', () => {
  const why = 'Your choice of AI in settings.json could not be understood.';
  for (const [refusal, shown] of [[{ ok: false, error: why, ai: true }, why], [{ ok: false, error: 'Something else' }, 'The scoring could not start.']]) {
    const x = setup({ solo: true });
    const list = [];
    const runs = { start: (kind, params) => { if (kind === 'evaluate') return refusal; const r = { id: '20261219-120000-abcdef01', kind, params, status: 'running' }; list.push(r); return { ok: true, run: r }; },
      get: (id) => list.find((r) => r.id === id) ?? null, list: () => list, readFile: () => JSON.stringify({ verdict: 'found', employerUrl: 'https://jobs.example.com/b/1', live: 'open' }) };
    const paste = createPasteRun({ stateDir: x.stateDir, dataDir: x.dataDir, runs });
    const made = paste.create({ jobs: [{ title: 'Engineer', company: 'Brightpay', location: '', posted: '', url: '' }], ignored: [], extra: [], total: 1 });
    paste.onSettled({ ...list[0], status: 'done' });
    assert.equal(paste.get(made.id).items[0].error, shown);
  }
});
