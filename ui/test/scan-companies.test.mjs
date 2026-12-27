// The free search of the companies on the person's own list (run kind "scan-companies"). Made-up data and a fake scanner only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';
import { makeFakeRoot } from './fake-job-search.mjs';
import { get, startApp } from './helpers.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const TOKEN = 'ab'.repeat(32);
const made = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

const LIST = `title_filter:
  positive:
    - "Backend Developer"
    - "Backend Engineer"
location_filter:
  always_allow:
    - "Germany"
  allow:
    - "Germany"
    - "Berlin"
tracked_companies: []
`;
const receipt = (over = {}) => JSON.stringify({ version: 'jobsearch.scan.receipt@1', scanned: 3, skipped: 0, found: 40, errors: [], added: 0, dry_run: true, ...over });
const OFFER = { url: 'https://example.com/jobs/1', company: 'Example Co', title: 'Backend Engineer', location: 'Berlin', postedAt: null, source: 'greenhouse-api' };
const ONE = receipt({ skipped: 2, offers: [OFFER], errors: [{ company: 'Sample Ltd', error: 'HTTP 500' }] });

function post(port, path, body = '') {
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

async function rig({ answer = ONE, list = LIST, look } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career'), { recursive: true });
  if (list) writeFileSync(join(f.dataDir, 'career', 'portals.yml'), list);
  writeFileSync(join(f.jobSearchDir, 'answer-scan.mjs.json'), answer);
  const runs = createRuns({ stateDir: join(f.dataDir, 'ui-state'), jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: RUN_KINDS });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runs, ...(look ? { look } : {}) });
  const search = async (kind = 'scan-companies') => {
    const start = await post(app.port, '/career/do/run-start', `kind=${kind}&back=%2Fcareer%2Fscan`);
    assert.equal(start.status, 303, start.body);
    const confirm = (await get(app.port, start.headers.location)).body;
    const go = await post(app.port, start.headers.location);
    const id = go.headers.location.split('/').pop();
    await wait(() => !['queued', 'running'].includes(runs.get(id).status));
    return { id, confirm, run: runs.get(id), page: (await get(app.port, `/career/scan?tab=free&run=${id}`)).body };
  };
  return { f, app, runs, search, close: () => app.close() };
}

test('search your companies: fixed flags, exit code 2 is a finished search, Add works', async () => {
  const t = await rig();
  try {
    t.f.setMode('exit3'); // another code is still a failure
    assert.equal((await t.search()).run.status, 'failed');
    t.f.setMode('exit2');
    const r = await t.search();
    assert.equal(r.run.status, 'done', r.run.error);
    assert.deepEqual(t.f.calls().at(-1).argv, ['--dry-run', '--json']);
    assert.match(r.confirm, /does not use Claude/);
    assert.match(r.confirm, /job pages of the companies on your list/);
    assert.match(r.confirm, /No AI is used/);
    assert.match(r.page, /Backend Engineer/);
    assert.match(r.page, /1 company could not be reached/);
    assert.match(r.page, /2 companies on your list have no job page this search can read/);
    assert.match(r.page, /name="one" value="https:\/\/example.com\/jobs\/1"/);
    const add = await post(t.app.port, '/career/do/scan-inbox-add', `runId=${r.id}&one=${encodeURIComponent(OFFER.url)}`);
    assert.equal(add.status, 303, add.body);
    assert.match((await get(t.app.port, add.headers.location)).body, /Add 1 role/);
  } finally { await t.close(); }
});

test('search your companies: exit code 2 of another run kind still fails', async () => {
  const t = await rig();
  try {
    writeFileSync(join(t.f.jobSearchDir, 'answer-scan-ats-full.mjs.json'), JSON.stringify({ offers: [] }));
    t.f.setMode('exit2');
    assert.equal((await t.search('scan-free')).run.status, 'failed');
  } finally { await t.close(); }
});

