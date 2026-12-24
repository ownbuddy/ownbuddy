// Settings end to end through startApp({ modules: null }): the choice is read from the file on every request.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';

const TOKEN = 'c'.repeat(64);
const apps = [];
after(async () => { for (const a of apps) await a.close(); });

async function setup(opts = {}) {
  const app = await startApp({ csrfToken: TOKEN, modules: null, ...opts });
  apps.push(app);
  const dataDir = app.temp ? app.temp.dataDir : opts.dataDir;
  const file = join(dataDir, 'ui-state', 'settings.json');
  const post = (module, on) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&module=${module}&on=${on}`;
    const req = request({ host: '127.0.0.1', port: app.port, path: '/career/do/modules-set', method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume(); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location }));
    });
    req.on('error', fail); req.end(data);
  });
  return { app, dataDir, file, post, get: (p) => get(app.port, p) };
}
const topbar = (b) => /<nav class="modbar"[^>]*>([\s\S]*?)<\/nav>/.exec(b)[1];
const bottom = (b) => b.slice(b.indexOf('</main>'));

test('1 gear link on every kind of page', async () => {
  const t = await setup();
  for (const p of ['/', '/career', '/settings', '/nope']) {
    const r = await t.get(p);
    assert.match(r.body, /href="\/settings" aria-label="Settings" title="Settings"/, p);
  }
});

test('2 fresh copy shows Home, Job hunt and Project only; no Project without the folder', async () => {
  const t = await setup();
  const bar = topbar((await t.get('/')).body);
  assert.match(bar, />Home</); assert.match(bar, />Job hunt</); assert.match(bar, />Project</);
  for (const n of ['Study notes', 'Documents', 'Reminders', 'Expenses', 'Friends']) assert.ok(!bar.includes(n), n);
  assert.ok(!existsSync(t.file), 'a GET makes no file');
  const f = await setup({ noProject: true });
  assert.ok(!topbar((await f.get('/')).body).includes('Project'));
});

test('3 turning a part on and off changes top bar, phone bar, drawer and Home', async () => {
  const t = await setup();
  const on = await t.post('learn', '1');
  assert.equal(on.status, 303);
  assert.equal(on.location, '/settings?saved=learn#m-learn');
  const r = await t.get('/');
  assert.match(topbar(r.body), /Study notes/);
  assert.match(bottom(r.body), /Study notes/);
  assert.match(r.body, /href="\/learn"/);
  assert.equal(JSON.parse(readFileSync(t.file, 'utf8')).modules.learn, true);
  await t.post('learn', '0');
  const r2 = await t.get('/');
  assert.ok(!topbar(r2.body).includes('Study notes'));
  assert.ok(!r2.body.includes('href="/learn"'));
});

test('4 a turned-off part shows the note with status 200; unknown URLs stay 404', async () => {
  const t = await setup();
  await t.post('learn', '1');
  await t.post('career', '0');
  for (const p of ['/reminders', '/career/applications', '/career/applications.csv', '/career/applications/1/pdf/cv']) {
    const r = await t.get(p);
    assert.equal(r.status, 200, p);
    assert.match(r.body, /is turned off\. <a href="\/settings#m-\w+">Turn it on in Settings\./, p);
  }
  await t.post('learn', '0').then(() => 0);
  assert.equal((await t.get('/learn/nope')).status, 404);
  assert.equal((await t.get('/career/nope')).status, 404);
});

test('5 the last part on cannot be turned off', async () => {
  const t = await setup();
  const r = await t.post('career', '0');
  assert.equal(r.status, 303);
  assert.equal(r.location, '/settings?error=last');
  assert.ok(!existsSync(t.file) || JSON.parse(readFileSync(t.file, 'utf8')).modules?.career !== false);
  assert.match((await t.get('/career')).body, /Job hunt/);
});

test('6 a corrupt file falls back to the default; other keys are kept on a save', async () => {
  const t = await setup();
  mkdirSync(join(t.dataDir, 'ui-state'), { recursive: true });
  writeFileSync(t.file, '{not json');
  const r = await t.get('/');
  assert.equal(r.status, 200);
  assert.ok(!topbar(r.body).includes('Study notes'));
  writeFileSync(t.file, JSON.stringify({ claudePath: '/x/claude', modules: 'bad' }));
  assert.equal((await t.get('/')).status, 200);
  await t.post('people', '1');
  const saved = JSON.parse(readFileSync(t.file, 'utf8'));
  assert.equal(saved.claudePath, '/x/claude');
  assert.equal(saved.modules.people, true);
  assert.ok(t.file.startsWith(join(t.dataDir, 'ui-state')));
});
