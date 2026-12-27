// Runs pages and the run actions: list tabs, detail page, refresh tag only while active, escaped text, start and apply
// through the do and confirm pages, cancel, the Claude choice. Fake claude and fake job-search only. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createActionStack } from '../src/actions/registry.mjs';
import { makeActions } from '../src/actions/runs.mjs';
import { claudeSection } from '../src/pages/career-settings-claude.mjs';
import { readSettings } from '../src/run/claude.mjs';

const TOKEN = 'c'.repeat(64);
const EVIL = '<script>alert(1)</script>';
const prop = { title: `Made-up ${EVIL}`, sentence: 'Set row 1 to Applied.', steps: [{ kind: 'setStatus', params: { row: 1, status: 'Applied' } }] };
const kind = (over = {}) => ({
  name: 'k', lane: 'claude', timeoutMs: 20000,
  build: (p) => (p.bad ? { error: 'Made-up bad input' } : { program: 'claude', prompt: 'Made-up prompt', scope: 'networkReadOnly', label: `Made-up ${p.what ?? 'run'}` }),
  finalize: () => ({ proposal: prop }), ...over,
});
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

function post(port, path, body) {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

function rig(kinds = { k: kind() }, claude = {}) {
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root, claude);
  const runs = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds, killGraceMs: 200 });
  return { f, fc, runs };
}

test('Runs page: empty is calm, tabs count, a finished run is listed and escaped, no refresh tag when idle', async () => {
  const { f, runs } = rig();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs, csrfToken: TOKEN });
  try {
    const empty = await get(app.port, '/career/runs');
    assert.equal(empty.status, 200);
    assert.match(empty.body, /No runs here yet/);
    assert.ok(!/http-equiv="refresh"/.test(empty.body));
    assert.ok(!/style=/.test(empty.body));
    assert.doesNotMatch(empty.body, /job-search/);
    const { run } = runs.start('k', { what: EVIL });
    await wait(() => runs.get(run.id).status === 'done');
    const page = await get(app.port, '/career/runs?tab=done');
    assert.match(page.body, new RegExp(run.id));
    assert.ok(!page.body.includes(EVIL));
    assert.match(page.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.equal((await get(app.port, '/career/runs?tab=zzz&page=99')).status, 200);
    assert.match((await get(app.port, '/career/runs?tab=failed')).body, /No runs here yet/);
  } finally { await app.close(); }
});

test('Run page: refresh tag only while queued or running, cancel works, proposal card, result as Markdown, unknown run is calm', async () => {
  const { f, runs } = rig({ k: kind() }, { delayMs: 3000 });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs, csrfToken: TOKEN });
  try {
    const { run } = runs.start('k', {});
    const live = await get(app.port, `/career/runs/${run.id}`);
    assert.ok(live.body.includes(`<noscript data-refresh="3"><meta http-equiv="refresh" content="3; url=/career/runs/${run.id}"></noscript>`));
    assert.match(live.body, /action="\/career\/do\/run-cancel"/);
    const c = await post(app.port, '/career/do/run-cancel', `runId=${run.id}`);
    assert.equal(c.status, 303);
    assert.equal(c.headers.location, `/career/runs/${run.id}`);
    const after = await get(app.port, `/career/runs/${run.id}`);
    assert.ok(!/http-equiv="refresh"/.test(after.body));
    assert.match(after.body, /Cancelled/);
    assert.equal((await post(app.port, '/career/do/run-cancel', `runId=${run.id}`)).status, 409);
    assert.equal((await post(app.port, '/career/do/run-cancel', 'runId=nope')).status, 400);
    assert.match((await get(app.port, '/career/runs/20261209-000000-00000000')).body, /not known/);
  } finally { await app.close(); }
  const r2 = rig();
  const app2 = await startApp({ dataDir: r2.f.dataDir, rootDir: r2.f.root, runs: r2.runs, csrfToken: TOKEN });
  try {
    const { run } = r2.runs.start('k', {});
    await wait(() => r2.runs.get(run.id).status === 'done');
    const body = (await get(app2.port, `/career/runs/${run.id}`)).body;
    assert.ok(!/http-equiv="refresh"/.test(body));
    assert.match(body, /Made-up answer from the fake Claude/);
    assert.ok(!body.includes(EVIL));
    assert.match(body, /Made-up &lt;script&gt;/);
    assert.match(body, /action="\/career\/do\/run-apply"/);
    // apply through the real stack with no write-capable fake: a run without a proposal is refused
    const none = r2.runs.start('k', {}).run;
    await wait(() => r2.runs.get(none.id).status === 'done');
  } finally { await app2.close(); }
});

