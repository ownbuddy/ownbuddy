// Parity round 2: CV file upload, scan place fields, check due scans, seed follow-up, clear pin, add a fresh match from the history.
// Made-up data in temp folders; the job-search scripts are the fake ones; no Claude and no network.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { parseMultipart } from '../src/multipart.mjs';
import { runKind as cvIngest } from '../src/run/run-kinds/cv-ingest.mjs';
import { runKind as dueKind } from '../src/run/run-kinds/scheduled-due.mjs';
import { DEFAULT_FILTERS } from '../src/data/explore.mjs';
import { KINDS as insightKinds } from '../src/run/kinds/insight.mjs';

const TOKEN = 'd'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const RUN_ID = '20261210-120000-0a0a0a0a';
const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Applied | no | | n |
`;
const HIST = `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\nhttps://example.com/jobs/77\t${yesterday}\tlever\tPlatform Engineer\tFresh Co\tseen\tBerlin\n`;

function stubRuns() {
  const started = [];
  return { started, list: () => [], get: () => null, start(kind, params) { started.push({ kind, params }); return { ok: true, run: { id: RUN_ID } }; } };
}

async function rig({ withRuns = true } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  writeFileSync(join(f.dataDir, 'career', 'data', 'scan-history.tsv'), HIST);
  const runs = withRuns ? stubRuns() : undefined;
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, ...(runs ? { runs } : {}) });
  const send = (path, headers, body) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(body);
  });
  const post = (path, body = '') => send(path, { 'Content-Type': 'application/x-www-form-urlencoded' }, `csrf=${TOKEN}${body ? `&${body}` : ''}`);
  const B = 'XBOUNDARYx12345';
  const upload = (parts, { token = TOKEN, path = '/career/do/cv-upload' } = {}) => {
    const text = (n, v) => `--${B}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
    const file = (n, name, data) => `--${B}\r\nContent-Disposition: form-data; name="${n}"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n${data}\r\n`;
    const body = (token ? text('csrf', token) : '') + text('back', '/career/cv') + parts.map(([n, name, data]) => file(n, name, data)).join('') + `--${B}--\r\n`;
    return send(path, { 'Content-Type': `multipart/form-data; boundary=${B}` }, body);
  };
  return { f, app, runs, post, upload, close: () => app.close() };
}

// ---- 1. CV upload ----
test('CV page offers a file upload that says what it takes and what it cannot read', async () => {
  const t = await rig();
  try {
    const r = await get(t.app.port, '/career/cv');
    assert.match(r.body, /action="\/career\/do\/cv-upload" enctype="multipart\/form-data"/);
    assert.match(r.body, /type="file" id="cv-file" name="file"/);
    assert.match(r.body, /PDF, a Word file or a plain text file/);
    assert.match(r.body, /accept="\.pdf,\.docx,/);
    assert.doesNotMatch(r.body, /job-search/i);
  } finally { await t.close(); }
});

test('upload a .txt CV: confirm page, then a cv-ingest run whose text comes from the staged input', async () => {
  const t = await rig();
  try {
    const r = await t.upload([['file', 'my-cv.txt', 'Example Person\nBackend engineer at Example Co, 2020 to 2024.']]);
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /File: my-cv\.txt \(\d+ characters\)/);
    assert.match(page.body, /Sent to Anthropic|will read|Anthropic/);
    assert.deepEqual(t.runs.started, []); // nothing starts before the confirm
    const c = await t.post(r.headers.location);
    assert.equal(c.status, 303);
    assert.equal(c.headers.location, `/career/runs/${RUN_ID}`);
    assert.equal(t.runs.started.length, 1);
    const { kind, params } = t.runs.started[0];
    assert.equal(kind, 'cv-ingest');
    assert.deepEqual(Object.keys(params), ['input']);
    const b = cvIngest.build(params, { dataDir: t.f.dataDir });
    assert.equal(b.program, 'claude');
    assert.match(b.prompt, /Backend engineer at Example Co/);
    assert.match(b.label, /uploaded (CV )?file/);
    const logged = existsSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl')) ? readFileSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl'), 'utf8') : '';
    assert.doesNotMatch(logged, /Example Co/);
  } finally { await t.close(); }
});

test('upload refusals: wrong type, empty, not text, too long, wrong token, wrong route, too big, each a plain sentence', async () => {
  const t = await rig();
  try {
    const says = async (name, data, pattern, status = 400) => {
      const r = await t.upload([['file', name, data]]);
      assert.equal(r.status, status, name);
      assert.match(r.body, pattern, name);
    };
    await says('cv.pdf', 'data', /not what its name says/);
    await says('cv.DOCX', 'data', /not what its name says/);
    await says('cv.docx', 'PK\u0003\u0004 some other zip', /not what its name says/);
    await says('cv.exe', 'x', /Choose a PDF, a Word file or a plain text file/);
    await says('cv.pdf', '', /empty/);
    await says('cv.md', '   ', /No text was found/);
    await says('cv.md', 'a\u0000b', /cannot be read as plain text/);
    await says('cv.md', 'x'.repeat(25000), /too long/);
    assert.match((await t.upload([])).body, /Choose a CV file/);
    assert.equal((await t.upload([['file', 'cv.md', 'text']], { token: 'wrong' })).status, 403);
    assert.equal((await t.upload([['file', 'cv.md', 'text']], { token: '' })).status, 403);
    assert.equal((await t.upload([['file', 'cv.md', 'text']], { path: '/career/do/cv-save' })).status, 415);
    await says('cv.pdf', `%PDF-1.4${'x'.repeat(11 * 1024 * 1024)}`, /too big. The limit is 10 MB/, 413);
    assert.deepEqual(t.runs.started, []);
  } finally { await t.close(); }
});

test('multipart parser: text and file parts, a broken body is a 400', () => {
  const B = 'b1';
  const ok = Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="a"\r\n\r\nhello\r\n--${B}\r\nContent-Disposition: form-data; name="file"; filename="x.md"\r\n\r\nline1\r\nbody\r\n--${B}--\r\n`);
  const r = parseMultipart(ok, B);
  assert.equal(r.fields.get('a'), 'hello');
  assert.equal(r.files.file.filename, 'x.md');
  assert.equal(r.files.file.data.toString(), 'line1\r\nbody');
  assert.throws(() => parseMultipart(Buffer.from('nonsense'), B), { status: 400 });
  assert.throws(() => parseMultipart(Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="a"\r\n\r\nno end`), B), { status: 400 });
  assert.throws(() => parseMultipart(ok, ''), { status: 400 });
});

// ---- 2. free scan place fields ----
test('free scan form has always-include and never-include places, and they reach the run', async () => {
  const t = await rig();
  mkdirSync(join(t.f.dataDir, 'career'), { recursive: true });
  writeFileSync(join(t.f.dataDir, 'career', 'portals.yml'), 'tracked_companies: []\n');
  try {
    const page = await get(t.app.port, '/career/scan');
    assert.match(page.body, /<textarea id="alwaysAllow" name="alwaysAllow"/);
    assert.match(page.body, /<textarea id="blockHard" name="blockHard"/);
    assert.match(page.body, /Always include places/);
    assert.match(page.body, /Never include places/);
    const r = await t.post('/career/do/run-start', 'kind=scan-free&since=7&alwaysAllow=Remote&blockHard=Atlantis%0AMars&back=/career/scan');
    assert.equal(r.status, 303, r.body);
    const c = await t.post(r.headers.location);
    assert.equal(c.status, 303);
    const p = t.runs.started[0].params;
    assert.equal(p.alwaysAllow, 'Remote');
    assert.equal(p.blockHard, 'Atlantis\nMars');
  } finally { await t.close(); }
});

// ---- 3. check due scans ----
test('Scheduled tab: Check due scans now goes to a confirm page that says roles may be added to the Inbox', async () => {
  const t = await rig();
  try {
    writeFileSync(join(t.f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify({ ok: true, jobs: [{ id: '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'Weekly', status: 'active', engine: 'full', every: 1, unit: 'days', timezone: 'UTC', filters: DEFAULT_FILTERS, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }], runs: [], scheduler: { installed: false } }));
    const page = await get(t.app.port, '/career/scan?tab=scheduled');
    assert.match(page.body, /name="kind" value="scheduled-due"/);
    assert.match(page.body, /Check due scans now/);
    const r = await t.post('/career/do/run-start', 'kind=scheduled-due&back=/career/scan%3Ftab%3Dscheduled');
    assert.equal(r.status, 303, r.body);
    const conf = await get(t.app.port, r.headers.location);
    assert.match(conf.body, /roles may be added to your Inbox/i);
    assert.match(conf.body, /does not use Claude/);
    assert.deepEqual(t.runs.started, []);
    await t.post(r.headers.location);
    assert.deepEqual(t.runs.started, [{ kind: 'scheduled-due', params: {} }]);
  } finally { await t.close(); }
});

test('scheduled-due kind: the allow-listed runner with no arguments, so due scans only; idle is said plainly', () => {
  const b = dueKind.build({ id: 'ignored' });
  assert.equal(b.key, 'scheduledRunner');
  assert.deepEqual(b.args, []);
  assert.match(b.writes, /Inbox/);
  const out = dueKind.finalize('{"status":"idle"}\n');
  assert.match(JSON.parse(out.artifacts['results.json']).summary.message, /No scan is due/);
});

// ---- 4. seed follow-up ----
test('Seed follow-up: button on the Follow-ups page, confirm page with the dry run, exact argv, never force or backfill', async () => {
  const t = await rig({ withRuns: false });
  try {
    const page = await get(t.app.port, '/career/follow-ups');
    assert.match(page.body, /action="\/career\/do\/followup-seed"/);
    assert.match(page.body, /<option value="1">1, Example Co, Backend Engineer<\/option>/);
    const r = await t.post('/career/do/followup-seed', 'n=1&back=/career/follow-ups');
    assert.equal(r.status, 303, r.body);
    const conf = await get(t.app.port, r.headers.location);
    assert.match(conf.body, /Set the first follow-up date for application 1, Example Co/);
    assert.match(conf.body, /next #12 2026-12-20/); // the dry run output (fake)
    const seeds = () => t.f.calls().filter((c) => c.script === 'followup-seed.mjs').map((c) => c.argv);
    assert.deepEqual(seeds(), [['1', '--dry-run', '--json']]);
    const c = await t.post(r.headers.location);
    assert.equal(c.status, 303);
    assert.deepEqual(seeds(), [['1', '--dry-run', '--json'], ['1', '--json']]);
    assert.ok(!t.f.calls().some((x) => x.argv.includes('--force') || x.argv.includes('--backfill')));
    assert.equal((await t.post('/career/do/followup-seed', 'n=abc')).status, 400);
    assert.equal((await t.post('/career/do/followup-seed', 'n=99')).status, 400);
    assert.deepEqual(insightKinds.followupSeed({ n: '1; rm' }), { error: 'The number must be a number' });
  } finally { await t.close(); }
});

// ---- 5. clear pin ----
test('Clear pin: only next to a pinned follow-up; confirm page runs a dry run; confirmed run clears', async () => {
  const plain = await rig({ withRuns: false });
  const t = await rig({ withRuns: false });
  try {
    const answer = join(t.f.jobSearchDir, 'answer-followup-cadence.mjs.json');
    const cad = JSON.parse(readFileSync(answer, 'utf8'));
    assert.doesNotMatch((await get(plain.app.port, '/career/follow-ups')).body, /Clear pin/); // the made-up answer has no pin
    writeFileSync(answer, JSON.stringify({ ...cad, entries: [{ ...cad.entries[0], num: 1, nextOverride: '2026-12-30' }] }));
    const page = await get(t.app.port, '/career/follow-ups');
    assert.match(page.body, /action="\/career\/do\/followup-clear"/);
    assert.match(page.body, />Clear pin</);
    const r = await t.post('/career/do/followup-clear', 'n=1&back=/career/follow-ups');
    assert.equal(r.status, 303, r.body);
    const conf = await get(t.app.port, r.headers.location);
    assert.match(conf.body, /Clear the pinned next follow-up date of application 1, Example Co/);
    const clears = () => t.f.calls().filter((c) => c.script === 'followup-log.mjs').map((c) => c.argv);
    assert.deepEqual(clears(), [['clear', '1', '--dry-run', '--json']]);
    await t.post(r.headers.location);
    assert.deepEqual(clears(), [['clear', '1', '--dry-run', '--json'], ['clear', '1', '--json']]);
  } finally { await plain.close(); await t.close(); }
});

// ---- 6. add a fresh match from the history ----
test('Today: every fresh match has Add to pipeline; the add carries no run id and the staged file says scan-history', async () => {
  const t = await rig({ withRuns: false });
  try {
    const today = await get(t.app.port, '/career');
    assert.match(today.body, /name="source" value="history"/);
    assert.doesNotMatch(today.body, /name="runId"/);
    assert.match(today.body, />Add to pipeline</);
    const r = await t.post('/career/do/scan-inbox-add', 'source=history&one=https%3A%2F%2Fexample.com%2Fjobs%2F77&back=/career');
    assert.equal(r.status, 303, r.body);
    const conf = await get(t.app.port, r.headers.location);
    assert.match(conf.body, /Add 1 role to your Inbox/);
    assert.match(conf.body, /Fresh Co, Platform Engineer, Berlin/);
    t.f.setMode('ok', { recordStdin: true }); // only the write reads its input; a read script would wait for it
    await t.post(r.headers.location);
    const call = t.f.calls().pop();
    assert.equal(call.script, 'ui-write.mjs');
    assert.deepEqual(call.argv, ['inbox-add', '--json']);
    const sent = JSON.parse(readFileSync(join(t.f.root, 'stdin.txt'), 'utf8').split('\n--end--')[0].trim().split('\n').pop());
    assert.equal(sent.source, 'scan-history');
    assert.deepEqual(sent.offers, [{ url: 'https://example.com/jobs/77', company: 'Fresh Co', title: 'Platform Engineer', location: 'Berlin' }]);
    // a role that is not in the history is refused before any confirm page
    assert.equal((await t.post('/career/do/scan-inbox-add', 'source=history&one=https%3A%2F%2Fexample.com%2Fnope')).status, 400);
    assert.equal((await t.post('/career/do/scan-inbox-add', 'source=history')).status, 400);
  } finally { await t.close(); }
});
