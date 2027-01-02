// The runs manager with the fake claude and the fake job-search folder: queue, lanes, cancel, timeout, restart,
// log caps, run folder files, argv, proposals. Never the real claude, never the network. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude, CANNED_STREAM } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { checkProposal } from '../src/run/run-support.mjs';
import { writeSettings } from '../src/run/claude.mjs';

const claudeKind = (extra = {}) => ({
  name: 'k', lane: 'claude', timeoutMs: 20000,
  build: (p) => ({ program: 'claude', prompt: `Made-up prompt ${p.n ?? ''}`, scope: p.scope ?? 'localReadOnly', label: 'Made-up Claude run' }),
  finalize: () => ({ artifacts: { 'report.md': '# Made-up report' }, proposal: null }),
  ...extra,
});
const scanKind = { name: 's', lane: 'scan', timeoutMs: 20000, build: () => ({ program: 'node', key: 'scanAtsFull', args: ['--x'], label: 'Made-up scan' }), finalize: () => ({}) };

function setup({ kinds, claude = {}, ...o } = {}) {
  const f = makeFakeRoot();
  const stateDir = join(f.dataDir, 'ui-state');
  const fc = makeFakeClaude(f.root, claude);
  const changes = [];
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds: kinds ?? { k: claudeKind(), s: scanKind }, onChange: (c) => changes.push(c.active), killGraceMs: 200, ...o });
  return { f, fc, runs, stateDir, changes };
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 25)); } };
const done = (runs, id) => wait(() => !['queued', 'running'].includes(runs.get(id).status));

test('a Claude run goes through the fake claude: argv, run folder files, cost, and the data root is named', async () => {
  const { f, fc, runs, stateDir } = setup();
  const { run } = runs.start('k', { n: 1 });
  await done(runs, run.id);
  const r = runs.get(run.id);
  assert.equal(r.status, 'done');
  assert.equal(r.cost.usd, 0.01);
  assert.equal(r.label, 'Made-up Claude run');
  const dir = join(stateDir, 'runs', run.id);
  for (const n of ['meta.json', 'prompt.txt', 'events.ndjson', 'output.md', 'report.md']) assert.ok(existsSync(join(dir, n)), n);
  assert.equal(readFileSync(join(dir, 'output.md'), 'utf8'), 'Made-up answer from the fake Claude.');
  assert.equal(JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')).status, 'done');
  const [call] = fc.calls();
  assert.equal(call.cwd, f.jobSearchDir);
  const a = call.argv;
  assert.ok(a.includes('--strict-mcp-config'));
  assert.equal(a[a.indexOf('--add-dir') + 1], join(f.dataDir, 'career'));
  for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'Task']) assert.ok(a[a.indexOf('--disallowedTools') + 1].split(',').includes(t), t);
  assert.match(a[a.indexOf('-p') + 1], /Made-up prompt 1/);
  assert.match(a[a.indexOf('-p') + 1], new RegExp(join(f.dataDir, 'career')));
  assert.equal(runs.events(run.id).some((e) => e.type === 'text'), true);
  assert.equal(runs.readFile(run.id, '../meta.json'), null);
  assert.equal(runs.readFile(run.id, 'output.md'), 'Made-up answer from the fake Claude.');
});

test('the claude program path never comes from a request or a kind', async () => {
  const evil = claudeKind({ build: (p) => ({ program: 'claude', claudePath: '/bin/sh', path: '/bin/sh', args: ['-c', 'echo hi'], prompt: 'x', scope: 'persisting', label: p.claudePath }) });
  const { fc, runs } = setup({ kinds: { k: evil } });
  const { run } = runs.start('k', { claudePath: '/bin/sh', program: '/bin/sh', claude: '/bin/sh' });
  await done(runs, run.id);
  assert.equal(runs.get(run.id).status, 'done');
  const [call] = fc.calls();
  assert.equal(call.argv.includes('-c'), false);
  assert.ok(call.argv[call.argv.indexOf('--allowedTools') + 1].split(',').every((r) => /^(Read|Glob|Grep)\(\/\/.+\/\*\*\)$/.test(r))); // "persisting" is not a scope: narrowest used, folders only
  // a program outside the temp folder is refused while tests run
  const f = makeFakeRoot();
  const r2 = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: '/bin/sh', kinds: { k: claudeKind() } });
  const s = r2.start('k', {});
  await done(r2, s.run.id);
  assert.equal(r2.get(s.run.id).status, 'failed');
  assert.match(r2.get(s.run.id).error, /outside the temp folder/);
  // a missing program is a plain failure
  const r3 = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: join(f.root, 'none'), kinds: { k: claudeKind() } });
  const t = r3.start('k', {});
  await done(r3, t.run.id);
  assert.match(r3.get(t.run.id).error, /not installed on this computer/);
});