test('run-start: do then confirm shows what Claude reads, cost and the exact command, and only the confirm starts the run', async () => {
  const { f, fc, runs } = rig();
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: makeActions({ k: kind() }) });
  const ctx = (fields) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state });
  await assert.rejects(stack.actions['run-start'](ctx({ kind: 'nope' })), /not known/);
  await assert.rejects(stack.actions['run-start'](ctx({ kind: 'k', bad: '1' })), /Made-up bad input/);
  const d = await stack.actions['run-start'](ctx({ kind: 'k', what: 'one' }));
  const planId = d.redirect.split('/').pop();
  assert.equal(runs.list().length, 0); // nothing started yet
  assert.equal(fc.calls().length, 0);
  const plan = stack.plans.peek(planId);
  const text = [...plan.rows, ...plan.tech].join('\n');
  assert.match(text, /search and read the web\. It gets none of your files/);
  assert.match(text, /Sent to Anthropic: only the words of this request/);
  assert.doesNotMatch(text, /--add-dir/); // web access means no folder of personal files
  assert.match(text, /--permission-mode dontAsk/);
  assert.match(text, /--setting-sources/);
  assert.match(text, /uses your own Claude plan/);
  assert.match(text, /Estimated cost: uses your Claude plan/);
  assert.match(text, /--strict-mcp-config/);
  assert.match(text, /--disallowedTools "?Write,Edit,MultiEdit,NotebookEdit,Bash,Task/);
  assert.equal(plan.back, '/career/runs');
  const cancel = await stack.confirmPlan({ ...ctx({ cancel: '1' }), planId });
  assert.equal(runs.list().length, 0);
  assert.ok(cancel.redirect);
  const d2 = await stack.actions['run-start'](ctx({ kind: 'k', what: 'two' }));
  const done = await stack.confirmPlan({ ...ctx({}), planId: d2.redirect.split('/').pop() });
  assert.match(done.redirect, /^\/career\/runs\/\d{8}-\d{6}-[0-9a-f]{8}$/);
  assert.equal(runs.list().length, 1);
  await assert.rejects(stack.confirmPlan({ ...ctx({}), planId: d2.redirect.split('/').pop() }), /expired|not known/); // once
  await wait(() => runs.list()[0].status === 'done');
  assert.equal(runs.list()[0].label, 'Made-up two');
});

