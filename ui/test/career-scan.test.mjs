// Find jobs: the filters and readers, the three run kinds, the Fresh matches helper, the page (all four tabs), and the actions
// end to end against fake scripts. Fake job-search only: no network, no launchd, no real scan. Made-up data only.
import { makeFakeClaude } from './fake-claude.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { WRITE_KINDS } from '../src/run/kinds.mjs';
import { parseExplorePatch, readScanOutput, readAiOffers, offerPasses, scannerArgs, DEFAULT_FILTERS, splitWords } from '../src/data/explore.mjs';
import { freshMatches } from '../src/data/fresh-matches.mjs';

const TOKEN = 'd'.repeat(64);
const EVIL = '<script>alert(1)</script>';
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const SCAN_JSON = JSON.stringify({
  companiesScanned: 40, unreachableBoards: 2, postingsKept: 4, capHit: false,
  offers: [
    { company: 'Example Co', title: 'Backend Engineer', url: 'https://example.com/jobs/1?utm_source=x', location: 'Berlin', postedAt: '2026-12-08', source: 'greenhouse' },
    { company: 'Sample Ltd', title: `Data Engineer ${EVIL}`, url: 'https://example.org/jobs/2', location: 'Remote', postedAt: '2026-12-07', source: 'lever' },
    { company: 'Demo Inc', title: 'Sales Manager', url: 'https://example.net/jobs/3', location: 'Paris', postedAt: null, source: 'ashby' },
    { company: 'Example Co', title: 'Backend Engineer', url: 'https://example.com/jobs/1', location: 'Berlin', postedAt: '2026-12-08', source: 'greenhouse' },
    { company: 'Bad Co', title: 'Nope', url: 'javascript:alert(1)', location: '', postedAt: null, source: 'lever' },
  ],
});
const PIPE = '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/1 | Example Co | Backend Engineer | Berlin\n';
const HIST = ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation',
  'https://example.com/jobs/20\t2026-12-08\tgreenhouse-full\tSite Reliability Engineer\tFresh Co\tadded\tBerlin',
  'https://example.com/jobs/21\t2026-12-08\tlever\tBackend Engineer\tExample Co\tadded\tBerlin',
  'https://example.com/jobs/22\t2026-12-08\tlever\tOld Role\tGone Co\tskipped_expired\tBerlin',
  'https://example.com/jobs/23\t2026-10-01\tlever\tAncient Role\tOld Co\tadded\tBerlin'].join('\n');
const TRACKER = '# Applications\n\n| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Evaluated | no | | n |\n';
const SCHEDULED = { ok: true, jobs: [{ id: '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: `Weekly ${EVIL}`, status: 'paused', engine: 'full', every: 1, unit: 'days', timezone: 'UTC', startAt: '2026-12-01T00:00:00.000Z', filters: { ...DEFAULT_FILTERS, positive: ['engineer'] }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' }], runs: [], scheduler: { installed: false, plist: '/x', label: 'l', lastTick: null } };

function post(port, path, body) {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

async function rig({ withRuns = false } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'pipeline.md'), PIPE);
  writeFileSync(join(f.dataDir, 'career', 'data', 'scan-history.tsv'), HIST);
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  writeFileSync(join(f.jobSearchDir, 'answer-scan-ats-full.mjs.json'), SCAN_JSON);
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify(SCHEDULED));
  const runs = withRuns ? createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: RUN_KINDS }) : undefined;
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, ...(runs ? { runs } : {}) });
  return { f, app, runs, close: () => app.close() };
}

test('filters: patch parser clamps and cleans, words split, the scanner flags are checked flags', () => {
  const f = parseExplorePatch({ since: '999', limit: '1', ats: ['Lever', 'nope'], positive: 'engineer, *\nengineer\nData' });
  assert.equal(f.sinceDays, 60);
  assert.equal(f.limitPerAts, 50);
  assert.deepEqual(f.ats, ['lever']);
  assert.deepEqual(f.positive, ['engineer', 'Data']);
  assert.deepEqual(parseExplorePatch({ ats: [] }).ats, DEFAULT_FILTERS.ats);
  assert.deepEqual(splitWords(['a,b', 'c']), ['a', 'b', 'c']);
  assert.deepEqual(scannerArgs({ ats: ['lever', 'ashby'], sinceDays: 3, limitPerAts: 100 }), ['--dry-run', '--since', '3', '--ats', 'lever,ashby', '--limit', '100', '--shuffle', '--json']);
});

