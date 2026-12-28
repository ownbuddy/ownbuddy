// Settings page, the setup actions (do, confirm, staged input, script lines) and the Today banner helper.
// Fake scripts only, made-up data in temp folders.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { setupBanner, warmSetupBanner } from '../src/pages/career-settings.mjs';
import { createSetupReads, summarizeDoctor } from '../src/data/setup.mjs';

const TOKEN = 'c'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const READ = {
  ok: true, exists: true, name: 'Example Person', email: 'person@example.com', location: 'Example City', roles: ['Example Role'],
  pay: { range: '50000-60000', currency: 'EUR', remote: 'Remote first' },
  sections: [{ id: 'exitNarrative', heading: '## Your Exit Narrative', state: 'template' }],
  facts: ['Prefers remote work'],
  defaults: { applied_first_days: 7 }, overrides: { applied_first_days: 5 }, effective: {}, enabled: true,
};
const DOCTOR = { onboardingNeeded: false, missing: [], unpersonalized: [{ path: 'modes/_profile.md', reason: 'template', impact: 'Every score changes.' }], warnings: [] };

async function setup(doctor = DOCTOR) {
  const f = makeFakeRoot();
  made.push(f.root);
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify(READ));
  writeFileSync(join(f.jobSearchDir, 'answer-doctor.mjs.json'), JSON.stringify(doctor));
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root });
  const post = (path, body) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  return { f, app, post, close: () => app.close() };
}

const staged = (dataDir, file) => {
  const base = join(dataDir, 'ui-state', 'inputs');
  const dirs = existsSync(base) ? readdirSync(base) : [];
  return dirs.map((d) => join(base, d, file)).filter(existsSync).map((p) => readFileSync(p, 'utf8'));
};

test('settings page shows every section, the read values, forms with csrf, and no product name', async () => {
  const t = await setup();
  try {
    const r = await get(t.app.port, '/career/settings');
    assert.equal(r.status, 200);
    for (const h of ['Setup check', 'Profile', 'Personalization', 'Remembered facts', 'Follow-up settings']) assert.match(r.body, new RegExp(`<h2>${h}</h2>`));
    assert.match(r.body, /value="Example Person"/);
    assert.match(r.body, /value="50000"/);
    assert.match(r.body, /Prefers remote work/);
    assert.match(r.body, /placeholder="7"/);
    assert.match(r.body, /Every score changes/);
    for (const a of ['profile-set', 'personalization-set', 'memory-add', 'cadence-set']) assert.match(r.body, new RegExp(`action="/career/do/${a}"`));
    assert.match(r.body, /name="csrf"/);
    assert.doesNotMatch(r.body, /job-search/i);
    assert.doesNotMatch(r.body, /style=/);
  } finally { await t.close(); }
});

test('profile-set: do stages the input, the confirm page shows the fields, confirm runs ui-write with --json', async () => {
  const t = await setup();
  try {
    const d = await t.post('/career/do/profile-set', 'name=Example+Person&location=Example+City&roles=A%0AB&compMin=50000&compMax=60000&back=/career/settings');
    assert.equal(d.status, 303, d.body);
    assert.deepEqual(staged(t.f.dataDir, 'profile-set.json').map((s) => JSON.parse(s)), [{ name: 'Example Person', location: 'Example City', roles: ['A', 'B'], compMin: 50000, compMax: 60000 }]);
    const calls0 = t.f.calls().filter((c) => c.script === 'ui-write.mjs').length;
    const page = await get(t.app.port, d.headers.location);
    assert.match(page.body, /Location: Example City/);
    assert.match(page.body, /Target roles: A, B/);
    assert.equal(t.f.calls().filter((c) => c.script === 'ui-write.mjs').length, calls0 + 1); // the dry run
    const dry = t.f.calls().filter((c) => c.script === 'ui-write.mjs').pop();
    assert.deepEqual(dry.argv, ['profile-set', '--dry-run', '--json']);
    const c = await t.post(d.headers.location, '');
    assert.equal(c.status, 303);
    const real = t.f.calls().filter((x) => x.script === 'ui-write.mjs').pop();
    assert.deepEqual(real.argv, ['profile-set', '--json']);
    const log = readFileSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl'), 'utf8');
    assert.doesNotMatch(log, /Example City/);
  } finally { await t.close(); }
});