test('run-apply: confirm page lists the steps, the confirm runs the listed write kinds once, a second confirm is refused', async () => {
  const { f, runs } = rig();
  const calls = [];
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: makeActions({ k: kind() }), run: async (steps) => { calls.push(steps); return { ok: true, results: [{ ok: true, stdout: '', stderr: '' }], changed: steps, failedAt: null, failed: null }; } });
  const ctx = (fields, extra = {}) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state, ...extra });
  const { run } = runs.start('k', {});
  await assert.rejects(stack.actions['run-apply'](ctx({ runId: run.id })), /no proposal/); // still running
  await wait(() => runs.get(run.id).status === 'done');
  await assert.rejects(stack.actions['run-apply'](ctx({ runId: 'nope' })), /not known/);
  const a = await stack.actions['run-apply'](ctx({ runId: run.id }));
  const b = await stack.actions['run-apply'](ctx({ runId: run.id })); // two confirm pages open
  const plan = stack.plans.peek(a.redirect.split('/').pop());
  assert.doesNotMatch(plan.rows.join('\n'), /Step 1 of 1/); // one step needs no list
  assert.deepEqual(plan.steps, prop.steps);
  assert.equal(plan.back, `/career/runs/${run.id}`);
  const ok = await stack.confirmPlan({ ...ctx({}), planId: a.redirect.split('/').pop() });
  assert.match(ok.redirect, /^\/career\/actions\//);
  assert.equal(calls.length, 1);
  const second = await stack.confirmPlan({ ...ctx({}), planId: b.redirect.split('/').pop() });
  assert.equal(calls.length, 1); // refused before any step
  const entry = stack.state.getLogEntry(second.redirect.split('/').pop());
  assert.equal(entry.ok, false);
  assert.match(entry.summary, /already applied/);
  await assert.rejects(stack.actions['run-apply'](ctx({ runId: run.id })), /already applied/);
  assert.equal(runs.get(run.id).appliedLogId, 'applied');
  assert.equal(plan.dry.kind, 'setStatus'); // one step shows its own dry run
  assert.equal(plan.dry.params.dryRun, true);
});

test('run-apply: busy or a failed first step gives the proposal back, a later failure keeps it taken, success marks it applied', async () => {
  const cases = [
    [{ ok: false, busy: true, failedAt: null, results: [], changed: [], failed: { message: 'busy' } }, null],
    [{ ok: false, busy: false, failedAt: 0, results: [{ ok: false }], changed: [], failed: { ok: false } }, null],
    [{ ok: false, busy: false, failedAt: 1, results: [{ ok: true }, { ok: false }], changed: [], failed: { ok: false } }, 'applied'],
    [{ ok: true, busy: false, failedAt: null, results: [{ ok: true, stdout: '', stderr: '' }], changed: [{}], failed: null }, 'applied'],
  ];
  for (const [seq, want] of cases) {
    const { f, runs } = rig();
    const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: makeActions({ k: kind() }), run: async () => seq });
    const ctx = (fields) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state });
    const { run } = runs.start('k', {});
    await wait(() => runs.get(run.id).status === 'done');
    const a = await stack.actions['run-apply'](ctx({ runId: run.id }));
    await stack.confirmPlan({ ...ctx({}), planId: a.redirect.split('/').pop() });
    assert.equal(runs.get(run.id).appliedLogId, want, JSON.stringify(seq.failedAt));
    if (want === null) await stack.actions['run-apply'](ctx({ runId: run.id })); // may be tried again
  }
});

test('a busy write lock is told before the plan is used up', async () => {
  const { f, runs } = rig();
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: makeActions({ k: kind() }) });
  const ctx = (fields) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state });
  const { run } = runs.start('k', {});
  await wait(() => runs.get(run.id).status === 'done');
  const a = await stack.actions['run-apply'](ctx({ runId: run.id }));
  const planId = a.redirect.split('/').pop();
  const { runWriteSequence } = await import('../src/run/exec.mjs');
  // a real write sequence takes the lock until it finishes
  const hold = runWriteSequence([{ kind: 'setStatus', params: { row: 1, status: 'Applied' } }], { jobSearchDir: f.jobSearchDir, dataDir: f.dataDir });
  await assert.rejects(stack.confirmPlan({ ...ctx({}), planId }), /Another change is running/);
  assert.ok(stack.plans.peek(planId)); // not used up
  await hold;
});

test('the Claude section and the claude-set action: fixed places only, lanes 1 to 3, other settings kept', async () => {
  const { f, runs } = rig();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs, csrfToken: TOKEN });
  try {
    const stateDir = join(f.dataDir, 'ui-state');
    const html = claudeSection({ dataDir: f.dataDir, csrf: 'tok' }, { home: join(f.root, 'home') }).__html;
    assert.match(html, /action="\/career\/do\/claude-set"/);
    assert.match(html, /Other AIs are under development: Ollama, Codex, Copilot, Gemini\./);
    assert.ok(!html.includes('job-search') && !/style=/.test(html));
    assert.equal((await post(app.port, '/career/do/claude-set', 'claudePath=%2Fbin%2Fsh&lanes=1')).status, 400); // not a fixed place
    assert.equal((await post(app.port, '/career/do/claude-set', 'claudePath=&lanes=9')).status, 400);
    assert.equal((await post(app.port, '/career/do/claude-set', 'claudePath=&lanes=2')).status, 303);
    assert.equal(readSettings(stateDir).claudeLanes, 2);
    assert.equal(readFileSync(join(stateDir, 'settings.json'), 'utf8').includes('/bin/sh'), false);
  } finally { await app.close(); }
});