test('scan output: duplicates by address, unsafe addresses dropped, word filters applied, summary counts', () => {
  const all = readScanOutput(SCAN_JSON);
  assert.equal(all.offers.length, 3);
  assert.equal(all.summary.companiesScanned, 40);
  assert.ok(all.offers.every((o) => /^https:/.test(o.url)));
  const some = readScanOutput(`banner line\n${SCAN_JSON}`, parseExplorePatch({ positive: 'engineer', negative: 'data', block: 'paris' }));
  assert.deepEqual(some.offers.map((o) => o.company), ['Example Co']);
  assert.equal(some.summary.found, 3);
  assert.equal(readScanOutput('not json'), null);
  assert.equal(offerPasses({ title: 'Engineer', location: 'Remote' }, { block: ['remote'], alwaysAllow: ['remote'] }), true);
  assert.equal(offerPasses({ title: 'Engineer', location: '' }, { allow: ['berlin'] }), true);
});

test('AI offers: every one is unverified, repeats and unsafe addresses are dropped', () => {
  const text = [
    'Searching now.',
    '<<offer:{"url":"https://example.com/a","title":"Engineer","company":"Example Co","location":"Berlin","why":"matches","verification":"confirmed","confidence":"high"}>>',
    '<<offer:{"url":"https://example.com/a?utm_source=z","title":"Engineer","company":"Example Co"}>>',
    '<<offer:{"url":"javascript:alert(1)","title":"x","company":"y"}>>',
    '<<offer:not json>>',
  ].join('\n');
  const offers = readAiOffers(text);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].verification, 'unconfirmed');
  assert.equal(offers[0].source, 'ai-search');
  const fin = RUN_KINDS['ai-search'].finalize(text);
  assert.equal(JSON.parse(fin.artifacts['results.json']).offers[0].verification, 'unconfirmed');
});

test('run kinds: scan-free flags, ai-search scope with no write tool, scheduled-run id check, lanes', () => {
  const free = RUN_KINDS['scan-free'].build({ since: '3', ats: ['lever', 'ashby'], limit: '100', positive: 'engineer' });
  assert.deepEqual([free.program, free.key], ['node', 'scanAtsFull']);
  assert.deepEqual(free.args, ['--dry-run', '--since', '3', '--ats', 'lever,ashby', '--limit', '100', '--shuffle', '--json']);
  assert.ok(free.contacts.length === 2);
  const evil = RUN_KINDS['scan-free'].build({ since: '--x', ats: ['--help'] });
  assert.ok(evil.args.every((a) => !a.startsWith('--') || ['--dry-run', '--since', '--ats', '--limit', '--shuffle', '--json'].includes(a)));
  assert.equal(RUN_KINDS['scan-free'].lane, 'scan');
  assert.equal(RUN_KINDS['scan-free'].finalize('nothing').error, 'The scanner returned no readable result.');
  const ai = RUN_KINDS['ai-search'].build({ intent: 'staff engineer in Berlin' });
  assert.deepEqual([ai.program, ai.scope], ['claude', 'networkReadOnly']);
  assert.match(ai.prompt, /staff engineer in Berlin/);
  assert.ok(RUN_KINDS['ai-search'].build({ intent: '  ' }).error);
  assert.ok(RUN_KINDS['ai-search'].build({ intent: 'x'.repeat(1001) }).error);
  assert.deepEqual(RUN_KINDS['scheduled-run'].build({ id: '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d' }).args, ['--job', '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d']);
  assert.ok(RUN_KINDS['scheduled-run'].build({ id: '--help' }).error);
  assert.deepEqual(WRITE_KINDS.inboxAdd({ input: { runId: '20261210-101010-abcdef01', file: 'a.json' }, dryRun: true }).args, ['inbox-add', '--dry-run', '--json']);
  assert.ok(WRITE_KINDS.scheduledCreate({ input: { runId: '../x', file: 'a.json' } }).error);
});

