// QA gap tests for module settings: every GET route of a turned-off part is gated, Project is unaffected,
// Home text from off parts, shortcuts, mask on /settings, and the stored file never changes on a GET.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';

const apps = [];
after(async () => { for (const a of apps) await a.close(); });
async function setup(modules, opts = {}) {
  const app = await startApp({ modules, ...opts });
  apps.push(app);
  return app;
}
const ONLY = (k) => ({ career: false, learn: false, letters: false, reminders: false, expenses: false, people: false, [k]: true });
const OFF_NOTE = /is turned off\. <a href="\/settings#m-/;

const CAREER_ROUTES = [
  '/career', '/career/applications', '/career/inbox', '/career/compare', '/career/selection', '/career/actions',
  '/career/follow-ups', '/career/history', '/career/runs', '/career/settings', '/career/cv', '/career/scan',
  '/career/apply-helper', '/career/analytics', '/career/portals', '/career/documents', '/career/assistant',
  '/career/assistant/abc', '/career/applications/1', '/career/applications/1/apply', '/career/applications/1/pdf/cv',
  '/career/applications/1/pdf/cover/download', '/career/applications/1/cv-studio', '/career/applications/1/cover-draft',
  '/career/applications.csv', '/career/runs/20261201-101010-abcdef12', '/career/documents/x.pdf/pdf',
  '/career/confirm/abc-123', '/career/actions/abc',
];
const OTHER = { learn: ['/learn'], letters: ['/letters'], reminders: ['/reminders'], expenses: ['/expenses'], people: ['/people'] };

test('every GET route of Job hunt is gated when career is off (200 and the note)', async () => {
  const app = await setup(ONLY('learn'));
  for (const p of CAREER_ROUTES) {
    const r = await get(app.port, p);
    assert.equal(r.status, 200, p);
    assert.match(r.body, OFF_NOTE, p);
    assert.match(r.body, /<title>Job hunt is turned off/, p);
    assert.ok(!r.body.includes('class="sec"'), `no Job hunt row on ${p}`);
  }
});

test('each other part is gated when off, with its own tab name; HEAD too', async () => {
  for (const [key, paths] of Object.entries(OTHER)) {
    const app = await setup(ONLY('career'));
    for (const p of paths) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, new RegExp(`href="/settings#m-${key}"`), p);
      const h = await get(app.port, p, { method: 'HEAD' });
      assert.equal(h.status, 200);
    }
  }
});

test('turned-off pages leak no data of the part', async () => {
  const app = await setup(ONLY('career'));
  writeFileSync(join(app.temp.dataDir, 'reminders.md'), '- [ ] 2026-12-10 | SECRETPAYLOAD | x\n');
  mkdirSync(join(app.temp.dataDir, 'people'), { recursive: true });
  writeFileSync(join(app.temp.dataDir, 'people', 'people.md'), '# People\n- SECRETNAME 1990-01-01\n');
  for (const p of ['/reminders', '/people', '/reminders/', '/people?x=1']) {
    const r = await get(app.port, p);
    assert.ok(!r.body.includes('SECRET'), p);
  }
});

test('on parts are not gated, unknown sub paths of off parts are still 404', async () => {
  const app = await setup({ ...ONLY('career'), learn: true });
  assert.ok(!OFF_NOTE.test((await get(app.port, '/learn')).body));
  assert.equal((await get(app.port, '/reminders/nope')).status, 404);
  assert.equal((await get(app.port, '/career/nope')).status, 404);
});

test('Project tab and /project are unaffected by any module state', async () => {
  const app = await setup(ONLY('learn'));
  const r = await get(app.port, '/project');
  assert.equal(r.status, 200);
  assert.ok(!OFF_NOTE.test(r.body));
  assert.match(r.body, /href="\/project"/);
  const bare = await setup(ONLY('learn'), { noProject: true });
  assert.equal((await get(bare.port, '/project')).status, 404);
});

test('Home with only Reminders on: no interview text, no Job hunt links in tiles or quick add', async () => {
  const app = await setup(ONLY('reminders'));
  writeFileSync(join(app.temp.dataDir, 'reminders.md'), '- [ ] 2026-12-09 | Pay rent | Money\n');
  const r = await get(app.port, '/');
  assert.equal(r.status, 200);
  assert.ok(!/interview/i.test(r.body.replace(/<script[\s\S]*?<\/script>/g, '')), 'no interview text');
  assert.ok(!r.body.includes('href="/career'), 'no link into Job hunt on Home');
  assert.ok(!r.body.includes('Evaluate a job link'));
});

test('Home with Reminders off: briefing has no reminder words even when the file has overdue items', async () => {
  const app = await setup(ONLY('career'));
  writeFileSync(join(app.temp.dataDir, 'reminders.md'), '- [ ] 2026-12-01 | Old thing | Money\n- [ ] 2026-12-09 | Today thing | Money\n');
  const r = await get(app.port, '/');
  const line = /<p class="briefing">([\s\S]*?)<\/p>/.exec(r.body)[1];
  assert.ok(!/reminder|overdue/i.test(line), line);
  assert.ok(!r.body.includes('Old thing'));
});

test('shortcut list and drawer: Settings is offered; keys.js maps g s to /settings', async () => {
  const app = await setup(ONLY('career'));
  const r = await get(app.port, '/');
  assert.match(r.body, /<kbd>g then s<\/kbd>/);
  assert.match(r.body, /id="more-menu"[\s\S]*href="\/settings"/);
  const js = (await get(app.port, '/static/keys.js')).body;
  assert.match(js, /s: '\/settings'/);
});

test('mask support on /settings: flag, mask button and mask script are on the page', async () => {
  const app = await setup(ONLY('career'));
  const r = await get(app.port, '/settings');
  assert.match(r.body, /class="mask-flag"/);
  assert.match(r.body, /id="mask-toggle"/);
  assert.match(r.body, /src="\/static\/mask\.js"/);
  assert.ok(!/data-mask/.test(r.body.split('<main>')[1].split('</main>')[0]), 'nothing on Settings is marked private');
});

test('GET of any gated or settings page never creates ui-state', async () => {
  const app = await setup(null);
  for (const p of ['/', '/settings', '/learn', '/career', '/career/applications.csv', '/nope']) await get(app.port, p);
  assert.ok(!existsSync(join(app.temp.dataDir, 'ui-state')));
});

test('a stored file with all false, or with modules as a list, gives the default (only Job hunt)', async () => {
  const app = await setup(null);
  mkdirSync(join(app.temp.dataDir, 'ui-state'));
  const f = join(app.temp.dataDir, 'ui-state', 'settings.json');
  for (const bad of [{ modules: { career: false } }, { modules: ['career'] }, { modules: 'x' }, []]) {
    writeFileSync(f, JSON.stringify(bad));
    const r = await get(app.port, '/learn');
    assert.match(r.body, OFF_NOTE, JSON.stringify(bad));
    assert.ok(!OFF_NOTE.test((await get(app.port, '/career')).body));
  }
  assert.equal(readFileSync(f, 'utf8'), JSON.stringify([]), 'reads never rewrite the file');
});
