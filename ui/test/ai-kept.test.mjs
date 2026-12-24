// Work that starts several runs over time keeps the AI it began with: "Apply for me", pasted job lists and the answer to
// a question about a reminder. The AI goes in one way only, the third argument of runs.start. Made-up data, no real AI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { world, settled, EMP } from './one-click-world.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createOneClick } from '../src/run/one-click.mjs';
import { createPasteRun } from '../src/run/paste-run.mjs';
import { createPasteApply } from '../src/run/paste-apply.mjs';
import { createTasksWiring } from '../src/tasks/wiring.mjs';
import { parseStreamLine } from '../src/run/stream.mjs';
import { WRITE_KIND } from '../src/run/one-click-events.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'ownbuddy-kept-')); temps.push(d); return d; };
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };

// Adds aiFor to a made-up runs manager and keeps what each start was given.
function watch(runs, chosen = { ai: 'fake' }) {
  const seen = [];
  const start = runs.start.bind(runs);
  runs.start = (kind, params, keep) => { seen.push({ kind, ai: keep?.ai }); return start(kind, params); };
  runs.aiFor = () => chosen.ai;
  return { seen, chosen };
}

test('the runs manager: the AI given by the app is used, a request\'s own words are not, and the current choice can be asked', async () => {
  const f = makeFakeRoot();
  const stateDir = join(f.dataDir, 'ui-state');
  const fc = makeFakeClaude(f.root);
  const fake = { id: 'fake', label: 'Fake AI', can: ['text'], missing: '', find: () => ({ path: fc.path }), plan: (b, o) => ({ argv: ['--fake'], cwd: o.jobSearchDir, cleanup: () => {} }), parseLine: parseStreamLine, hint: () => null };
  const kinds = { 'letter-ask': { name: 'letter-ask', lane: 'claude', build: () => ({ program: 'claude', prompt: 'Made-up', scope: 'noTools' }), finalize: () => ({}) } };
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds, providers: { fake } });
  assert.equal(runs.aiFor('letter-ask'), 'claude');
  const given = runs.start('letter-ask', {}, { ai: 'fake' }).run;
  const asked = runs.start('letter-ask', { ai: 'fake' }).run;
  await wait(() => [given, asked].every((r) => runs.get(r.id).status === 'done'));
  assert.deepEqual([runs.get(given.id).cli, runs.get(asked.id).cli], ['fake', 'claude']);
  writeFileSync(join(stateDir, 'settings.json'), '{"ai":"odd"}');
  assert.equal(runs.aiFor('letter-ask'), '');
});

test('work from before there was a choice stays with Claude, and a choice that cannot be used is never taken for old work', async () => {
  const f = makeFakeRoot();
  const stateDir = join(f.dataDir, 'ui-state');
  const fc = makeFakeClaude(f.root);
  const fake = { id: 'fake', label: 'Fake AI', can: ['text'], missing: '', find: () => ({ path: fc.path }), plan: (b, o) => ({ argv: ['--fake'], cwd: o.jobSearchDir, cleanup: () => {} }), parseLine: parseStreamLine, hint: () => null };
  const kinds = {
    'letter-ask': { name: 'letter-ask', lane: 'claude', build: () => ({ program: 'claude', prompt: 'Made-up', scope: 'noTools' }), finalize: () => ({}) },
    'scan-free': { name: 'scan-free', lane: 'script', build: () => ({ error: 'not started here' }), finalize: () => ({}) },
  };
  const save = (id, kind, more) => { mkdirSync(join(stateDir, 'runs', id), { recursive: true }); writeFileSync(join(stateDir, 'runs', id, 'meta.json'), JSON.stringify({ id, kind, lane: kinds[kind].lane, status: 'failed', params: {}, createdAt: '2026-01-01T00:00:00Z', ...more })); };
  const [old, unusable, scan] = ['a', 'b', 'c'].map((c) => `20260101-000000-${c.repeat(8)}`);
  save(old, 'letter-ask', {});
  save(unusable, 'letter-ask', { ai: null });
  save(scan, 'scan-free', {});
  writeFileSync(join(stateDir, 'settings.json'), '{"ai":{"default":"fake"}}');
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds, providers: { fake } });
  const aiOf = (from) => { const r = runs.start('letter-ask', {}, from); return r.ok ? r.run.ai : r.error; };
  assert.equal(aiOf({ after: old }), 'claude', 'Try again of an old run');
  assert.equal(aiOf({ ai: undefined }), 'claude', 'an old job or pasted list');
  assert.equal(aiOf({ after: unusable }), 'fake', 'a run whose choice could not be used takes the current one');
  assert.equal(aiOf(undefined), 'fake', 'new work');
  assert.equal(runs.get(scan).ai, null, 'a run without AI is not given one');
  writeFileSync(join(stateDir, 'settings.json'), '{"ai":"odd"}');
  assert.match(aiOf({ ai: '' }), /could not be understood/, 'a job made while the choice could not be used is refused, not sent to Claude');
  await wait(() => runs.list().every((r) => !['queued', 'running'].includes(r.status)));
});

