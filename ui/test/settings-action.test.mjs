// The modules-set action through the real server. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';

const TOKEN = 'd'.repeat(64);

function post(port, path, body, { token = TOKEN, origin } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${token}&` : ''}${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: origin ?? `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
const file = (app) => join(app.temp.dataDir, 'ui-state', 'settings.json');
const modulesIn = (app) => JSON.parse(readFileSync(file(app), 'utf8')).modules;
const URL_ = '/career/do/modules-set';

test('modules-set is registered and direct', () => {
  assert.equal(DEFINITIONS['modules-set'].direct, true);
});

test('a good POST answers 303, saves one key and keeps the other keys', async () => {
  const app = await startApp({ csrfToken: TOKEN, modules: null });
  try {
    mkdirSync(join(app.temp.dataDir, 'ui-state'));
    writeFileSync(file(app), JSON.stringify({ claudePath: '/x/claude', claudeLanes: 2 }));
    const r = await post(app.port, URL_, 'module=learn&on=1');
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/settings?saved=learn#m-learn');
    const saved = JSON.parse(readFileSync(file(app), 'utf8'));
    assert.equal(saved.modules.learn, true);
    assert.equal(saved.modules.career, true);
    assert.equal(saved.claudePath, '/x/claude');
    assert.equal(saved.claudeLanes, 2);
    assert.equal((await post(app.port, URL_, 'module=learn&on=0')).status, 303);
    assert.equal(modulesIn(app).learn, false);
  } finally { await app.close(); }
});

test('missing token and foreign origin are refused 403 and nothing is written', async () => {
  const app = await startApp({ csrfToken: TOKEN, modules: null });
  try {
    assert.equal((await post(app.port, URL_, 'module=learn&on=1', { token: '' })).status, 403);
    assert.equal((await post(app.port, URL_, 'module=learn&on=1', { token: 'e'.repeat(64) })).status, 403);
    assert.equal((await post(app.port, URL_, 'module=learn&on=1', { origin: 'http://evil.example' })).status, 403);
    assert.throws(() => readFileSync(file(app)));
  } finally { await app.close(); }
});

test('unknown module and bad on value are 400', async () => {
  const app = await startApp({ csrfToken: TOKEN, modules: null });
  try {
    for (const body of ['module=nope&on=1', 'module=&on=1', 'module=constructor&on=1', 'module=learn&on=2', 'module=learn&on=', 'module=learn', 'on=1']) {
      assert.equal((await post(app.port, URL_, body)).status, 400, body);
    }
    const r = await post(app.port, URL_, 'module=nope&on=1');
    assert.equal(r.body, 'That part is not known.');
    assert.throws(() => readFileSync(file(app)));
  } finally { await app.close(); }
});

test('turning off the last module redirects to ?error=last and leaves the file as it was', async () => {
  const app = await startApp({ csrfToken: TOKEN, modules: null });
  try {
    mkdirSync(join(app.temp.dataDir, 'ui-state'));
    const before = JSON.stringify({ claudeLanes: 1, modules: { career: true, learn: false, letters: false, reminders: false, expenses: false, people: false } });
    writeFileSync(file(app), before);
    const r = await post(app.port, URL_, 'module=career&on=0');
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/settings?error=last');
    assert.equal(readFileSync(file(app), 'utf8'), before);
  } finally { await app.close(); }
});

test('a symlinked settings.json gives a plain error, not a crash, and the server keeps answering', async () => {
  const app = await startApp({ csrfToken: TOKEN, modules: null });
  try {
    const dir = join(app.temp.dataDir, 'ui-state');
    mkdirSync(dir);
    const target = join(app.temp.base, 'elsewhere.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, 'settings.json'));
    const r = await post(app.port, URL_, 'module=learn&on=1');
    assert.equal(r.status, 500);
    assert.match(r.body, /could not be (saved|read)/);
    assert.equal(readFileSync(target, 'utf8'), '{}');
    assert.equal((await get(app.port, '/')).status, 200);
  } finally { await app.close(); }
});
