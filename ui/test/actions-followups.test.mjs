// Follow-up actions (R7) end to end against the fake script. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';

const TOKEN = 'c'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Applied | no | | n |
| 2 | 2026-12-02 | Sample Ltd | direct | Data Engineer | 3.9/5 | Applied | no | | n |
| 2 | 2026-12-03 | Sample Ltd | direct | Data Engineer | 3.9/5 | Applied | no | | n |
`;

async function setup() {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  let cleared = 0;
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, scriptReads: { clear: () => { cleared++; } } });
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
  return { f, app, post, log, cleared: () => cleared, close: () => app.close() };
}
const real = (t) => t.f.calls().filter((c) => !c.argv.includes('--dry-run'));

test('followup-log: confirm page with the dry run, exact argv, contact and note never logged, cache cleared', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/followup-log', 'n=1&date=2026-12-08&channel=Email&contact=Pat+Example&note=secret+words&back=/career/follow-ups');
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /Record that you followed up on application 1, Example Co, on 2026-12-08 by Email/);
    assert.equal(t.f.calls().length, 1);
    assert.ok(t.f.calls()[0].argv.includes('--dry-run'));
    const c = await t.post(r.headers.location);
    assert.equal(c.status, 303);
    assert.equal(real(t).length, 1);
    assert.deepEqual(real(t)[0].argv, ['log', '1', '--date', '2026-12-08', '--channel', 'Email', '--contact=Pat Example', '--note=secret words', '--json']);
    const text = JSON.stringify(t.log());
    assert.ok(!/Pat Example|secret words/.test(text));
    assert.equal(t.log()[0].args.contactLength, 11);
    assert.equal(t.log()[0].args.noteLength, 12);
    assert.ok(t.cleared() >= 1);
  } finally { await t.close(); }
});

test('followup-snooze: exact argv', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/followup-snooze', 'n=1&date=2026-12-20&back=/career');
    assert.equal(r.status, 303, r.body);
    await get(t.app.port, r.headers.location);
    await t.post(r.headers.location);
    assert.deepEqual(real(t)[0].argv, ['snooze', '1', '--to', '2026-12-20', '--json']);
  } finally { await t.close(); }
});

test('refusals: unknown or shared number, bad date, bad channel; nothing runs', async () => {
  const t = await setup();
  try {
    for (const body of ['n=99', 'n=2', 'n=abc', 'n=1&date=2026-12-30', 'n=1&date=2026-13-45', 'n=1&channel=Pigeon']) {
      const r = await t.post('/career/do/followup-log', body);
      assert.notEqual(r.status, 303, body);
    }
    const past = await t.post('/career/do/followup-snooze', 'n=1&date=2026-12-01');
    assert.notEqual(past.status, 303);
    assert.deepEqual(t.f.calls(), []);
  } finally { await t.close(); }
});

test('back outside the list falls back to the Pipeline', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/followup-snooze', 'n=1&date=2026-12-20&back=/evil');
    const c = await t.post(r.headers.location, 'cancel=1');
    assert.equal(c.headers.location, '/career/applications');
  } finally { await t.close(); }
});