test('Apply for me: the AI is saved on the job when confirmed and every later run gets it, also after a restart', async () => {
  const w = world();
  const { seen, chosen } = watch(w.runs);
  const { id } = w.oc.start({ url: EMP, ai: 'from-a-request' });
  await settled();
  assert.equal(w.store.get(id).ai, 'fake');
  chosen.ai = 'claude';
  const check = w.find('employer-check');
  w.files.set(`${check.id}/employer.json`, JSON.stringify({ verdict: 'employer_url', url: EMP, live: 'open' }));
  Object.assign(check, { status: 'done' });
  await w.oc.onSettled({ ...check });
  await w.oc.stop(id);
  const again = createOneClick({ stateDir: w.stateDir, dataDir: w.dataDir, runs: w.runs, runWriteSequence: async () => ({ ok: true }), appendLog() {} });
  assert.equal(again.retry(id, 'fetch').ok, true);
  await settled();
  assert.deepEqual(seen.map((s) => [s.kind, s.ai]), [['employer-check', 'fake'], ['evaluate', 'fake'], ['evaluate', 'fake']]);
});

test('Apply for me: a job saved before this change has no AI, and its runs are given none', async () => {
  const w = world();
  const { seen } = watch(w.runs);
  const id = w.seed({ patch: { stopStep: 'read' }, steps: { read: { status: 'stopped' } } });
  assert.equal(w.oc.retry(id, 'read').ok, true);
  await settled();
  assert.deepEqual(seen, [{ kind: 'apply-read', ai: undefined }]);
  assert.equal('ai' in w.store.get(id), false);
});

test('Apply for me: a job made while the choice cannot be used says so, and is not taken for an older job', async () => {
  const w = world();
  const { seen } = watch(w.runs, { ai: '' });
  const { id } = w.oc.start({ url: EMP });
  await settled();
  assert.equal(w.store.get(id).ai, '');
  assert.deepEqual(seen.map((s) => s.ai), ['']);
});

const JOBS = [{ title: 'Engineer', company: 'Brightpay', location: 'Berlin', posted: '', url: '' }];
function pasteWorld() {
  const dir = temp();
  const list = [];
  const runs = {
    start(kind, params) { const r = { id: `20261219-120000-abcdef0${list.length}`, kind, params, status: 'running' }; list.push(r); return { ok: true, run: r }; },
    get: (id) => list.find((r) => r.id === id) ?? null, list: () => list, readFile: () => JSON.stringify({ verdict: 'found', employerUrl: 'https://jobs.example.com/b/1', live: 'open' }),
  };
  const make = () => createPasteRun({ stateDir: join(dir, 'ui-state'), dataDir: dir, runs });
  return { dir, list, runs, make };
}

