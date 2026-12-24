// Task W0 (and the shared parts of R6 and R7): new routes, menu, draft route, run-cancel, allow-list checks,
// follow-up kinds, script reads, state run folders, runs manager fake. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, makeTemp } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { runScript, runWrite, WRITE_KINDS } from '../src/run/exec.mjs';
import { createScriptReads } from '../src/data/script-reads.mjs';
import { readRunFile } from '../src/run/exec-checks.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createState } from '../src/state.mjs';
import { createActionStack, DRAFT_NAMES } from '../src/actions/registry.mjs';
import { CAREER_MENU } from '../src/html.mjs';

const TOKEN = 'c'.repeat(64);
const RUN_ID = '20261209-101500-0123abcd';

function post(port, path, body = `csrf=${TOKEN}`, headers = {}) {
  return new Promise((ok, fail) => {
    const h = { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(body), ...headers };
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: h, setHost: false }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(body);
  });
}

const ROUTES = ['/career/runs', `/career/runs/${RUN_ID}`, '/career/settings', '/career/cv', '/career/applications/3/cv-studio', '/career/applications/3/cover-draft', '/career/scan',
  '/career/scan?tab=ai', '/career/apply-helper', '/career/analytics?view=insights', '/career/portals', '/career/documents', '/career/documents/abc/pdf',
  '/career/assistant', '/career/assistant/chat-1?page=%2Fcareer'];

test('every new route answers 200 with a stub, and the menu lists every item', async () => {
  const app = await startApp({});
  try {
    for (const p of ROUTES) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.doesNotMatch(r.body, /job-search/, p);
      for (const [href, label] of CAREER_MENU) assert.ok(r.body.includes(`href="${href}"`) && r.body.includes(label), `${p} menu ${label}`);
    }
    assert.equal((await get(app.port, '/career/runs/not-a-run')).status, 404);
    assert.equal((await get(app.port, '/career/documents/a%2Fb/pdf')).status, 404);
    const home = await get(app.port, '/career/settings');
    assert.match(home.body, /href="\/career\/assistant\?page=%2Fcareer%2Fsettings"/); // the Ask link
    assert.doesNotMatch((await get(app.port, '/career/assistant')).body, /career-ask/);
  } finally { await app.close(); }
});

test('the new static style files are served', async () => {
  const app = await startApp({});
  try {
    for (const n of ['runs', 'scan', 'studio', 'analytics', 'assistant']) assert.equal((await get(app.port, `/static/${n}.css`)).status, 200, n);
  } finally { await app.close(); }
});

test('draft route: bad token, bad origin and unknown names are refused; a known name without a handler is 404', async () => {
  const seen = [];
  const app = await startApp({ csrfToken: TOKEN, drafts: { shortlist: async (ctx) => { seen.push(ctx.fields.get('x')); return { redirect: '/career/inbox' }; } },
    actions: {}, confirmPlan: async () => null });
  try {
    assert.equal((await post(app.port, '/career/draft/shortlist', `csrf=${TOKEN}&x=1`)).status, 303);
    assert.deepEqual(seen, ['1']);
    assert.equal((await post(app.port, '/career/draft/shortlist', `csrf=${'d'.repeat(64)}&x=2`)).status, 403);
    assert.equal((await post(app.port, '/career/draft/shortlist', `csrf=${TOKEN}`, { Origin: 'http://evil.example' })).status, 403);
    assert.equal((await post(app.port, '/career/draft/nope')).status, 404);
    assert.equal((await post(app.port, '/career/draft/cv-studio')).status, 404); // known name, no handler yet
    assert.equal((await get(app.port, '/career/draft/shortlist')).status, 404); // not a page
    assert.deepEqual(seen, ['1']);
  } finally { await app.close(); }
  assert.deepEqual([...DRAFT_NAMES].sort(), ['apply-helper', 'assistant', 'cv-studio', 'settings', 'shortlist']);
});

test('run-cancel is a direct action: it cancels on the do POST and goes back to the run page; bad ids are refused', async () => {
  const t = makeTemp();
  const runs = createRuns({});
  const { run } = runs.start('evaluate', { n: 1 });
  const stack = createActionStack({ dataDir: t.dataDir, rootDir: t.rootDir });
  const r = await stack.actions['run-cancel']({ fields: new URLSearchParams({ runId: run.id }), runs, dataDir: t.dataDir });
  assert.deepEqual(r, { redirect: `/career/runs/${run.id}` });
  assert.equal(runs.get(run.id).status, 'cancelled');
  await assert.rejects(stack.actions['run-cancel']({ fields: new URLSearchParams({ runId: run.id }), runs }), /not active/);
  await assert.rejects(stack.actions['run-cancel']({ fields: new URLSearchParams({ runId: '../x' }), runs }), /not known/);
  t.cleanup();
});

