// A ZIP copy shows "Turn on updates" on Settings (with its confirm page) and one line on Home, once. Made-up data only;
// the updater in the made-up copy is a stand in, so no git runs and nothing reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const TOKEN = 'a'.repeat(64);
function post(port, path) {
  return new Promise((ok, fail) => {
    const b = `csrf=${TOKEN}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      res.resume();
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', fail);
    req.end(b);
  });
}
const STAND_IN = `import { appendFileSync } from 'node:fs';
const cmd = process.argv[2];
appendFileSync('calls.txt', cmd + '\\n');
console.log(JSON.stringify({ ok: true, reason: 'Updates are on.' }));
`;

for (const jobHunt of [true, false]) {
  test(`Settings has the button, confirming runs connect, Home says it once (Job hunt ${jobHunt ? 'on' : 'off'})`, async () => {
    const t = makeTemp();
    writeFiles(t.rootDir, { 'scripts/update/zip-version.txt': `${'a'.repeat(40)}\n`, 'scripts/update/update.mjs': STAND_IN });
    const calls = () => { try { return readFileSync(join(t.rootDir, 'calls.txt'), 'utf8').trim().split('\n'); } catch { return []; } };
    const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, ...(jobHunt ? {} : { modules: { career: false, notes: true } }) });
    try {
      const settings = await get(app.port, '/settings');
      assert.match(settings.body, /action="\/career\/do\/update-connect"/);
      assert.match(settings.body, /Turn on updates/);
      assert.doesNotMatch(settings.body, /update-check|update-now/);
      // the launcher's own look at Home (?probe=1) does not use up the note
      for (let i = 0; i < 2; i++) assert.doesNotMatch((await get(app.port, '/?probe=1')).body, /cannot update itself yet/);
      assert.match((await get(app.port, '/')).body, /Ownbuddy cannot update itself yet/);
      assert.doesNotMatch((await get(app.port, '/')).body, /cannot update itself yet/);
      const asked = await post(app.port, '/career/do/update-connect');
      assert.equal(asked.status, 303);
      assert.deepEqual(calls(), [], 'nothing runs before the confirm');
      assert.match((await get(app.port, asked.headers.location)).body, /Turn on updates for this copy of Ownbuddy\./);
      const done = await post(app.port, asked.headers.location);
      assert.equal(done.headers.location, '/settings?result=1#updates');
      assert.deepEqual(calls(), ['connect', 'check']);
      assert.match((await get(app.port, '/settings?result=1')).body, /Updates are on\./);
    } finally { await app.close(); t.cleanup(); }
  });
}

// The one line stays under the page title and above the long Getting ready card, in both looks.
for (const look of ['classic', 'route']) {
  test(`${look}: with Getting ready unfinished, the note is under the title and above the card`, async () => {
    const t = makeTemp();
    writeFiles(t.rootDir, { 'scripts/update/zip-version.txt': `${'a'.repeat(40)}\n`, 'scripts/update/update.mjs': STAND_IN });
    const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, look });
    try {
      const { body } = await get(app.port, '/');
      const at = (re) => body.search(re);
      const title = at(/<h1[^>]*>Home<\/h1>/);
      const line = at(/cannot update itself yet/);
      const card = at(/<h2[^>]*>Getting ready/);
      assert.ok(title >= 0 && line >= 0 && card >= 0, `${title} ${line} ${card}`);
      assert.ok(title < line && line < card, `title ${title}, note ${line}, card ${card}`);
    } finally { await app.close(); t.cleanup(); }
  });
}

test('the confirmation of Turn on updates belongs to Settings, in both looks', async () => {
  const { render } = await import('../src/pages/confirm.mjs');
  const { layout } = await import('../src/shell.mjs');
  const { BACK } = await import('../src/actions/registry.mjs');
  assert.ok(BACK.test('/settings'), 'Cancel may lead back to Settings');
  const plan = { action: 'update-connect', args: {}, sentence: 'Turn on updates.', steps: [], rows: ['What'], back: '/settings', anyModule: true };
  for (const look of ['classic', 'route']) {
    const page = await render({ look, csrf: 'tok', params: { planId: 'x' }, plans: { peek: () => plan } });
    const out = layout({ ...page, path: '/career/confirm/x', look }).__html;
    assert.match(out, /Yes, do it/, look);
    assert.doesNotMatch(out, /class="sec"|<nav[^>]*aria-label="Pipeline|href="\/career\/applications" aria-current/, look);
    assert.match(out, /href="\/settings"[^>]*aria-current/, look);
  }
});