test('queue order and lanes: one Claude run at a time, a scan runs beside it, queued position shown', async () => {
  const { runs } = setup({ claude: { delayMs: 400 }, lanes: { claude: 1 } });
  const a = runs.start('k', { n: 1 }).run;
  const b = runs.start('k', { n: 2 }).run;
  const s = runs.start('s', {}).run;
  assert.equal(runs.get(a.id).status, 'running');
  assert.equal(runs.get(b.id).status, 'queued');
  assert.equal(runs.get(b.id).position, 1);
  assert.equal(runs.get(s.id).status, 'running'); // other lane
  await done(runs, b.id);
  assert.ok(runs.get(a.id).endedAt <= runs.get(b.id).startedAt, 'b started after a ended');
  assert.equal(runs.get(s.id).status, 'done');
  assert.deepEqual(runs.list().map((r) => r.id), [b.id, a.id, s.id].sort().reverse());
});

test('the Claude lane can be widened to 2 in the settings', async () => {
  const { runs, stateDir } = setup({ claude: { delayMs: 600 } });
  writeSettings(stateDir, { claudeLanes: 2 });
  const a = runs.start('k', { n: 1 }).run;
  const b = runs.start('k', { n: 2 }).run;
  const c = runs.start('k', { n: 3 }).run;
  assert.deepEqual([runs.get(a.id).status, runs.get(b.id).status, runs.get(c.id).status], ['running', 'running', 'queued']);
  await done(runs, c.id);
});

test('cancel: a running run is killed and stays Cancelled, a queued run is removed and never starts', async () => {
  const { fc, runs } = setup({ claude: { delayMs: 5000 }, lanes: { claude: 1 } });
  const a = runs.start('k', { n: 1 }).run;
  const b = runs.start('k', { n: 2 }).run;
  await wait(() => fc.calls().length === 1);
  assert.equal(runs.cancel(b.id).run.status, 'cancelled');
  const t0 = Date.now();
  assert.equal(runs.cancel(a.id).run.status, 'cancelled');
  assert.ok(Date.now() - t0 < 1000);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(runs.get(a.id).status, 'cancelled');
  assert.equal(runs.get(b.id).status, 'cancelled');
  assert.equal(fc.calls().length, 1); // b never started
  assert.equal(runs.cancel(a.id).ok, false);
  assert.equal(runs.cancel('nope').ok, false);
});

test('timeout kills the run (SIGTERM then SIGKILL) and marks it failed with a hint', async () => {
  const { runs } = setup({ claude: { delayMs: 5000 }, timeoutMs: 300 });
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  assert.equal(runs.get(a.id).status, 'failed');
  assert.match(runs.get(a.id).error, /took too long/);
  assert.equal(runs.hint(a.id).kind, 'timeout');
});

test('a failed Claude run shows a plain error; a result error is read', async () => {
  const bad = [{ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Not logged in. Please sign in.' }];
  const { runs } = setup({ claude: { lines: bad, exit: 1 } });
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  assert.equal(runs.get(a.id).status, 'failed');
  assert.match(runs.get(a.id).error, /Not logged in/);
  assert.equal(runs.hint(a.id).kind, 'auth');
});

test('restart: runs left queued or running become Interrupted, finished runs are kept', async () => {
  const { runs, stateDir, f } = setup();
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  const id = '20261209-101500-0123abcd';
  mkdirSync(join(stateDir, 'runs', id), { recursive: true });
  writeFileSync(join(stateDir, 'runs', id, 'meta.json'), JSON.stringify({ id, kind: 'k', lane: 'claude', status: 'running', params: {}, createdAt: '2026-12-09T10:15:00Z' }));
  const again = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: { k: claudeKind() } });
  assert.equal(again.get(id).status, 'interrupted');
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'runs', id, 'meta.json'), 'utf8')).status, 'interrupted');
  assert.equal(again.get(a.id).status, 'done');
  assert.equal(again.hint(id).kind, 'interrupted');
});

test('log cap: events stop at the limit with one note', async () => {
  const lines = Array.from({ length: 200 }, (_, i) => ({ type: 'assistant', message: { content: [{ type: 'text', text: `Made-up line ${i} ${'x'.repeat(100)}` }] } }));
  const { runs, stateDir } = setup({ claude: { lines: [...lines, ...CANNED_STREAM] }, maxEventBytes: 3000 });
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  const text = readFileSync(join(stateDir, 'runs', a.id, 'events.ndjson'), 'utf8');
  assert.ok(text.length < 3400);
  assert.equal((text.match(/size limit/g) || []).length, 1);
  assert.equal(runs.get(a.id).status, 'done'); // the result still counted
});