test('freshMatches: recent, not expired, not evaluated, counted; missing and old windows answered', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  assert.equal(freshMatches(f.dataDir).state, 'missing');
  writeFileSync(join(f.dataDir, 'career', 'data', 'scan-history.tsv'), HIST);
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  const r = freshMatches(f.dataDir, { days: 7, now: Date.parse('2026-12-10T10:00:00Z') });
  assert.equal(r.state, 'ok');
  assert.deepEqual(r.offers.map((o) => o.company), ['Fresh Co']);
  assert.equal(r.count, 1);
  assert.equal(r.offers[0].ats, 'greenhouse');
});

test('Find jobs page: every tab answers 200 on empty data, escapes text, no inline style, no old brand', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'portals.yml'), 'tracked_companies: []\n');
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root });
  try {
    for (const tab of ['free', 'ai', 'fresh', 'scheduled', 'bogus']) {
      const r = await get(app.port, `/career/scan?tab=${tab}`);
      assert.equal(r.status, 200, tab);
      assert.doesNotMatch(r.body, /style=/);
      assert.doesNotMatch(r.body.replace(/<code class="scan-code">[^<]*<\/code>/, ''), /job-search/i); // only the install path names the folder
    }
    const free = (await get(app.port, '/career/scan')).body;
    assert.match(free, /action="\/career\/do\/run-start"/);
    assert.match(free, /name="kind" value="scan-free"/);
    assert.match(free, /name="ats" value="greenhouse" checked/);
    const ai = (await get(app.port, '/career/scan?tab=ai')).body;
    assert.match(ai, /name="kind" value="ai-search"/);
    assert.match(ai, /unverified/i);
    assert.match(ai, /data-speak="intent"/, 'the AI search box has a Speak button');
    assert.match(ai, /id="intent"[^>]*placeholder="Say it or type it/);
    assert.match((await get(app.port, '/career/scan?tab=fresh')).body, /No fresh matches/);
  } finally { await app.close(); rmSync(f.root, { recursive: true, force: true }); }
});

test('a free scan end to end: start through confirm, results with filter, sort and in-pipeline mark, Add one and Add all', async () => {
  const t = await rig({ withRuns: true });
  try {
    const start = await post(t.app.port, '/career/do/run-start', 'kind=scan-free&since=7&ats=lever&ats=greenhouse&limit=100&positive=engineer&back=%2Fcareer%2Fscan');
    assert.equal(start.status, 303, start.body);
    const confirm = await get(t.app.port, start.headers.location);
    assert.match(confirm.body, /Greenhouse job boards/);
    assert.match(confirm.body, /does not use Claude/);
    const go = await post(t.app.port, start.headers.location);
    assert.equal(go.status, 303);
    const runId = go.headers.location.split('/').pop();
    await wait(() => t.runs.get(runId).status === 'done');
    const call = t.f.calls().find((c) => c.script === 'scan-ats-full.mjs');
    assert.deepEqual(call.argv, ['--dry-run', '--since', '7', '--ats', 'lever,greenhouse', '--limit', '100', '--shuffle', '--json']);
    const page = (await get(t.app.port, `/career/scan?tab=free&run=${runId}`)).body;
    assert.match(page, /Backend Engineer/);
    assert.match(page, /Data Engineer &lt;script&gt;/); // filtered by "engineer": Sales is gone
    assert.doesNotMatch(page, /Sales Manager/);
    assert.doesNotMatch(page, /<script>alert/);
    assert.match(page, /In pipeline/);
    assert.match(page, /name="one" value="https:\/\/example.org\/jobs\/2"/);
    assert.equal((page.match(/name="one"/g) || []).length, 1); // the one in the pipeline has no Add button
    assert.match(page, /action="\/career\/do\/scan-inbox-add"/);
    assert.match(page, /name="all" value="1"/);
    const filtered = (await get(t.app.port, `/career/scan?tab=free&run=${runId}&q=sample`)).body;
    assert.doesNotMatch(filtered, /Example Co/);
    const sorted = (await get(t.app.port, `/career/scan?tab=free&run=${runId}&sort=company&dir=desc`)).body;
    assert.ok(sorted.indexOf('Sample Ltd') < sorted.indexOf('Example Co'));
    const wrong = await get(t.app.port, `/career/scan?tab=ai&run=${runId}`);
    assert.match(wrong.body, /That run is not known/);

    // Add one: goes through the confirm page to ui-write inbox-add with the staged file
    const add = await post(t.app.port, '/career/do/scan-inbox-add', `runId=${runId}&one=${encodeURIComponent('https://example.org/jobs/2')}`);
    assert.equal(add.status, 303, add.body);
    const page2 = await get(t.app.port, add.headers.location);
    assert.match(page2.body, /Add 1 role to your Inbox/);
    const before = t.f.calls().length;
    assert.equal((await post(t.app.port, add.headers.location)).status, 303);
    const write = t.f.calls().slice(before).find((c) => c.script === 'ui-write.mjs' && !c.argv.includes('--dry-run'));
    assert.deepEqual(write.argv, ['inbox-add', '--json']);
    const staged = readdirSync(join(t.f.dataDir, 'ui-state', 'inputs')).filter((n) => n !== runId)
      .map((n) => join(t.f.dataDir, 'ui-state', 'inputs', n, 'scan-input.json')).map((p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }).filter(Boolean);
    assert.ok(staged.some((s) => s.offers.length === 1 && s.offers[0].url === 'https://example.org/jobs/2'));

    // Add all: only roles that are not already known
    const all = await post(t.app.port, '/career/do/scan-inbox-add', `runId=${runId}&all=1`);
    assert.equal(all.status, 303);
    assert.match((await get(t.app.port, all.headers.location)).body, /Add 1 role to your Inbox/);
    // refusals: nothing chosen, unknown run, a role already in the pipeline
    assert.equal((await post(t.app.port, '/career/do/scan-inbox-add', `runId=${runId}`)).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scan-inbox-add', 'runId=20261210-101010-abcdef01&all=1')).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scan-inbox-add', `runId=${runId}&one=${encodeURIComponent('https://example.com/jobs/1')}`)).status, 400);
  } finally { await t.close(); }
});