test('cv-save: refuses an empty CV before any script runs, and never logs the CV text', async () => {
  const t = await setup();
  try {
    const empty = await t.post('/career/do/cv-save', 'text=+++%0A');
    assert.equal(empty.status, 400);
    assert.deepEqual(t.f.calls().filter((c) => c.script === 'ui-write.mjs'), []);
    const d = await t.post('/career/do/cv-save', `text=${encodeURIComponent('# CV -- Example Person\n\n- Secret example line')}`);
    assert.equal(d.status, 303);
    assert.match((await get(t.app.port, d.headers.location)).body, /After: 3 lines/);
    await t.post(d.headers.location, '');
    assert.doesNotMatch(readFileSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl'), 'utf8'), /Secret example/);
    assert.match(staged(t.f.dataDir, 'cv-save.md')[0], /Secret example line/);
  } finally { await t.close(); }
});

test('bad form values are refused', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post('/career/do/profile-set', 'compMin=50000')).status, 400);
    assert.equal((await t.post('/career/do/profile-set', 'compMin=9&compMax=5')).status, 400);
    assert.equal((await t.post('/career/do/cadence-set', 'applied_first_days=-1')).status, 400);
    assert.equal((await t.post('/career/do/memory-add', 'fact=')).status, 400);
    assert.equal((await t.post('/career/do/personalization-set', 'exitNarrative=')).status, 400);
    assert.equal((await t.post('/career/do/cadence-set', 'applied_first_days=4&enabled=off')).status, 303);
  } finally { await t.close(); }
});

test('Today banner: empty until the setup check is cached, then shown only when something is missing', async () => {
  const t = await setup();
  try {
    const ctx = { rootDir: t.f.root, dataDir: t.f.dataDir };
    assert.equal((setupBanner(ctx).__html ?? ""), '');
    await warmSetupBanner(ctx);
    assert.match((setupBanner(ctx).__html ?? ""), /Finish your setup/);
    assert.match((setupBanner(ctx).__html ?? ""), /href="\/getting-ready"/);
    const calls = t.f.calls().filter((c) => c.script === 'doctor.mjs').length;
    await warmSetupBanner(ctx);
    assert.equal(t.f.calls().filter((c) => c.script === 'doctor.mjs').length, calls); // cached for 60 seconds
  } finally { await t.close(); }
});

test('setup check: clean answer gives no banner; summarizeDoctor drops junk; a failing read is a message', async () => {
  const t = await setup({ onboardingNeeded: false, missing: [], unpersonalized: [], warnings: [] });
  try {
    const ctx = { rootDir: t.f.root, dataDir: t.f.dataDir };
    await warmSetupBanner(ctx);
    assert.equal((setupBanner(ctx).__html ?? ""), '');
    t.f.setMode('fail');
    const r = await createSetupReads(ctx).profile();
    assert.equal(r.ok, false);
    assert.match(r.message, /not available right now/);
  } finally { await t.close(); }
  assert.deepEqual(summarizeDoctor(null).missing, []);
  assert.equal(summarizeDoctor({ onboardingNeeded: true, missing: ['cv.md', 7] }).needed, true);
});

test('Today banner: the optional job boards list alone never says the setup is unfinished', async () => {
  const t = await setup({ onboardingNeeded: true, missing: ['portals.yml'], unpersonalized: [], warnings: [] });
  try {
    const ctx = { rootDir: t.f.root, dataDir: t.f.dataDir };
    await warmSetupBanner(ctx);
    assert.equal((setupBanner(ctx).__html ?? ''), '');
  } finally { await t.close(); }
});