test('a node run uses only a long job script on the list and captures its output', async () => {
  const { runs, f } = setup();
  const a = runs.start('s', {}).run;
  await done(runs, a.id);
  assert.equal(runs.get(a.id).status, 'done');
  assert.equal(runs.get(a.id).cli, 'node');
  assert.equal(f.calls()[0].script, 'scan-ats-full.mjs');
  const bad = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: { s: { ...scanKind, build: () => ({ program: 'node', key: 'setStatus', args: [] }) }, t: { ...scanKind, build: () => ({ program: 'sh', args: [] }) } } });
  const x = bad.start('s', {}).run;
  await done(bad, x.id);
  assert.match(bad.get(x.id).error, /not on the list/);
  const y = bad.start('t', {}).run;
  await done(bad, y.id);
  assert.equal(bad.get(y.id).status, 'failed');
});

test('a stub kind that is not built fails with a plain message', async () => {
  const stub = { name: 'e', lane: 'claude', build: () => ({ error: 'This run kind is not built yet' }) };
  const { runs } = setup({ kinds: { e: stub } });
  const a = runs.start('e', {}).run;
  await done(runs, a.id);
  assert.equal(runs.get(a.id).error, 'This run kind is not built yet');
});

test('proposals: only listed write kinds, saved as proposal.json, applied once and only after a claim', async () => {
  assert.equal(checkProposal({ title: 't', sentence: 's', steps: [{ kind: 'rm-rf', params: {} }] }), null);
  assert.equal(checkProposal({ title: 't', sentence: 's', steps: [] }), null);
  assert.equal(checkProposal({ title: 't', sentence: 's', steps: [{ kind: 'constructor' }] }), null);
  assert.ok(checkProposal({ title: 't', sentence: 's', steps: [{ kind: 'setStatus', params: { row: 1 } }] }));
  const prop = { title: 'Made-up title', sentence: 'Set row 1.', steps: [{ kind: 'setStatus', params: { row: 1, status: 'Applied' } }] };
  const { runs, stateDir } = setup({ kinds: { k: claudeKind({ finalize: () => ({ proposal: prop }) }), n: claudeKind({ finalize: () => ({}) }), x: claudeKind({ finalize: () => ({ proposal: { title: 'a', sentence: 'b', steps: [{ kind: 'evil', params: {} }] } }) }) } });
  const bad = runs.start('x', {}).run;
  await done(runs, bad.id);
  assert.equal(runs.get(bad.id).status, 'failed');
  assert.equal(existsSync(join(stateDir, 'runs', bad.id, 'proposal.json')), false);
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  assert.equal(runs.get(a.id).hasProposal, true);
  assert.deepEqual(runs.proposal(a.id).steps, prop.steps);
  // the claim, then finishApply: success keeps the proposal taken, a refusal before any step gives it back
  assert.equal(runs.claimApply(a.id), '');
  runs.finishApply(a.id, { ok: true, failedAt: null });
  assert.equal(runs.get(a.id).appliedLogId, 'applied');
  assert.equal(runs.claimApply(a.id), 'This proposal was already applied.');
  assert.match(runs.claimApply('20261209-000000-00000000'), /not known/);
  const b = runs.start('k', {}).run;
  await done(runs, b.id);
  assert.equal(runs.claimApply(b.id), '');
  assert.equal(runs.get(b.id).appliedLogId, 'applying');
  runs.finishApply(b.id, { ok: false, busy: true, failedAt: null });
  assert.equal(runs.get(b.id).appliedLogId, null);
  assert.equal(runs.claimApply(b.id), '');
  runs.finishApply(b.id, { ok: false, busy: false, failedAt: 0 });
  assert.equal(runs.get(b.id).appliedLogId, null);
  assert.equal(runs.claimApply(b.id), '');
  runs.finishApply(b.id, { ok: false, busy: false, failedAt: 1 }); // a step ran: stays taken
  assert.equal(runs.get(b.id).appliedLogId, 'applied');
  // a run without a proposal cannot be claimed
  const c = runs.start('n', {}).run;
  await done(runs, c.id);
  assert.match(runs.claimApply(c.id), /no proposal/);
});

test('onChange counts only active runs', async () => {
  const { runs, changes } = setup();
  const a = runs.start('k', {}).run;
  await done(runs, a.id);
  assert.ok(changes.includes(1));
  assert.equal(changes.at(-1), 0);
  runs.shutdown();
});

test('a data folder outside the temp folder is refused while tests run, and nothing starts', async () => {
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root, {});
  const runs = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: '/usr', claudePath: fc.path, kinds: { k: claudeKind(), s: scanKind }, killGraceMs: 200 });
  const { run } = runs.start('k', { n: 1 });
  await done(runs, run.id);
  assert.equal(runs.get(run.id).status, 'failed');
  assert.match(runs.get(run.id).error, /data folder outside the temp folder/);
  assert.equal(fc.calls().length, 0);
});
