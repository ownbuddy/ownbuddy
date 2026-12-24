// Action framework tests: do, confirm page, confirm, log, stale guard, expiry, and every registered action
// end to end against fake scripts. Made-up data in temp folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createPlanStore } from '../src/actions/plan.mjs';

const TOKEN = 'b'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Evaluated | no | [001](reports/001-example-2026-12-01.md) | n |
| 2 | 2026-12-02 | Sample Ltd | direct | Data Engineer | 3.9/5 | Applied | no | [002](reports/002-sample-2026-12-02.md) | n |
| 3 | 2026-12-03 | Demo Inc | direct | Platform Engineer | 4.0/5 | Evaluated | no | | n |
`;
const PIPE = `# Pipeline

## Pending

- [ ] https://example.com/jobs/9 | Example Co | Backend Engineer | Berlin
- [x] https://example.com/jobs/10 | Sample Ltd | Data Engineer | Remote
`;

async function setup(opts = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  writeFileSync(join(f.dataDir, 'career', 'data', 'pipeline.md'), PIPE);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, ...opts });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  const state = join(f.dataDir, 'ui-state', 'action-log.jsonl');
  const log = () => (existsSync(state) ? readFileSync(state, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { f, app, post, log, close: () => app.close() };
}

// Does an action and returns the confirm path.
async function ask(t, name, body) {
  const r = await t.post(`/career/do/${name}`, body);
  assert.equal(r.status, 303, r.body);
  assert.match(r.headers.location, /^\/career\/confirm\/[0-9a-f-]{36}$/);
  return r.headers.location;
}

test('do never runs a script; the confirm page shows the plan, dry run, and both forms with csrf', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'status', 'n=1&status=Applied');
    assert.deepEqual(t.f.calls(), []);
    assert.equal(existsSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl')), false, 'asking writes no action log');
    const page = await get(t.app.port, path);
    assert.equal(page.status, 200);
    assert.match(page.body, /Set application 1, Example Co, from Evaluated to Applied/);
    assert.match(page.body, /Technical details/);
    assert.match(page.body, /Yes, do it/);
    assert.match(page.body, /Cancel/);
    assert.equal((page.body.match(/name="csrf"/g) || []).length, 2);
    const calls = t.f.calls();
    assert.equal(calls.length, 1); // the dry run
    assert.ok(calls[0].argv.includes('--dry-run'));
    await get(t.app.port, path); // second view does not run it again
    assert.equal(t.f.calls().length, 1);
  } finally { await t.close(); }
});

test('confirm runs once, logs, redirects to the result page; a second confirm is refused', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'status', 'n=1&status=Applied&note=private+words');
    const r = await t.post(path);
    assert.equal(r.status, 303);
    assert.match(r.headers.location, /^\/career\/actions\/[0-9a-f-]{36}$/);
    const real = t.f.calls().filter((c) => !c.argv.includes('--dry-run'));
    assert.equal(real.length, 1);
    assert.deepEqual(real[0].argv, ['--row', '1', 'Applied', '--expect-status', 'Evaluated', '--source', 'web', '--detach-jd-archive', '--note=private words', '--json']);
    assert.equal(real[0].env.JOB_SEARCH_DATA_DIR, join(t.f.dataDir, 'career'));
    assert.equal((await t.post(path)).status, 404);
    assert.equal(t.f.calls().filter((c) => !c.argv.includes('--dry-run')).length, 1);
    const [entry] = t.log();
    assert.equal(entry.action, 'status');
    assert.equal(entry.ok, true);
    assert.equal(entry.args.noteLength, 13);
    assert.ok(!JSON.stringify(entry).includes('private words'));
    // the fake script changes nothing, so show the change the real script would have made
    writeFileSync(join(t.f.dataDir, 'career', 'data', 'applications.md'), TRACKER.replace('Evaluated | no | [001]', 'Applied | no | [001]'));
    const result = await get(t.app.port, r.headers.location);
    assert.match(result.body, /<h1>Done</);
    assert.match(result.body, /Technical details/);
    assert.match(result.body, /Undo this status change/);
    assert.equal((result.body.match(/name="csrf"/g) || []).length, 1);
    const list = await get(t.app.port, '/career/actions');
    assert.match(list.body, /Set application 1/);
  } finally { await t.close(); }
});

test('cancel drops the plan and runs nothing', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'delete', 'n=2&back=/career/applications/2');
    const r = await t.post(path, 'cancel=1');
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/career/applications/2');
    assert.equal((await t.post(path)).status, 404);
    assert.deepEqual(t.f.calls(), []);
  } finally { await t.close(); }
});

test('plans expire, are single use, and at most 50 are kept', () => {
  let now = 1000;
  const s = createPlanStore({ ttlMs: 600000, max: 3, now: () => now });
  const a = s.put({ x: 1 });
  assert.equal(s.peek(a).x, 1);
  assert.equal(s.take(a).x, 1);
  assert.equal(s.take(a), null);
  const b = s.put({ x: 2 });
  now += 600001;
  assert.equal(s.peek(b), null);
  const ids = [1, 2, 3, 4].map((x) => s.put({ x }));
  assert.equal(s.size(), 3);
  assert.equal(s.peek(ids[0]), null);
  assert.equal(createPlanStore().put({}).length, 36);
});

test('an expired plan is refused over http', async () => {
  let now = Date.now();
  const t = await setup({ now: () => now });
  try {
    const path = await ask(t, 'status', 'n=1&status=Applied');
    now += 11 * 60 * 1000;
    assert.equal((await get(t.app.port, path)).status, 404);
    assert.equal((await t.post(path)).status, 404);
    assert.deepEqual(t.f.calls(), []);
  } finally { await t.close(); }
});

test('stale guard: a changed row is refused and nothing runs', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'status', 'n=1&status=Applied');
    writeFileSync(join(t.f.dataDir, 'career', 'data', 'applications.md'), TRACKER.replace('Evaluated | no | [001]', 'Rejected | no | [001]'));
    const r = await t.post(path);
    assert.equal(r.status, 303);
    assert.deepEqual(t.f.calls(), []);
    const [entry] = t.log();
    assert.equal(entry.ok, false);
    assert.equal(entry.refused, true);
    assert.match(entry.summary, /This row changed since you asked; please look again/);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /This row changed since you asked/);
  } finally { await t.close(); }
});

test('a failing script shows what went wrong and offers no undo', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'status', 'n=1&status=Applied');
    t.f.setMode('fail');
    const r = await t.post(path);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /This did not work/);
    assert.match(page.body, /Fake failure/);
    assert.ok(!/Undo this/.test(page.body));
    assert.equal(t.log()[0].ok, false);
  } finally { await t.close(); }
});

test('bad input is refused before a plan exists', async () => {
  const t = await setup();
  try {
    for (const body of ['n=1&status=Nope', 'status=Applied', 'n=99&status=Applied', 'n=-1&status=Applied', 'n=1&n=2&status=Applied&status=Offer']) {
      assert.equal((await t.post('/career/do/status', body)).status, 400, body);
    }
    const many = Array.from({ length: 51 }, (_, i) => `n=${i + 1}`).join('&');
    assert.equal((await t.post('/career/do/status', `${many}&status=Applied`)).status, 400);
    assert.equal((await t.post('/career/do/nope', 'n=1')).status, 404);
    assert.deepEqual(t.f.calls(), []);
  } finally { await t.close(); }
});

test('bulk status: one plan lists every row; the scripts run in order; no undo offered', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'status', 'n=1&n=3&status=Discarded');
    const page = await get(t.app.port, path);
    assert.match(page.body, /Set the status of 2 rows to Discarded/);
    assert.match(page.body, /Row 1, Example Co/);
    assert.match(page.body, /Row 3, Demo Inc/);
    assert.match(page.body, /class="warning"/);
    assert.equal(t.f.calls().length, 0);
    const r = await t.post(path);
    assert.deepEqual(t.f.calls().map((c) => c.argv[1]), ['1', '3']);
    assert.ok(!/Undo/.test((await get(t.app.port, r.headers.location)).body));
  } finally { await t.close(); }
});

test('status undo goes through its own confirmation', async () => {
  const t = await setup();
  try {
    await t.post(await ask(t, 'status', 'n=3&status=Applied'));
    writeFileSync(join(t.f.dataDir, 'career', 'data', 'applications.md'), TRACKER.replace('Platform Engineer | 4.0/5 | Evaluated', 'Platform Engineer | 4.0/5 | Applied'));
    const path = await ask(t, 'status-undo', `n=3&to=Applied&entry=${t.log()[0].id}`);
    assert.match((await get(t.app.port, path)).body, /Undo the last status change of application 3/);
    await t.post(path);
    const real = t.f.calls().filter((c) => !c.argv.includes('--dry-run'));
    assert.deepEqual(real.at(-1).argv, ['--row', '3', '--undo', '--source', 'web', '--json']);
  } finally { await t.close(); }
});

test('mark PDF ready uses the report number, with a dry run first', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'pdf-ready', 'n=2');
    await get(t.app.port, path);
    assert.deepEqual(t.f.calls()[0].argv, ['2', '--dry-run', '--json']);
    await t.post(path);
    assert.deepEqual(t.f.calls()[1].argv, ['2', '--json']);
    assert.equal((await t.post('/career/do/pdf-ready', 'n=3')).status, 400); // row 3 has no report
  } finally { await t.close(); }
});

test('delete shows a red warning and the dry run, then removes with the exact arguments', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'delete', 'n=2');
    const page = await get(t.app.port, path);
    assert.match(page.body, /class="warning"/);
    assert.match(page.body, /Removed application 2/);
    assert.deepEqual(t.f.calls()[0].argv, ['delete', '--num', '2', '--dry-run']);
    await t.post(path);
    assert.deepEqual(t.f.calls()[1].argv, ['delete', '--num', '2']);
    assert.equal(t.f.calls()[1].script, 'tracker.mjs');
  } finally { await t.close(); }
});

test('inbox skip, undo and restore: the address comes from the line, never from the form', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'inbox-skip', 'line=5&url=https://evil.example/x');
    const r = await t.post(path);
    assert.deepEqual(t.f.calls()[0].argv, ['--url', 'https://example.com/jobs/9']);
    assert.match((await get(t.app.port, r.headers.location)).body, /Undo this skip/);
    assert.equal((await t.post('/career/do/inbox-skip', 'line=6')).status, 400); // already skipped
    assert.equal((await t.post('/career/do/inbox-restore', 'line=5')).status, 400); // not skipped
    const back = await ask(t, 'inbox-restore', 'line=6');
    await t.post(back);
    assert.deepEqual(t.f.calls()[1].argv, ['--url', 'https://example.com/jobs/10', '--undo']);
  } finally { await t.close(); }
});

test('inbox stale guard: a changed line is refused', async () => {
  const t = await setup();
  try {
    const path = await ask(t, 'inbox-skip', 'line=5');
    writeFileSync(join(t.f.dataDir, 'career', 'data', 'pipeline.md'), PIPE.replace('Berlin', 'Munich'));
    const r = await t.post(path);
    assert.deepEqual(t.f.calls(), []);
    assert.match((await get(t.app.port, r.headers.location)).body, /changed since you asked/);
  } finally { await t.close(); }
});

test('the log lists newest first with paging, and viewing it writes no log', async () => {
  const t = await setup();
  try {
    const page = await get(t.app.port, '/career/actions');
    assert.equal(page.status, 200);
    assert.equal(existsSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl')), false, 'viewing the log writes no log');
    assert.equal((await get(t.app.port, '/career/actions/abc')).status, 404);
    for (const s of ['Applied', 'Offer']) await t.post(await ask(t, 'status', `n=1&status=${s}`));
    const body = (await get(t.app.port, '/career/actions')).body;
    const ids = [...body.matchAll(/href="\/career\/actions\/([0-9a-f-]{36})"/g)].map((m) => m[1]);
    assert.deepEqual(ids, t.log().map((e) => e.id).reverse());
    assert.equal((await get(t.app.port, '/career/actions?page=9')).status, 200);
  } finally { await t.close(); }
});

test('a test action can be added to the registry', async () => {
  const defs = { ping: { validate: () => ({ args: {} }), plan: () => ({
    sentence: 'Ping.', rows: [], warning: null, steps: [{ kind: 'markPdfReady', params: { report: 7 } }], dry: null, snapshot: null, undo: null }) } };
  const { createActionStack } = await import('../src/actions/registry.mjs');
  const f = makeFakeRoot(); made.push(f.root);
  const stack = createActionStack({ dataDir: f.dataDir, rootDir: f.root, definitions: defs });
  const r = await stack.actions.ping({ fields: new URLSearchParams(), dataDir: f.dataDir });
  const id = r.redirect.split('/').pop();
  const done = await stack.confirmPlan({ fields: new URLSearchParams(), planId: id, dataDir: f.dataDir });
  assert.match(done.redirect, /^\/career\/actions\//);
  assert.deepEqual(f.calls()[0].argv, ['7', '--json']);
});