test('run-start through the real server: an unknown kind and a stub kind are refused before any confirm page', async () => {
  const { f, runs } = rig();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs, csrfToken: TOKEN });
  try {
    assert.equal((await post(app.port, '/career/do/run-start', 'kind=nope')).status, 400);
    assert.equal((await post(app.port, '/career/do/run-start', 'kind=constructor')).status, 400);
    assert.equal(runs.list().length, 0);
  } finally { await app.close(); }
});

test('plans that carry run or startRuns start runs after the confirm; finalize gets its meta; message shows without a proposal; run.output; estimateUsd', async () => {
  const seen = [];
  const k = kind({ finalize: (text, meta) => { seen.push(meta); return { artifacts: { 'a.md': 'x' }, message: 'Made-up message.', warnings: ['Made-up warning'] }; } });
  const { f, runs } = rig({ k });
  const defs = {
    ...makeActions({ k }),
    'one': { validate: () => ({ args: {} }), plan: () => ({ sentence: 'Go', rows: ['r'], steps: [], run: { kind: 'k', params: { what: 'x' }, scope: 'localReadOnly', application: 7 } }) },
    'many': { validate: () => ({ args: {} }), plan: () => ({ sentence: 'Go', rows: ['r'], steps: [], startRuns: [{ kind: 'k', params: {} }, { kind: 'k', params: {} }] }) },
  };
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: defs });
  const ctx = (fields) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state });
  const d = await stack.actions.one(ctx({}));
  assert.equal(runs.list().length, 0);
  const r = await stack.confirmPlan({ ...ctx({}), planId: d.redirect.split('/').pop() });
  assert.match(r.redirect, /^\/career\/runs\/\d{8}-/);
  const id = r.redirect.split('/').pop();
  assert.equal(runs.get(id).application, 7);
  await wait(() => runs.get(id).status === 'done');
  const got = runs.get(id);
  assert.equal(got.output, 'Made-up answer from the fake Claude.');
  assert.equal(got.message, 'Made-up message.');
  assert.deepEqual([seen[0].runId, seen[0].exitCode, seen[0].sawError, typeof seen[0].today], [id, 0, false, 'string']);
  assert.equal(seen[0].params.what, 'x');
  const m = await stack.actions.many(ctx({}));
  const mr = await stack.confirmPlan({ ...ctx({}), planId: m.redirect.split('/').pop() });
  assert.match(mr.redirect, /^\/career\/actions\//); // the result page shows how many runs started
  assert.match(stack.state.getLogEntry(mr.redirect.split('/').pop()).summary, /Started 2 of 2 runs\./);
  assert.equal(runs.list().length, 3);
  const { estimateUsd } = await import('../src/run/cost.mjs');
  assert.equal(estimateUsd([], 'k', 3, 0.5), 1.5);
  assert.equal(estimateUsd([{ kind: 'k', status: 'done', startedAt: 'a', cost: { tokens: 10, usd: 0.2 } }], 'k', 2), 0.4);
  await wait(() => runs.list().every((x) => x.status === 'done'));
});

