// The set-up buttons: confirm page first, then a normal task. Made-up installers in a temp folder only;
// the real installer, the real schedule script and the real browser download never run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { planSetupRun } from '../src/run/setup-commands.mjs';
import { buildChecklist } from '../src/data/getting-ready.mjs';

const TOKEN = 'd'.repeat(64);
function post(port, path, body = '') {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 40)); } };
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, 0o755); };

async function setup({ exit = 0, modules } = {}) {
  const f = makeFakeRoot();
  const log = join(f.root, 'ran.txt');
  const bash = join(f.root, 'fake-bash');
  put(bash, `#!/bin/sh\nprintf '%s\\n' "claude $*" >> '${log}'\nexit ${exit}\n`);
  put(join(f.root, 'job-search', 'scripts', 'install-scan-schedule.sh'), `printf '%s\\n' "schedule $*" >> '${log}'\nexit ${exit}\n`);
  put(join(f.root, 'job-search', 'node_modules', 'playwright', 'cli.js'), `require('node:fs').appendFileSync(${JSON.stringify(log)}, 'browser ' + process.argv.slice(2).join(' ') + '\\n'); process.exit(${exit});\n`);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { setup: { bash, platform: 'darwin' } }, claudeFind: { candidates: [], platform: 'darwin' }, ...(modules ? { modules } : {}) });
  const ran = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  // press the button, read the confirm page, say yes
  const confirm = async (what) => {
    const r = await post(app.port, '/career/do/setup-start', `what=${what}`);
    assert.equal(r.status, 303);
    const page = await get(app.port, r.headers.location);
    assert.deepEqual(ran(), [], 'nothing runs before the yes');
    const yes = await post(app.port, r.headers.location);
    return { page: page.body, to: yes.headers.location, status: yes.status };
  };
  return { f, app, ran, confirm };
}

for (const [what, expect, words] of [
  ['claude', /^claude -c set -o pipefail; curl --proto '=https' -fsSL https:\/\/claude\.ai\/install\.sh \| bash$/, /claude\.ai\/install\.sh[\s\S]*can be undone/],
  ['browser', /^browser install chromium$/, /cdn\.playwright\.dev[\s\S]*playwright\.download\.prss\.microsoft\.com[\s\S]*can be undone/],
  ['schedule', /^schedule $/, /every 15 minutes[\s\S]*can be undone/],
  ['schedule-remove', /^schedule remove$/, /saved scans are kept[\s\S]*can be undone/],
]) {
  test(`${what}: the confirm page says what and from where, then the fixed command runs as a task`, async () => {
    const { app, ran, confirm } = await setup();
    try {
      const c = await confirm(what);
      assert.match(c.page, words);
      assert.equal(c.status, 303);
      await wait(() => ran().length === 1);
      assert.match(ran()[0], expect);
      await wait(async () => /setup|Claude|browser|schedule/i.test((await get(app.port, '/tasks')).body));
    } finally { await app.close(); }
  });
}

test('a failed step says so in plain words, without the program output', async () => {
  const { app, confirm } = await setup({ exit: 3 });
  try {
    const c = await confirm('browser');
    await wait(async () => (await get(app.port, c.to)).body.includes('The browser program could not be installed.'));
    assert.doesNotMatch((await get(app.port, c.to)).body, /<h2>Result<\/h2>/);
  } finally { await app.close(); }
});

test('installing Claude Code works with Job hunt off, and a failure shows on Getting ready', async () => {
  const { app, confirm } = await setup({ exit: 1, modules: { career: false, learn: true, letters: true, reminders: true, expenses: true, people: true } });
  try {
    const c = await confirm('claude');
    assert.match(c.page, /Install Claude Code on this Mac/);
    assert.equal(c.to, '/getting-ready');
    await wait(async () => (await get(app.port, '/getting-ready')).body.includes('Claude Code could not be installed.'));
  } finally { await app.close(); }
});

test('an unknown step is refused; other systems have no install button and no installer', async () => {
  const { app } = await setup();
  try { assert.equal((await post(app.port, '/career/do/setup-start', 'what=rm')).status, 400); } finally { await app.close(); }
  assert.ok(planSetupRun({ key: 'claude' }, { jobSearchDir: '/x', dataDir: '/x', setup: { platform: 'linux' } }).error);
  assert.ok(planSetupRun({ key: 'claude' }, { jobSearchDir: '/x', dataDir: '/x', setup: { platform: 'darwin' } }).error, 'never the real installer in a test');
  const item = (platform) => buildChecklist({ claudeFound: false, platform }).items.find((i) => i.id === 'claude-installed');
  assert.equal(item('darwin').fix.kind, 'install');
  assert.doesNotMatch(item('darwin').sentence, /terminal/i);
  assert.equal(item('linux').fix.kind, 'copy');
});

const card = (body) => /action="\/tasks\/retry\/([^"]+)"/.exec(body)?.[1];

test('set-up runs never start again without their confirm page', async () => {
  const { app, ran, confirm } = await setup({ exit: 3 });
  try {
    await confirm('browser');
    await wait(async () => (await get(app.port, '/tasks')).body.includes('could not be installed'));
    const id = card((await get(app.port, '/tasks')).body);
    // Try again on Tasks: a new confirm page, and nothing runs until the yes
    const again = await post(app.port, `/tasks/retry/${id}`);
    assert.equal(again.status, 303);
    assert.match(again.headers.location, /^\/career\/confirm\//);
    assert.match((await get(app.port, again.headers.location)).body, /Install the browser program[\s\S]*playwright/);
    // the sign in page's Try again refuses it, and so does the plain run button
    assert.equal((await post(app.port, '/career/do/signin-retry', `runId=${id}`)).status, 409);
    for (const kind of ['setup-claude', 'setup-browser', 'setup-schedule', 'setup-schedule-remove']) {
      assert.equal((await post(app.port, '/career/do/run-start', `kind=${kind}`)).status, 400, kind);
    }
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(ran().length, 1);
    await post(app.port, again.headers.location);
    await wait(() => ran().length === 2);
  } finally { await app.close(); }
});
