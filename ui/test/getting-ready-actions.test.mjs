// The claude-check and getting-ready-show actions through the real server, with the fake claude program.
// Temp folders and made-up data only; never the real claude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { readGettingReady, markReadyShown } from '../src/data/getting-ready-state.mjs';

const TOKEN = 'd'.repeat(64);
function post(port, path, body, { token = TOKEN } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${token}&` : ''}${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
async function setup(extra = {}) {
  const f = makeFakeRoot();
  const fc = makeFakeClaude(f.root, { delayMs: 700 });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: fc.path }, ...extra });
  return { f, fc, app };
}
const wait = async (cond, ms = 5000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

test('both actions are registered and direct', () => {
  assert.equal(DEFINITIONS['claude-check'].direct, true);
  assert.equal(DEFINITIONS['getting-ready-show'].direct, true);
});

test('claude-check starts one run; a second press while it runs starts nothing', async () => {
  const { fc, app } = await setup();
  try {
    const a = await post(app.port, '/career/do/claude-check', 'back=/getting-ready');
    assert.equal(a.status, 303);
    assert.equal(a.headers.location, '/getting-ready');
    const b = await post(app.port, '/career/do/claude-check', 'back=/getting-ready');
    assert.equal(b.status, 303);
    await wait(() => fc.calls().length >= 1);
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(fc.calls().length, 1);
  } finally { await app.close(); }
});

test('the back address is only one of our own pages', async () => {
  const { app } = await setup();
  try {
    assert.equal((await post(app.port, '/career/do/claude-check', 'back=/')).headers.location, '/');
    await new Promise((r) => setTimeout(r, 900));
    assert.equal((await post(app.port, '/career/do/claude-check', 'back=//evil.example')).headers.location, '/getting-ready');
  } finally { await app.close(); }
});

test('a POST without the CSRF token is refused and starts nothing', async () => {
  const { fc, app } = await setup();
  try {
    assert.equal((await post(app.port, '/career/do/claude-check', 'back=/', { token: '' })).status, 403);
    assert.equal((await post(app.port, '/career/do/getting-ready-show', 'back=/', { token: 'e'.repeat(64) })).status, 403);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(fc.calls().length, 0);
  } finally { await app.close(); }
});

test('both actions still work when the Job hunt part is off', async () => {
  const { app } = await setup({ modules: { career: false, learn: true, letters: true, reminders: true, expenses: true, people: true } });
  try {
    assert.equal((await post(app.port, '/career/do/claude-check', 'back=/getting-ready')).status, 303);
    assert.equal((await post(app.port, '/career/do/getting-ready-show', 'back=/settings')).headers.location, '/settings');
  } finally { await app.close(); }
});

test('getting-ready-show clears the ready note', async () => {
  const { f, app } = await setup();
  try {
    const dir = join(f.dataDir, 'ui-state');
    mkdirSync(dir, { recursive: true });
    markReadyShown(dir);
    assert.ok(readGettingReady(dir).readyShownAt);
    assert.equal((await post(app.port, '/career/do/getting-ready-show', 'back=/')).status, 303);
    assert.equal(readGettingReady(dir).readyShownAt, '');
  } finally { await app.close(); }
});