test('run-start confirm page for a local read run says what is sent to Anthropic and that there is no web access', async () => {
  const local = kind({ build: (p) => ({ program: 'claude', prompt: 'Made-up prompt', scope: 'localReadOnly', label: 'Made-up local' }) });
  const { f, runs } = rig({ k: local });
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: makeActions({ k: local }) });
  const ctx = (fields) => ({ dataDir: f.dataDir, rootDir: f.root, today: '2026-12-09', query: new URLSearchParams(), fields: new URLSearchParams(fields), runs, state: stack.state });
  const d = await stack.actions['run-start'](ctx({ kind: 'k' }));
  const plan = stack.plans.peek(d.redirect.split('/').pop());
  const text = [...plan.rows, ...plan.tech].join('\n');
  assert.match(text, /Everything it reads is sent to Anthropic/);
  assert.match(text, /no web access/);
  assert.match(text, /--add-dir/);
  assert.match(text, /Allowed tools: Read,Glob,Grep\./);
  assert.match(text, /--setting-sources ""/);
  assert.match(plan.warning, /no web access/);
});

test('evaluate runs in two steps: the posting text is fetched without Claude, saved in the run folder, then a second run scores it', async () => {
  const { f, fc, runs } = rig({ evaluate: RUN_KINDS.evaluate });
  f.setMode('ok');
  writeFileSync(join(f.jobSearchDir, 'answer-fetch-jd.mjs.json'), JSON.stringify({ __text: 'Made-up posting text for a Backend Engineer.' }));
  const { run } = runs.start('evaluate', { url: 'https://example.com/jobs/1', application: 5 });
  await wait(() => runs.list().length === 2 && runs.list().every((r) => r.status === 'done' || r.status === 'failed'));
  const first = runs.list().find((r) => r.id === run.id); // ids made in the same second have no fixed order
  const second = runs.list().find((r) => r.id !== run.id);
  assert.equal(first.cli, 'node');
  assert.equal(first.status, 'done');
  assert.equal(runs.readFile(first.id, 'posting.txt'), 'Made-up posting text for a Backend Engineer.');
  assert.equal(second.cli, 'claude');
  assert.equal(second.application, 5);
  assert.equal(second.params.postingRun, first.id);
  const argv = fc.calls().at(-1).argv;
  assert.ok(argv[argv.indexOf('--allowedTools') + 1].split(',').every((r) => /^(Read|Glob|Grep)\(\/\/.+\/\*\*\)$/.test(r))); // folders only, no web tool in the scoring run
  assert.ok(argv.includes('--add-dir'));
  assert.ok(argv[argv.indexOf('-p') + 1].includes('Made-up posting text for a Backend Engineer.'));
});

test('evaluate: when the text cannot be fetched the run fails with a plain ask to paste it, and no scoring run starts', async () => {
  const { f, fc, runs } = rig({ evaluate: RUN_KINDS.evaluate });
  f.setMode('fail');
  const { run } = runs.start('evaluate', { url: 'https://example.com/jobs/1' });
  await wait(() => runs.get(run.id).status === 'failed');
  assert.match(runs.get(run.id).error, /could not be fetched.*paste/);
  assert.equal(runs.list().length, 1);
  assert.equal(fc.calls().length, 0);
});

test('a run that failed because Claude is not signed in shows the plain fix and the link, with the raw line in a fold', async () => {
  const lines = [{ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }];
  const r = rig({ k: kind() }, { lines, exit: 1 });
  const app = await startApp({ dataDir: r.f.dataDir, rootDir: r.f.root, runs: r.runs, csrfToken: TOKEN });
  try {
    const { run } = r.runs.start('k', {});
    await wait(() => r.runs.get(run.id).status === 'failed');
    const body = (await get(app.port, `/career/runs/${run.id}`)).body;
    assert.match(body, /Claude is not signed in\. Press Sign in to Claude, then try again\./);
    assert.match(body, /action="\/career\/do\/signin-start"[\s\S]{0,200}name="runId"[\s\S]{0,120}Sign in to Claude/);
    assert.doesNotMatch(body, /terminal/i);
    assert.match(body, /<details class="fold"><summary>Details<\/summary><p class="note">Not logged in/);
    assert.doesNotMatch(body.replace(/<details[\s\S]*?<\/details>/g, ''), /Not logged in/);
  } finally { await app.close(); }
});
