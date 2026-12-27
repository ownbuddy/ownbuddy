// First day: a job is never scored before the person said which roles they want, the next step leads to the next missing
// thing, and every "go and do it" button lands where it can be done. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { scoreNeeds } from '../src/data/score-ready.mjs';
import { runKind as evaluate } from '../src/run/run-kinds/evaluate.mjs';
import { createState } from '../src/state.mjs';
import { cleanUp } from './clean-up.mjs';

const TOKEN = 'a'.repeat(64);
const RUN = '20261209-100000-abcdef12';
const NEXT = '20261209-100500-abcdef13';
const url = 'https://example.com/jobs/1';
const closers = [];
after(() => cleanUp(closers));

const CV = '# Sam Example\n\nBaker of bread.\n';
const NO_ROLES = 'candidate:\n  full_name: Sam Example\n';
const TEMPLATE = readFileSync(new URL('../../job-search/modes/_profile.template.md', import.meta.url), 'utf8');
const plan = (section) => `# User Profile\n\n## Your Target Roles\n\n${section}\n\n## Your Exit Narrative\n\nx\n`;
const files = (profile = NO_ROLES, userMd = null) => ({ 'career/cv.md': CV, 'career/config/profile.yml': profile, ...(userMd === null ? {} : { 'career/modes/_profile.md': userMd }) });

function folder(given) {
  const temp = makeTemp();
  closers.push(() => temp.cleanup());
  writeFiles(temp.dataDir, given);
  return temp;
}
const needs = (given) => scoreNeeds(folder(given).dataDir);

async function world(given = files(), list = []) {
  const temp = folder(given);
  const calls = [];
  const runs = {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, active: () => [], readFile: () => null, notices: () => [], events: () => [], files: () => [],
    proposal: () => null, on() {}, flags: () => ({}), logPath: () => null,
    start(kind, params) { calls.push([kind, params]); return { ok: true, run: { id: NEXT, kind, params, status: 'running' } }; },
  };
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, runs, look: 'route' });
  const classic = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, runs });
  closers.push(() => app.close(), () => classic.close());
  const post = (path, fields = {}) => new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume(); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location }));
    });
    req.on('error', fail); req.end(data);
  });
  return { dataDir: temp.dataDir, calls, post, page: async (p, look) => (await get(look === 'classic' ? classic.port : app.port, p)).body };
}

test('no roles in any place: every way to score, and Try again, asks for them and starts nothing', async () => {
  const list = [{ id: RUN, kind: 'evaluate', params: { url }, status: 'failed', error: 'It broke.', time: '2026-12-09T10:00:00.000Z' }];
  const w = await world(files(), list);
  assert.equal(scoreNeeds(w.dataDir), 'roles');
  for (const [name, fields] of [['ai-evaluate', { url }], ['one-click-start', { url }], ['paste-jobs', { text: `${url}\nhttps://example.com/jobs/2` }], ['run-start', { kind: 'evaluate', url }]]) {
    assert.equal((await w.post(`/career/do/${name}`, fields)).location, '/getting-ready?need=roles', name);
  }
  assert.equal((await w.post(`/tasks/retry/${RUN}`, { stay: '1' })).location, '/getting-ready?need=roles');
  assert.deepEqual(w.calls, []);
  assert.match(evaluate.build({ url }, { today: '2026-12-09', dataDir: w.dataDir }).error, /Say which roles you want first.*nothing was charged/);
  const page = await w.page('/getting-ready?need=roles');
  assert.match(page, /data-keep-job[\s\S]{0,300}Say which roles you want first[^<]*<a href="#targets">/);
  assert.match(page, /id="targets" open/);
});

test('work that already started goes on without roles, but never without a CV', () => {
  const { dataDir } = folder(files());
  const env = { today: '2026-12-09', dataDir };
  for (const more of [{ oneClick: RUN }, { bulk: RUN, bulkItem: '1' }]) assert.equal(evaluate.build({ url, ...more }, env).key, 'fetchJd');
  assert.doesNotMatch(String(evaluate.build({ url, postingRun: RUN }, env).error), /roles/);
  const bare = folder({ 'career/config/profile.yml': NO_ROLES });
  assert.match(evaluate.build({ url, oneClick: RUN }, { ...env, dataDir: bare.dataDir }).error, /Add your CV first/);
});