test('a pasted list: the AI is saved when the list is confirmed and used for each job, also after a restart', () => {
  const p = pasteWorld();
  const { seen, chosen } = watch(p.runs);
  const made = p.make().create({ jobs: JOBS, ignored: [], extra: [], total: 1 });
  assert.equal(made.ai, 'fake');
  chosen.ai = 'claude';
  p.make().onSettled({ ...p.list[0], status: 'done' });
  assert.deepEqual(seen.map((s) => [s.kind, s.ai]), [['employer-check', 'fake'], ['evaluate', 'fake']]);
});

test('a pasted list made while the choice cannot be used says so, and is not taken for an older list', () => {
  const p = pasteWorld();
  const { seen } = watch(p.runs, { ai: '' });
  assert.equal(p.make().create({ jobs: JOBS, ignored: [], extra: [], total: 1 }).ai, '');
  assert.deepEqual(seen, [{ kind: 'employer-check', ai: '' }]);
});

test('the apply queue hands the list\'s AI to Apply for me, and none for an older list', async () => {
  for (const ai of ['fake', undefined]) {
    const list = { id: 'l', status: 'applying', order: [0], ...(ai ? { ai } : {}), items: [{ i: 0, url: '', employerUrl: EMP, company: 'Brightpay', title: 'Engineer', scoreRun: 'r', value: 4.5, apply: { status: 'queued' } }] };
    const given = [];
    const store = { get: () => list, update: () => list, list: () => [list] };
    const oneClick = { list: () => [], get: () => null, start: (input, keep) => { given.push(keep); return { ok: true, id: 'j' }; } };
    const runs = { readFile: () => '', get: () => ({ status: 'done', hasProposal: true, appliedLogId: null }), proposal: () => ({ sentence: 's', steps: [{ kind: WRITE_KIND.save, params: {} }] }), claimApply: () => '', finishApply: () => {} };
    const deps = { runs, dataDir: temp(), jobSearchDir: temp(), appendLog() {}, runWriteSequence: async () => ({ ok: true, results: [{ data: { num: '1' } }], changed: [] }), wait: async () => {}, busyMs: 0, busyTries: 1 };
    mkdirSync(join(deps.dataDir, 'career', 'data'), { recursive: true });
    writeFileSync(join(deps.dataDir, 'career', 'data', 'applications.md'), `| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-19 | Brightpay | direct | Engineer | 4.5/5 | Evaluated | no | [001](reports/001.md) | ${EMP} |\n`);
    await createPasteApply({ pasteRun: { store }, oneClick, deps }).tick();
    assert.deepEqual(given, [{ ai }]);
  }
});

test('the answer to a question about a reminder names the first run', async () => {
  const ID = '20261218-090000-abcdef12';
  const first = { id: ID, kind: 'reminder-draft', status: 'done', params: { text: 'call' }, ai: 'fake' };
  const given = [];
  const runs = { get: () => first, list: () => [first], readFile: (id, name) => (name === 'ask.json' ? '{"ask":"Which day?","options":[]}' : null), start: (kind, params, keep) => { given.push(keep); return { ok: true, run: { id: 'x' } }; } };
  const dir = temp();
  const w = createTasksWiring({ dataDir: dir, stateDir: join(dir, 'ui-state'), getRuns: () => runs, claudeReady: () => true, today: () => '2026-12-18' });
  const body = Buffer.from('answer=friday&ai=claude&csrf=tok');
  const req = Readable.from([body]);
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  const out = {};
  await w.post(req, { writeHead: (s) => { out.status = s; }, end() {}, setHeader() {} }, `/tasks/answer/${ID}`, { csrf: 'tok', headers: {}, send: (s, t) => { out.status = `${s} ${t}`; } });
  assert.equal(out.status, 303);
  assert.deepEqual(given, [{ after: ID }]);
});