test('the registry calls onConfirmed after a confirmed run, and back values for every Career page pass the check', async () => {
  const t = makeTemp();
  const calls = [];
  const defs = { 'x-act': { validate: () => ({ args: {} }), plan: () => ({ sentence: 's', steps: [{ kind: 'markPdfReady', params: { report: 1 } }], snapshot: {} }) } };
  const stack = createActionStack({ dataDir: t.dataDir, rootDir: t.rootDir, definitions: defs, onConfirmed: (a) => calls.push(a),
    run: async () => ({ ok: true, results: [{ ok: true, stdout: '', stderr: '' }], changed: [], failed: null }) });
  const backs = ['/career', '/career/applications/12/apply', '/career/applications/12/cv-studio', '/career/follow-ups', '/career/runs/' + RUN_ID, '/career/assistant/chat-1', '/career/settings', '/career/scan'];
  for (const back of [...backs, '/career/nope', 'https://evil.example', '/career/runs/../x']) {
    const r = await stack.actions['x-act']({ fields: new URLSearchParams({ back }), today: '2026-12-09' });
    const plan = stack.plans.take(r.redirect.split('/').pop());
    assert.equal(plan.back, backs.includes(back) ? back : '/career/applications', back);
  }
  const r = await stack.actions['x-act']({ fields: new URLSearchParams(), today: '2026-12-09' });
  await stack.confirmPlan({ fields: new URLSearchParams(), planId: r.redirect.split('/').pop(), today: '2026-12-09' });
  assert.deepEqual(calls, ['x-act']);
  t.cleanup();
});

test('allow list: requiredArgs and firstArg are checked before any process starts', async () => {
  const f = makeFakeRoot();
  const base = { jobSearchDir: f.jobSearchDir, dataDir: f.dataDir };
  for (const args of [[], ['--report', 'x.md'], ['--strict']]) assert.equal((await runScript({ ...base, key: 'applicationAnswers', args })).ok, false);
  assert.equal((await runScript({ ...base, key: 'uiRead', args: ['cv-save'] })).ok, false);
  assert.equal((await runScript({ ...base, key: 'uiRead', args: [] })).ok, false);
  assert.equal((await runScript({ ...base, key: 'doctor', args: [] })).ok, false);
  assert.deepEqual(f.calls(), []);
  assert.equal((await runScript({ ...base, key: 'applicationAnswers', args: ['--report', 'x.md', '--read'] })).ok, true);
  assert.equal((await runScript({ ...base, key: 'uiRead', args: ['portals', '--json'] })).ok, true);
  assert.equal((await runScript({ ...base, key: 'stats', args: [] })).ok, true);
  for (const key of ['scanAtsFull', 'applyHelper', 'scheduledRunner', 'verifyPortals', 'uiWrite', 'followupLog']) {
    assert.equal((await runScript({ ...base, key, args: [] })).ok, false, `${key} is not a read`);
  }
  assert.equal(f.calls().length, 3);
});

test('follow-up kinds build the exact argv; contact and note may start with a dash only with their prefix', async () => {
  const log = WRITE_KINDS.followupLog({ n: 12, date: '2026-12-09', channel: 'Email', contact: '-Pat', note: '--sent', dryRun: true });
  assert.deepEqual(log.key, 'followupLog');
  assert.deepEqual(log.args.map((a) => (typeof a === 'string' ? a : `${a.prefix}${a.value}`)),
    ['log', '12', '--date', '2026-12-09', '--channel', 'Email', '--contact=-Pat', '--note=--sent', '--dry-run', '--json']);
  assert.deepEqual(WRITE_KINDS.followupSnooze({ n: 12, to: '2026-12-20' }).args, ['snooze', '12', '--to', '2026-12-20', '--json']);
  assert.ok(WRITE_KINDS.followupLog({ n: 12, channel: 'Fax' }).error);
  assert.ok(WRITE_KINDS.followupLog({ n: 'x' }).error);
  assert.ok(WRITE_KINDS.followupLog({ n: 1, date: 'tomorrow' }).error);
  assert.ok(WRITE_KINDS.followupSnooze({ n: 1, to: 'soon' }).error);
  const f = makeFakeRoot();
  const r = await runWrite({ jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kind: 'followupLog', params: { n: 12 } });
  assert.equal(r.ok, true);
  assert.equal(r.data.command, 'log');
  assert.deepEqual(f.calls()[0].argv, ['log', '12', '--json']);
});