test('roles in the plan: a table of their own counts, the untouched sample table does not', () => {
  const sample = TEMPLATE.slice(TEMPLATE.indexOf('## Your Target Roles'), TEMPLATE.indexOf('## Your Adaptive Framing')).replace('## Your Target Roles', '');
  assert.equal(needs(files(NO_ROLES, TEMPLATE)), 'roles', 'the copied template');
  assert.equal(needs(files(NO_ROLES, plan(sample.replace(/<!--[\s\S]*?-->/, '')))), 'roles', 'the same rows without the comment');
  assert.equal(needs(files(NO_ROLES, plan('Nothing added here yet. Use config/profile.yml and cv.md for this, and do not guess.'))), 'roles');
  assert.equal(needs(files(NO_ROLES, plan('| Archetype | Thematic axes | What they buy |\n|---|---|---|'))), 'roles', 'a head without rows');
  assert.equal(needs(files(NO_ROLES, '# User Profile\n')), 'roles', 'no such section');
  assert.equal(needs(files(NO_ROLES, plan('| Archetype | Thematic axes | What they buy |\n|---|---|---|\n| **Baker** | bread | early hours |'))), '');
  assert.equal(needs(files(NO_ROLES, TEMPLATE.replace('**AI Transformation Lead**', '**Head Baker**'))), '', 'one row changed');
  assert.equal(needs(files(NO_ROLES, TEMPLATE.replace(/\| \*\*AI Transformation Lead\*\*.*\n/, ''))), '', 'one row taken out');
  assert.equal(needs(files(NO_ROLES, plan('I want to bake.'))), '', 'their own words');
});

test('roles in the profile: every way of writing them counts, empty ones do not', () => {
  const yes = [
    'target_roles:\n  primary:\n    - "Baker"\n', 'target_roles:\n  primary:\n  - Baker\n', 'target_roles:\n  primary: ["Baker", "Cook"]\n',
    'target_roles:\n  primary: [\n    "Baker",\n  ]\n', 'target_roles: # mine\n  # a comment\n  primary: # here\n    # another\n    - Baker # yes\n',
    'target_roles:\n  primary: []\n  archetypes:\n    - name: "Baker"\n      level: "Senior"\n', 'target_roles:\n  primary: Baker\n',
    'target_roles: {primary: ["Baker"]}\n', '"target_roles":\n  "primary":\n    - Baker\n', 'target_roles:\n  - Baker\n', 'target_roles: &mine\n  primary: []\n',
    'target_roles:\r\n  primary:\r\n    - Baker\r\n', 'target_roles:\n  <<: *mine\n', '{ target_roles: { primary: [Baker] } }\n', '  candidate:\n    full_name: Sam\n', 'not a settings file\n',
  ];
  const no = [
    NO_ROLES, 'target_roles:\n  primary: []\n  archetypes: []\n', 'target_roles:\n  primary: [ ] # none yet\n', 'target_roles:\n',
    'target_roles: {}\nnarrative:\n  headline: x\n', 'target_roles:\n  seniority: "Senior"\n  avoid_industries:\n  - Gambling\n',
    'target_roles:\n  primary:\n    - ""\n  avoid_industries:\n    - Gambling\n', '# target_roles:\n#   primary:\n#     - Baker\ncandidate:\n  full_name: Sam\n',
    'target_roles:\n  primary:\nnarrative:\n  superpowers:\n    - baking\n',
  ];
  for (const y of yes) assert.equal(needs(files(y)), '', JSON.stringify(y));
  for (const y of no) assert.equal(needs(files(y)), 'roles', JSON.stringify(y));
});

test('the next step after a save: the CV, then the profile, then the roles, then the first job', async () => {
  const w = await world({});
  const id = createState(`${w.dataDir}/ui-state`).appendLog({ action: 'profile-set', ok: true, summary: 'Done. Saved.', sentence: 'Saved.', args: {} }).id;
  const next = async () => [...(await w.page(`/career/actions/${id}`)).matchAll(/href="([^"]*)">Next step: ([^<]*)</g)].map((m) => `${m[2]} -> ${m[1]}`);
  assert.deepEqual(await next(), ['add your CV -> /career/cv']);
  writeFiles(w.dataDir, { 'career/cv.md': CV });
  assert.deepEqual(await next(), ['Getting ready -> /getting-ready']);
  writeFiles(w.dataDir, { 'career/config/profile.yml': NO_ROLES });
  assert.deepEqual(await next(), ['say which roles you want -> /getting-ready#targets']);
  writeFiles(w.dataDir, { 'career/config/profile.yml': 'target_roles:\n  primary:\n    - Baker\n' });
  assert.deepEqual(await next(), ['score your first job -> /career?paste=1#one-click-text']);
  writeFiles(w.dataDir, {
    'career/config/profile.yml': NO_ROLES,
    'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Beta Co | Baker | 4.0/5 | Applied | ❌ | - | |\n',
  });
  assert.deepEqual(await next(), [], 'someone with jobs sees no new button');
});

test('the paste box is one click away, and My CV says why the person is there, in both looks', async () => {
  const w = await world({});
  for (const look of ['route', 'classic']) {
    assert.match(await w.page('/career/cv?need=cv', look), /data-keep-job[\s\S]{0,200}Add your CV first[^<]*nothing was charged/, `cv, ${look}`);
    assert.doesNotMatch(await w.page('/career/cv', look), /data-keep-job/);
    assert.match(await w.page('/career?paste=1', look), /id="one-click-text"/);
  }
  assert.match(await w.page('/career?paste=1'), /<details class="rp-fold rf-box-fold" open><summary>Paste a job/);
  assert.match(await w.page('/career/applications'), /href="\/career\?paste=1#one-click-text">Paste a job<\/a> <a class="btn btn-secondary" href="\/career\/inbox">Find jobs/);
});
