// "Your rules" on Settings: the page, the action, the confirm page with added and removed lines, the allow list.
// Fake scripts only, made-up data in temp folders.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { runScript } from '../src/run/exec.mjs';
import { lineDiff } from '../src/data/line-diff.mjs';

const TOKEN = 'c'.repeat(64);
const HASH = 'ab'.repeat(32);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const TEXT = 'Rule one <b>bold</b> & "quoted"\nRule two\n';
const READ = { ok: true, exists: true, text: TEXT, hash: HASH, name: 'Example Person', roles: [], sections: [], facts: [], defaults: {}, overrides: {}, effective: {}, enabled: true };

async function setup(read = READ, file = TEXT) {
  const f = makeFakeRoot();
  made.push(f.root);
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify(read));
  writeFileSync(join(f.jobSearchDir, 'answer-doctor.mjs.json'), JSON.stringify({ onboardingNeeded: false, missing: [], unpersonalized: [], warnings: [] }));
  if (file !== null) { mkdirSync(join(f.dataDir, 'career', 'modes'), { recursive: true }); writeFileSync(join(f.dataDir, 'career', 'modes', '_custom.md'), file); }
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
  return (existsSync(base) ? readdirSync(base) : []).map((d) => join(base, d, file)).filter(existsSync).map((p) => readFileSync(p, 'utf8'));
};
const form = (text, hash = HASH) => `text=${encodeURIComponent(text)}&hash=${hash}&back=/career/settings`;
const writes = (t) => t.f.calls().filter((c) => c.script === 'ui-write.mjs');

test('the page shows the intro, the exact text escaped, the hash and a save form with csrf', async () => {
  const t = await setup();
  try {
    const r = await get(t.app.port, '/career/settings');
    assert.match(r.body, /<h2>Your rules<\/h2>/);
    assert.match(r.body, /Claude follows these every time it scores a job, writes a CV or cover letter, or answers a form\. Change them at any time\./);
    assert.match(r.body, /action="\/career\/do\/rules-set"/);
    assert.match(r.body, /name="hash" value="a{0}abab/);
    assert.match(r.body, /<textarea[^>]*name="text"[^>]*>\nRule one &lt;b&gt;bold&lt;\/b&gt; &amp; &quot;quoted&quot;\nRule two\n<\/textarea>/);
    assert.doesNotMatch(r.body, /<b>bold<\/b>/);
    assert.doesNotMatch(r.body, /There is no rules file yet/);
  } finally { await t.close(); }
});

test('mask mode: the whole text box sits inside the hidden block', async () => {
  const t = await setup();
  try {
    const r = await get(t.app.port, '/career/settings');
    assert.match(r.body, /<div class="sens sens-b"><div><label for="rules-text">[\s\S]*<textarea[\s\S]*<\/textarea><\/div><\/div>/);
  } finally { await t.close(); }
});

test('a new user sees an empty box, three example rules as hints, and a note', async () => {
  const t = await setup({ ...READ, exists: false, text: '' }, null);
  try {
    const r = await get(t.app.port, '/career/settings');
    assert.match(r.body, /There is no rules file yet/);
    assert.match(r.body, /placeholder="Examples \(not saved unless you type them\):/);
    assert.match(r.body, /<textarea[^>]*>\n<\/textarea>/);
    const d = await t.post('/career/do/rules-set', form('Always ask me before sending anything.\n'));
    assert.equal(d.status, 303, d.body);
  } finally { await t.close(); }
});

test('a rules file that cannot be read shows the reason and no form', async () => {
  const t = await setup({ ok: false, error: 'x' });
  try {
    t.f.setMode('fail');
    const r = await get(t.app.port, '/career/settings');
    assert.match(r.body, /Your rules is not available right now/);
    assert.doesNotMatch(r.body, /action="\/career\/do\/rules-set"/);
  } finally { await t.close(); }
});

test('save: the confirm page lists added and removed lines escaped, and confirming pipes text and hash to rules-set', async () => {
  const t = await setup();
  try {
    const d = await t.post('/career/do/rules-set', form('Rule one <b>bold</b> & "quoted"\nRule <i>three</i>\n'));
    assert.equal(d.status, 303, d.body);
    assert.deepEqual(staged(t.f.dataDir, 'rules-set.json').map((s) => JSON.parse(s)), [{ text: 'Rule one <b>bold</b> & "quoted"\nRule <i>three</i>\n', expectHash: HASH }]);
    const page = await get(t.app.port, d.headers.location);
    assert.match(page.body, /Removed: Rule two/);
    assert.match(page.body, /Added: Rule &lt;i&gt;three&lt;\/i&gt;/);
    assert.doesNotMatch(page.body, /Rule one/);
    assert.match(page.body, /class="sens"/);
    assert.deepEqual(writes(t).pop().argv, ['rules-set', '--dry-run', '--json']);
    const c = await t.post(d.headers.location, '');
    assert.equal(c.status, 303);
    assert.deepEqual(writes(t).pop().argv, ['rules-set', '--json']);
    assert.doesNotMatch(readFileSync(join(t.f.dataDir, 'ui-state', 'action-log.jsonl'), 'utf8'), /Rule/);
  } finally { await t.close(); }
});

test('save with the same text changes nothing and starts no script', async () => {
  const t = await setup();
  try {
    const d = await t.post('/career/do/rules-set', form(TEXT.replace(/\n/g, '\r\n')));
    assert.equal(d.status, 303, d.body);
    assert.deepEqual(writes(t), []);
  } finally { await t.close(); }
});

test('bad saves are refused before any script runs: no hash, a bad hash, too big', async () => {
  const t = await setup();
  try {
    assert.equal((await t.post('/career/do/rules-set', 'text=x')).status, 400);
    assert.equal((await t.post('/career/do/rules-set', form('x', 'nothex'))).status, 400);
    assert.equal((await t.post('/career/do/rules-set', form('a'.repeat(101 * 1024)))).status, 413); // the form cap (64 KB) comes first
    assert.deepEqual(writes(t), []);
  } finally { await t.close(); }
});

test('allow list: ui-read rules and ui-write rules-set are named, other words are not', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const base = { jobSearchDir: f.jobSearchDir, dataDir: f.dataDir };
  assert.equal((await runScript({ ...base, key: 'uiRead', args: ['rules', '--json'] })).ok, true);
  assert.equal((await runScript({ ...base, key: 'uiRead', args: ['rules-set', '--json'] })).ok, false);
});

test('line diff: added and removed lines in order, equal text gives nothing', () => {
  assert.deepEqual(lineDiff('a\nb\nc\n', 'a\nx\nc\n'), [{ type: 'removed', line: 'b' }, { type: 'added', line: 'x' }]);
  assert.deepEqual(lineDiff('', 'one\n'), [{ type: 'added', line: 'one' }, { type: 'added', line: '' }]);
  assert.deepEqual(lineDiff('a\r\nb', 'a\nb'), []);
  assert.deepEqual(lineDiff('a\nb', 'a\nb\nc'), [{ type: 'added', line: 'c' }]);
  const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
  assert.deepEqual(lineDiff(big, `${big}\nextra`), [{ type: 'added', line: 'extra' }]);
});