test('script reads: followupCadence shares one run, clear() forces a new one, applicationAnswers uses --read or --read-draft, null is accepted', async () => {
  const f = makeFakeRoot();
  const reads = createScriptReads({ rootDir: f.root, dataDir: f.dataDir }, { runOpts: {} });
  const [a, b] = await Promise.all([reads.followupCadence(), reads.followupCadence()]);
  assert.equal(a.ok, true);
  assert.equal(a.data.entries[0].num, 12);
  assert.deepEqual(a, b);
  assert.equal(f.calls().length, 1);
  await reads.followupCadence();
  assert.equal(f.calls().length, 1); // cached
  reads.clear();
  await reads.followupCadence();
  assert.equal(f.calls().length, 2);
  assert.deepEqual(f.calls()[1].argv, ['--json']);
  await reads.applicationAnswers('/tmp/r.md');
  await reads.applicationAnswers('/tmp/r.md', { draft: true });
  assert.deepEqual(f.calls().slice(2).map((c) => c.argv), [['--report', '/tmp/r.md', '--read'], ['--report', '/tmp/r.md', '--read-draft']]);
  writeFileSync(join(f.jobSearchDir, 'answer-application-answers.mjs.json'), 'null');
  reads.clear();
  assert.deepEqual(await reads.applicationAnswers('/tmp/r.md'), { ok: true, data: null });
  assert.equal((await reads.followupCadence()).ok, true);
});

test('state: run folders are checked, writeIn is atomic and refuses bad names and symlinks, old runs are pruned', () => {
  const t = makeTemp();
  const state = createState(join(t.dataDir, 'ui-state'));
  state.writeIn(RUN_ID, 'meta.json', '{"a":1}');
  assert.equal(readFileSync(join(state.runDir(RUN_ID), 'meta.json'), 'utf8'), '{"a":1}');
  for (const bad of ['../x', 'A.json', '.hidden', 'a/b']) assert.throws(() => state.writeIn(RUN_ID, bad, 'x'), /Bad file name/);
  for (const bad of ['../x', 'abc', '20261209-101500-ZZZZZZZZ']) assert.throws(() => state.runDir(bad), /Bad run id/);
  symlinkSync('/etc/hosts', join(state.runDir(RUN_ID), 'link.txt'));
  assert.throws(() => state.writeIn(RUN_ID, 'link.txt', 'x'), /symlink/);
  for (let i = 0; i < 5; i += 1) state.writeIn(`20261209-10150${i}-0123abcd`, 'meta.json', '{}');
  assert.equal(state.pruneRuns(3).length, 2);
  assert.equal(existsSync(join(t.dataDir, 'ui-state', 'runs', '20261209-101504-0123abcd')), true);
  assert.equal(existsSync(join(t.dataDir, 'ui-state', 'runs', '20261209-101501-0123abcd')), false);
  t.cleanup();
});

test('run files: only a file inside a run folder of the state folder can be read for stdin; a script still runs with piped text', async () => {
  const f = makeFakeRoot();
  const state = createState(join(f.dataDir, 'ui-state'));
  state.writeIn(RUN_ID, 'answers.json', '{"x":1}');
  assert.deepEqual(readRunFile(f.dataDir, { runId: RUN_ID, file: 'answers.json' }), { text: '{"x":1}' });
  for (const ref of [{ runId: RUN_ID, file: '../x' }, { runId: '../..', file: 'a.json' }, { runId: RUN_ID, file: 'missing.json' }, null, 'x']) {
    assert.ok(readRunFile(f.dataDir, ref).error, JSON.stringify(ref));
  }
  const r = await runScript({ jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, key: 'stats', args: [], stdin: '{"y":2}' });
  assert.equal(r.ok, true);
});

test('runs manager fake: start, list, get, cancel, unknown kind, claimApply refused', () => {
  const counts = [];
  const runs = createRuns({ onChange: (c) => counts.push(c.active) });
  assert.equal(runs.start('nope').ok, false);
  const a = runs.start('scan-free', { x: 1 });
  assert.match(a.run.id, /^\d{8}-\d{6}-[0-9a-f]{8}$/);
  assert.equal(a.run.status, 'queued');
  assert.equal(runs.list().length, 1);
  a.run.status = 'done'; // a copy: the stored run is not changed
  assert.equal(runs.get(a.run.id).status, 'queued');
  assert.equal(runs.cancel(a.run.id).ok, true);
  assert.equal(runs.cancel(a.run.id).ok, false);
  assert.match(runs.claimApply(a.run.id), /no proposal|not/);
  assert.deepEqual(counts, [1, 0]);
});

test('cover-draft and cv-studio routes need a plain number like the detail route', async () => {
  const app = await startApp({});
  try {
    for (const bad of ['/career/applications/x/cover-draft', '/career/applications/1234567/cover-draft', '/career/applications/1e2/cv-studio', '/career/applications/-1/cover-draft']) {
      assert.equal((await get(app.port, bad)).status, 404, bad);
    }
    assert.equal((await get(app.port, '/career/applications/12/cover-draft')).status, 200);
  } finally { await app.close(); }
});
