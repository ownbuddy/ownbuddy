// One click apply, Task 11: the wiring. Routes, the Job hunt gate, direct actions without CSRF, the confirm page, and one job
// run through the real app with fake Claude and fake job-search scripts. Made-up data in temp folders, example.com only, no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, makeTemp } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { ALL_ON } from '../src/modules.mjs';

const TOKEN = 'f'.repeat(64);
const KNOWN = '20261213-101500-ab12cd34';
const URL1 = 'https://example.com/jobs/1';
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

function post(port, path, body, { token = true } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${TOKEN}&` : ''}${body}`;
    const headers = { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(b) };
    if (token) headers.Cookie = `lo_csrf=${TOKEN}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
const until = async (cond, ms = 15000) => { const t = Date.now(); for (;;) { const v = cond(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => { setTimeout(r, 40); }); } };

function plain(opts = {}) {
  const temp = makeTemp();
  made.push(temp.base);
  const store = createOneClickStore({ stateDir: join(temp.dataDir, 'ui-state') });
  return { temp, store, opts };
}

test('route: a known job answers 200, an unknown or malformed id answers the 404 page', async () => {
  const { temp, store } = plain();
  const job = store.create({ url: URL1, company: 'Acme Example', title: 'Backend Engineer' });
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN });
  try {
    const ok = await get(app.port, `/career/one-click/${job.id}`);
    assert.equal(ok.status, 200);
    assert.match(ok.body, /Apply for me/);
    assert.match(ok.body, /Acme Example/);
    const unknown = await get(app.port, `/career/one-click/${KNOWN}`);
    assert.equal(unknown.status, 404);
    assert.match(unknown.body, /not known|not found/i);
    for (const bad of ['abc', '../runs', '20261213-101500-ABCDEF12', `${job.id}x`, `${job.id}/more`]) {
      assert.equal((await get(app.port, `/career/one-click/${bad}`)).status, 404, bad);
    }
  } finally { await app.close(); }
});

test('Job hunt off: the page shows the off note, not the job', async () => {
  const { temp, store } = plain();
  const job = store.create({ url: URL1, company: 'Acme Example', title: 'Backend Engineer' });
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, modules: { ...ALL_ON, career: false } });
  try {
    const r = await get(app.port, `/career/one-click/${job.id}`);
    assert.equal(r.status, 200);
    assert.match(r.body, /is turned off/);
    assert.doesNotMatch(r.body, /Acme Example/);
  } finally { await app.close(); }
});

test('direct actions are refused without the CSRF token and do nothing', async () => {
  const { temp, store } = plain();
  const made1 = store.create({ url: URL1, company: 'Acme Example', title: 'Backend Engineer' });
  const job = store.update(made1.id, { status: 'waiting', gate: 'low', steps: { score: { status: 'waiting' } } });
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN });
  try {
    for (const a of ['one-click-anyway', 'one-click-skip', 'one-click-stop', 'one-click-retry', 'one-click-same', 'one-click-login']) {
      const r = await post(app.port, `/career/do/${a}`, `id=${job.id}&step=score&yes=1`, { token: false });
      assert.equal(r.status, 403, a);
    }
    assert.equal(store.get(job.id).status, 'waiting');
    assert.equal(store.get(job.id).gate, 'low');
    // with the token a bad id is a 400, so the actions are registered
    assert.equal((await post(app.port, '/career/do/one-click-skip', 'id=nope')).status, 400);
  } finally { await app.close(); }
});

test('the confirm page shows first; nothing starts until it is confirmed', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, csrfToken: TOKEN, runsOptions: { claudePath: makeFakeClaude(f.root).path } });
  try {
    const store = createOneClickStore({ stateDir: join(f.dataDir, 'ui-state') });
    const r = await post(app.port, '/career/do/one-click-start', `url=${encodeURIComponent(URL1)}`);
    assert.equal(r.status, 303);
    assert.match(r.headers.location, /^\/career\/confirm\//);
    const c = await get(app.port, r.headers.location);
    assert.equal(c.status, 200);
    assert.match(c.body, /never clicks Submit/);
    assert.match(c.body, /Anthropic/);
    assert.equal(store.list().length, 0);
    assert.equal(f.calls().length, 0);
    assert.ok(!existsSync(join(f.dataDir, 'ui-state', 'runs')) || readdirSync(join(f.dataDir, 'ui-state', 'runs')).length === 0);
    // a bad link never reaches the confirm page
    assert.equal((await post(app.port, '/career/do/one-click-start', 'url=javascript%3Aalert(1)')).status, 400);
  } finally { await app.close(); }
});

const REPORT = `# Evaluation: Example Co - Backend Engineer

**Score:** 3.4/5

## Red flags

- Needs fluent German
- Salary below minimum

## Machine Summary

\`\`\`yaml
company: Example Co
role: Backend Engineer
score: 3.4
\`\`\`
`;
const HEAD = '# Applications\n\n| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n';
const ROW = `| 214 | 2026-12-13 | Example Co | direct | Backend Engineer | 3.4/5 | Evaluated | no | [219](reports/219-example-co-2026-12-13.md) | n |\n`;

test('one job through the real app: confirm, employer check, fetch, score, save, then it stops at 3.4 and offers Apply anyway or Skip', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  // Fake employer check: the link is already at the employer. Fake ui-write: saves the row, prints the report number.
  writeFileSync(join(f.jobSearchDir, 'confirm-at-employer.mjs'), `console.log(JSON.stringify({ verdict: 'employer_url', match: 'origin', employerUrl: ${JSON.stringify(URL1)}, live: 'open', complete: true }));\n`);
  writeFileSync(join(f.jobSearchDir, 'ui-write.mjs'), `import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const d = join(process.env.OWNBUDDY_DATA_DIR, 'career');
mkdirSync(join(d, 'data'), { recursive: true });
writeFileSync(join(d, 'data', 'applications.md'), ${JSON.stringify(HEAD + ROW)});
console.log(JSON.stringify({ ok: true, changed: true, command: 'save-evaluation', num: '219' }));
`);
  const stream = [
    { type: 'system', subtype: 'init', session_id: 'fake' },
    { type: 'result', subtype: 'success', result: `Notes.\n<<report-md>>\n${REPORT}<</report-md>>\nVERDICT: 3.4/5 - made up`, total_cost_usd: 0.01 },
  ];
  const fc = makeFakeClaude(f.root, { lines: stream });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, csrfToken: TOKEN, runsOptions: { claudePath: fc.path, killGraceMs: 200 } });
  const store = createOneClickStore({ stateDir: join(f.dataDir, 'ui-state') });
  try {
    const start = await post(app.port, '/career/do/one-click-start', `url=${encodeURIComponent(URL1)}`);
    assert.equal(start.status, 303);
    const done = await post(app.port, start.headers.location, '');
    assert.equal(done.status, 303);
    const m = /^\/career\/one-click\/(\d{8}-\d{6}-[0-9a-f]{8})$/.exec(done.headers.location);
    assert.ok(m, done.headers.location);
    const id = m[1];
    const job = await until(() => { const j = store.get(id); return j && (j.status === 'waiting' || j.status === 'stopped') ? j : null; });
    assert.equal(job.status, 'waiting', JSON.stringify(job.steps));
    assert.equal(job.gate, 'low');
    assert.equal(job.n, 214);
    assert.equal(job.score, 3.4);
    for (const k of ['employer', 'fetch', 'save']) assert.equal(job.steps[k].status, 'done', k);
    // only the evaluate step used Claude, and no later step (CV, cover, form) started
    assert.equal(fc.calls().length, 1);
    assert.equal(job.steps.cv?.status ?? 'pending', 'pending');
    const page = await get(app.port, `/career/one-click/${id}`);
    assert.equal(page.status, 200);
    assert.match(page.body, /3\.4 out of 5/);
    assert.match(page.body, /Apply anyway/);
    assert.match(page.body, /Skip/);
    assert.match(page.body, /Needs fluent German/);
    // Skip ends the job and nothing else runs
    assert.equal((await post(app.port, '/career/do/one-click-skip', `id=${id}`)).status, 303);
    await until(() => store.get(id).status === 'skipped');
    assert.equal(fc.calls().length, 1);
  } finally { await app.close(); }
});