test('search your companies: nothing reached is a plain failure', async () => {
  const errors = ['A', 'B', 'C'].map((company) => ({ company, error: 'fetch failed' }));
  const t = await rig({ answer: receipt({ found: 0, errors }) });
  try {
    t.f.setMode('exit2');
    const r = await t.search();
    assert.equal(r.run.status, 'failed');
    assert.match(r.run.error, /None of the companies on your list could be reached/);
  } finally { await t.close(); }
});

test('search your companies: zero jobs names the words and places and where to change them', async () => {
  const t = await rig({ answer: receipt() });
  try {
    const r = await t.search();
    assert.equal(r.run.status, 'done', r.run.error);
    assert.match(r.page, /No jobs found/);
    assert.match(r.page, /Backend Developer, Backend Engineer/);
    assert.match(r.page, /Germany, Berlin/);
    assert.match(r.page, /already seen/);
    assert.match(r.page, /href="\/career\/portals"/);
  } finally { await t.close(); }
});

test('free search: the zero text names the words of the list and the typed ones', () => {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'portals.yml'), LIST);
  const fin = RUN_KINDS['scan-free'].finalize(JSON.stringify({ offers: [] }), { dataDir: f.dataDir, params: { positive: 'Python', allow: 'Hamburg' } });
  const s = JSON.parse(fin.artifacts['results.json']).summary;
  assert.deepEqual(s.words, ['Backend Developer', 'Backend Engineer', 'Python']);
  assert.deepEqual(s.places, ['Germany', 'Berlin', 'Hamburg']);
});

test('pages: a list gives both searches, no list offers to make one, in both looks', async () => {
  for (const look of ['classic', 'route']) {
    const t = await rig({ look });
    const bare = await rig({ look, list: null });
    try {
      const page = (await get(t.app.port, '/career/scan')).body;
      assert.match(page, /name="kind" value="scan-companies"/, look);
      assert.match(page, />Search these companies</);
      assert.match(page, />Search more job boards</);
      const none = (await get(bare.app.port, '/career/scan')).body;
      assert.match(none, /action="\/career\/do\/portals-start"/);
      assert.doesNotMatch(none, /value="scan-companies"/);
      assert.match(RUN_KINDS['scan-companies'].build({}, { dataDir: bare.f.dataDir }).error, /list/);
    } finally { await t.close(); await bare.close(); }
  }
});

test('after Make my list the next button searches those companies; the empty Fresh for you links to Find jobs', async () => {
  const t = await rig({ list: null, look: 'route' });
  try {
    const start = await post(t.app.port, '/career/do/portals-start', 'back=%2Fcareer%2Fscan');
    assert.equal(start.status, 303, start.body);
    const done = await post(t.app.port, start.headers.location);
    writeFileSync(join(t.f.dataDir, 'career', 'portals.yml'), LIST); // the fake script writes nothing
    const page = (await get(t.app.port, done.headers.location)).body;
    assert.match(page, /name="kind" value="scan-companies"/);
    assert.match(page, />Search these companies</);
    const fresh = (await get(t.app.port, '/career/inbox')).body;
    assert.match(fresh, /<a href="\/career\/scan">search for jobs<\/a>/);
  } finally { await t.close(); }
});

test('the confirm page says it when the list starts own scripts or add-ons, and only then', () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const dir = join(f.dataDir, 'career');
  mkdirSync(join(dir, 'config'), { recursive: true });
  const says = (list, plugins = '') => {
    writeFileSync(join(dir, 'portals.yml'), list);
    writeFileSync(join(dir, 'config', 'plugins.yml'), plugins);
    return /your own scripts or add-ons/.test(RUN_KINDS['scan-companies'].build({}, { dataDir: f.dataDir }).writes);
  };
  assert.equal(says(`${LIST}# parser:\n`, 'plugins:\n  apify:\n    enabled: false\n    # enabled: true\n'), false);
  assert.equal(says(`${LIST}  - name: Example Co\n    parser:\n      script: local/x.mjs\n`), true);
  assert.equal(says(`${LIST}  - {name: Example Co, "parser": {script: x.mjs}}\n`), true);
  assert.equal(says(LIST, 'plugins:\n  apify:\n    enabled: true\n'), true);
  assert.equal(says(LIST, 'plugins: {apify: {enabled: True}}\n'), true);
});