test('an AI search run: results are marked unverified and the page warns', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  const stateDir = join(f.dataDir, 'ui-state');
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: RUN_KINDS, claudePath: makeFakeClaude(f.root, { delayMs: 3000 }).path });
  const started = runs.start('ai-search', { intent: 'engineer' });
  assert.ok(started.ok);
  runs.cancel(started.run.id);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runs });
  try {
    const page = await get(app.port, `/career/scan?tab=ai&run=${started.run.id}`);
    assert.equal(page.status, 200);
    assert.match(page.body, /ended without a result/);
    const start = await post(app.port, '/career/do/run-start', 'kind=ai-search&intent=staff+engineer&back=%2Fcareer%2Fscan');
    assert.equal(start.status, 303);
    const confirm = await get(app.port, start.headers.location);
    assert.match(confirm.body, /cannot change any file/);
    assert.match(confirm.body, /--disallowedTools/);
    const none = await post(app.port, '/career/do/run-start', 'kind=ai-search&intent=+&back=%2Fcareer%2Fscan');
    assert.equal(none.status, 400);
  } finally { await app.close(); rmSync(f.root, { recursive: true, force: true }); }
});

test('a saved search without job boards opens, with every board ticked as its card says', async () => {
  const t = await rig();
  try {
    writeFileSync(join(t.f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify({ ...SCHEDULED, jobs: [{ ...SCHEDULED.jobs[0], filters: { positive: ['engineer'] } }] }));
    const r = await get(t.app.port, '/career/scan?tab=scheduled');
    assert.equal(r.status, 200);
    const edit = /action="\/career\/do\/scheduled-edit"[\s\S]*?<\/form>/.exec(r.body)[0];
    assert.doesNotMatch(edit, /name="ats" value="[a-z]+">/); // none left unticked
    assert.match(edit, /name="ats" value="lever" checked/);
    assert.match(edit, />engineer<\/textarea>/);
  } finally { await t.close(); }
});

test('scheduled scans: list, install button shown and nothing run, create is paused, edit, pause, resume, delete, Run now', async () => {
  const t = await rig();
  try {
    const page = (await get(t.app.port, '/career/scan?tab=scheduled')).body;
    assert.match(page, /Weekly &lt;script&gt;/);
    assert.doesNotMatch(page, /<script>alert/);
    assert.match(page, /not installed/);
    assert.match(page, /name="what" value="schedule"[\s\S]{0,120}Turn on the schedule/);
    assert.doesNotMatch(page, /Terminal|install-scan-schedule/);
    assert.match(page, /action="\/career\/do\/scheduled-resume"/);
    assert.match(page, /action="\/career\/do\/scheduled-delete"/);
    assert.match(page, /name="kind" value="scheduled-run"/);
    assert.match(page, /starts paused/);
    assert.doesNotMatch(page, /style=/);
    const calls = t.f.calls();
    assert.ok(calls.every((c) => c.script !== 'launchctl'));
    assert.deepEqual(calls.map((c) => c.script).filter((s) => s !== 'ui-read.mjs'), []);

    const id = SCHEDULED.jobs[0].id;
    const staged = () => readdirSync(join(t.f.dataDir, 'ui-state', 'inputs')).map((n) => JSON.parse(readFileSync(join(t.f.dataDir, 'ui-state', 'inputs', n, 'scan-input.json'), 'utf8')));
    const create = await post(t.app.port, '/career/do/scheduled-create', 'name=Example+scan&every=2&unit=days&since=3&ats=lever&positive=engineer');
    assert.equal(create.status, 303, create.body);
    const cc = await get(t.app.port, create.headers.location);
    assert.match(cc.body, /starts paused/);
    assert.equal((await post(t.app.port, create.headers.location)).status, 303);
    const body = staged().find((b) => b.name === 'Example scan');
    assert.equal(body.every, 2);
    assert.deepEqual(body.filters.ats, ['lever']);
    assert.equal(body.filters.sinceDays, 3);
    assert.equal(body.status, undefined);
    const w = t.f.calls().filter((c) => c.script === 'ui-write.mjs' && !c.argv.includes('--dry-run'));
    assert.deepEqual(w[0].argv, ['scheduled-create', '--json']);

    assert.equal((await post(t.app.port, '/career/do/scheduled-create', 'name=&every=2')).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scheduled-create', 'name=x&unit=weeks')).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scheduled-create', 'name=x&unit=minutes&every=5')).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scheduled-create', 'name=x&timezone=Not/AZone')).status, 400);

    for (const [action, argv, status] of [['scheduled-resume', 'scheduled-update', 'active'], ['scheduled-pause', 'scheduled-update', 'paused'], ['scheduled-delete', 'scheduled-delete', null]]) {
      const r = await post(t.app.port, `/career/do/${action}`, `id=${id}&name=Weekly`);
      assert.equal(r.status, 303, action);
      assert.equal((await post(t.app.port, r.headers.location)).status, 303);
      const last = t.f.calls().filter((c) => c.script === 'ui-write.mjs' && !c.argv.includes('--dry-run')).pop();
      assert.deepEqual(last.argv, [argv, '--json']);
      if (status) assert.ok(staged().some((b) => b.id === id && b.status === status));
    }
    const edit = await post(t.app.port, '/career/do/scheduled-edit', `id=${id}&name=Renamed&every=3&unit=hours`);
    assert.equal(edit.status, 303);
    assert.equal((await post(t.app.port, '/career/do/scheduled-edit', 'id=nope&name=x')).status, 400);
    assert.equal((await post(t.app.port, '/career/do/scheduled-delete', 'id=nope')).status, 400);

    // Run now is a run: the confirm page names the job boards
    const runner = await post(t.app.port, '/career/do/run-start', `kind=scheduled-run&id=${id}`);
    assert.equal(runner.status, 303);
    const runnerPage = (await get(t.app.port, runner.headers.location)).body;
    assert.match(runnerPage, /job boards/);
    assert.match(runnerPage, /adds the new roles it finds to your Inbox/); // the script itself writes, and the page says so
    assert.equal((await post(t.app.port, '/career/do/run-start', 'kind=scheduled-run&id=--help')).status, 400);
  } finally { await t.close(); }
});

test('a broken scheduled read is a calm note, not an error page', async () => {
  const t = await rig();
  try {
    t.f.setMode('fail');
    const r = await get(t.app.port, '/career/scan?tab=scheduled');
    assert.equal(r.status, 200);
    assert.match(r.body, /could not be read right now/);
  } finally { await t.close(); }
});
