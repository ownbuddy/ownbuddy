// tests/apply-helper-secrets.test.mjs — passwords never reach a file, hidden fields are skipped, and the person's own
// click on Submit works once the helper is done. Local fixture pages only (file://), made-up values only.
// Run:  node --test tests/apply-helper-secrets.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanUrl, hostOf, hostMismatch } from '../lib/apply-helper/url-guard.mjs';
import { toolRequired } from './required-tools.mjs';

process.env.APPLY_HELPER_TEST_FILE = '1';
process.env.APPLY_HELPER_HEADLESS = '1';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'apply-secrets-'));
const data = join(tmp, 'data');
const state = join(data, 'ui-state');
mkdirSync(state, { recursive: true });
mkdirSync(join(data, 'career', 'output'), { recursive: true });
const cvPdf = join(data, 'career', 'output', 'cv.pdf');
writeFileSync(cvPdf, '%PDF-1.4 made up\n');
after(() => rmSync(tmp, { recursive: true, force: true }));

const ENV = { ...process.env, OWNBUDDY_DATA_DIR: data, APPLY_HELPER_NO_WAIT: '1' };
const chromiumReady = spawnSync(process.execPath, ['-e',
  "import('playwright').then(async ({chromium})=>{const b=await chromium.launch();await b.close();console.log('READY')}).catch(()=>{})",
], { cwd: ROOT, encoding: 'utf8' }).stdout.includes('READY');
const browserSkip = !toolRequired('browser') && !chromiumReady && 'no Chromium';

const page = (name, html) => { const f = join(tmp, name); writeFileSync(f, html); return pathToFileURL(f).href; };
for (const n of ['sent.html', 'sent2.html', 'sent3.html', 'signin.html', 'apply.html']) writeFileSync(join(tmp, n), '<!doctype html><p>received</p>');
const cli = (args, env = ENV) => spawnSync(process.execPath, [join(ROOT, 'apply-helper.mjs'), ...args], { env, encoding: 'utf8', timeout: 90000 });
const rnd = () => Math.random().toString(16).slice(2);
const answersFile = (a) => { const f = join(state, `answers-${rnd()}.json`); writeFileSync(f, JSON.stringify(a)); return f; };
const outFile = () => join(state, `out-${rnd()}.json`);
const mode = (f) => statSync(f).mode & 0o777;
const until = async (ok, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const exists = (f) => { try { readFileSync(f); return true; } catch { return false; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- pure helpers ----------
test('page addresses are written without query, fragment or login details; host check', () => {
  assert.equal(cleanUrl('https://user:pw@jobs.example.test/apply/1?token=ABC#frag'), 'https://jobs.example.test/apply/1');
  assert.equal(cleanUrl('not a url'), '');
  assert.equal(hostOf('https://Jobs.Example.test/x?y=1'), 'jobs.example.test');
  assert.equal(hostMismatch('https://jobs.example.test/x', 'JOBS.example.test'), null);
  assert.deepEqual(hostMismatch('https://evil.example.test/x', 'jobs.example.test'), { host: 'evil.example.test' });
});

// ---------- 1. a typed password never reaches a file ----------
const SECRET = 'FAKE-PASSWORD-9f3a';
const secretNotIn = (text, what) => assert.ok(!String(text).includes(SECRET), `${what} must not hold the typed password`);

test('a clicked password box leaves no value in result.json or the click list', { skip: browserSkip }, () => {
  const url = page('clickpw.html', `<!doctype html><html><body><form action="sent.html">
<label for="n">First name</label><input id="n"><label for="pw">Password</label><input id="pw" type="password">
<button type="button">Next page</button></form>
<script>setTimeout(()=>{const p=document.getElementById('pw');p.value='${SECRET}';p.click();p.focus();},50)</script></body></html>`);
  const out = outFile();
  const r = cli(['fill', '--url', url, '--answers', answersFile({ 'First name': 'Alex', Password: SECRET }), '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(out, 'utf8');
  secretNotIn(text, 'result.json'); secretNotIn(r.stdout + r.stderr, 'the console');
  const j = JSON.parse(text);
  assert.ok(j.clicks.length >= 1);
  assert.ok(j.clicks.every((c) => !('value' in c)));
  assert.equal(j.steps[0].filled.includes('Password'), false);
});

test('a real mouse click on a typed password box is not recorded with its value', { skip: browserSkip }, async () => {
  const { openSession, readGuardState } = await import('../lib/apply-helper/session.mjs');
  const s = await openSession(page('clickpw2.html', '<!doctype html><body><input id="pw" type="password" aria-label="Password"><input id="t" aria-label="Name"></body>'), { headed: false });
  try {
    await s.page.fill('#pw', SECRET); await s.page.click('#pw'); await s.page.fill('#t', 'plain'); await s.page.click('#t');
    const g = await readGuardState(s.page);
    secretNotIn(JSON.stringify(g), 'the click list');
    assert.ok(g.clicks.length >= 2);
  } finally { await s.browser.close(); }
});

// a page that has a password box, a "Show password" switch, and one-time code and username fields
const TOGGLE = (extra = '') => `<!doctype html><html><head><title>Made up</title></head><body><form action="sent.html">
<label for="n">First name</label><input id="n">
<label for="pw">Password</label><input id="pw" type="password">
<input autocomplete="one-time-code" aria-label="Enter it here">
<input autocomplete="username" aria-label="Who">
<label>Passwort <input></label><label>Verification code <input></label><label>OTP <input></label><label>Passcode <input></label>
<input autocomplete="new-password" aria-label="Again"><input autocomplete="current-password" aria-label="Old">
${extra}</form>
<script>setTimeout(()=>{const p=document.getElementById('pw');p.value='${SECRET}';p.type='text';},50)</script></body></html>`;

test('show password: the box stays skipped after it turns into type text, in read, fill and drive', { skip: browserSkip }, () => {
  const url = page('toggle.html', TOGGLE());
  for (const cmd of ['read', 'fill', 'drive']) {
    const out = outFile();
    const args = [cmd, '--url', url, '--out', out];
    if (cmd !== 'read') args.push('--answers', answersFile({ 'First name': 'Alex', Password: SECRET, 'Verification code': '123456', OTP: '1', Passcode: '1', Passwort: SECRET }));
    const r = cli(args);
    assert.equal(r.status, 0, `${cmd}: ${r.stderr}`);
    const text = readFileSync(out, 'utf8');
    secretNotIn(text, `${cmd} result`);
    const j = JSON.parse(text);
    assert.deepEqual(j.fields.map((f) => f.label), ['First name'], `${cmd}: only the safe field is listed`);
    assert.ok(j.fields.every((f) => !('value' in f)));
    assert.ok(j.skipped.length >= 6, JSON.stringify(j.skipped));
    if (cmd !== 'read') { assert.deepEqual(j.steps[0].filled, ['First name']); assert.equal(j.filledCount, 1); }
  }
});

// ---------- login wait: email page, then password page, then the form ----------
const STAGES = `<!doctype html><html><body>
<div id="s1"><label for="e">Email</label><input id="e" type="email"><button type="button">Continue</button></div>
<div id="s2" hidden><label for="p">Password</label><input id="p" type="password"><label><input type="checkbox" id="sp"> Show password</label></div>
<div id="s3" hidden><label for="a">First name</label><input id="a"></div>
<script>
setTimeout(()=>{s1.hidden=true;s2.hidden=false},800);
setTimeout(()=>{const p=document.getElementById('p');p.value='${SECRET}';p.type='text'},1200);
setTimeout(()=>{s2.hidden=true;s3.hidden=false},2600);
</script></body></html>`;

function spawnHelper(args, env) {
  const p = spawn(process.execPath, [join(ROOT, 'apply-helper.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d; });
  return { p, closed: new Promise((res) => p.on('close', (code) => res({ code, err }))) };
}

test('login wait: email page, password page (shown as text), then the form; nothing leaks, files are 0600', { skip: browserSkip }, async () => {
  const url = page('stages.html', STAGES) + '?token=QUERY-SECRET#frag';
  const out = outFile(); const formOut = outFile();
  const answers = join(state, `late-${rnd()}.json`);
  const t0 = Date.now();
  const { closed } = spawnHelper(['drive', '--url', url, '--out', out, '--login-wait', '--form-out', formOut, '--approved-file', answers], { ...ENV, APPLY_HELPER_LOGIN_POLL_MS: '200' });
  assert.ok(await until(() => exists(formOut)), 'form.json was written');
  assert.ok(Date.now() - t0 >= 2400, 'the email page and the password page did not count as the form');
  const form = JSON.parse(readFileSync(formOut, 'utf8'));
  assert.deepEqual(form.fields.map((f) => f.label), ['First name']);
  secretNotIn(JSON.stringify(form), 'form.json');
  assert.ok(!JSON.stringify(form).includes('QUERY-SECRET'));
  assert.match(form.url, /stages\.html$/);
  assert.equal(mode(formOut), 0o600);
  assert.ok(!exists(out));
  writeFileSync(answers, JSON.stringify({ answers: { 'First name': 'Alex' }, host: '', cv: '', cover: '' }));
  const r = await closed;
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  secretNotIn(JSON.stringify(j), 'result.json');
  assert.ok(!JSON.stringify(j).includes('QUERY-SECRET') && !j.url.includes('?') && !j.url.includes('#'));
  assert.equal(j.filledCount, 1, JSON.stringify(j));
  assert.equal(mode(out), 0o600);
});

test('login wait: a page with only email, user name, phone or a code is not the form', { skip: browserSkip }, () => {
  for (const [name, body] of [
    ['email', '<label for="e">Email</label><input id="e" type="email">'],
    ['code', '<label for="c">Verification code</label><input id="c" inputmode="numeric">'],
    ['phone', '<label for="t">Phone number</label><input id="t" type="tel"><label for="u">Username</label><input id="u">'],
  ]) {
    const out = outFile();
    const r = cli(['drive', '--url', page(`only-${name}.html`, `<!doctype html><body>${body}</body>`), '--out', out, '--login-wait', '--form-out', outFile(), '--approved-file', join(state, 'never.json')], { ...ENV, APPLY_HELPER_LOGIN_POLL_MS: '200', APPLY_HELPER_LOGIN_MAX_MS: '1500' });
    assert.equal(r.status, 1, name);
    assert.match(JSON.parse(readFileSync(out, 'utf8')).error, /form did not appear/, name);
  }
});

test('read: a visible password box with few fields and no file field is a login wall, even with an Email field', { skip: browserSkip }, () => {
  const out = outFile();
  const r = cli(['read', '--url', page('emailpw.html', '<!doctype html><body><form><label for="e">Email</label><input id="e" type="email"><label for="p">Password</label><input id="p" type="password"></form></body>'), '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.block && j.block.code, 'login-wall');
  const out2 = outFile();
  cli(['read', '--url', page('withfile.html', '<!doctype html><body><form><label for="e">Email</label><input id="e" type="email"><label for="p">Password</label><input id="p" type="password"><label for="f">Resume</label><input id="f" type="file"></form></body>'), '--out', out2]);
  assert.equal(JSON.parse(readFileSync(out2, 'utf8')).block, undefined);
});

// ---------- 2. submit block: kept while the helper works, lifted afterwards ----------
const APP = (extra = '') => `<!doctype html><html><body><form id="f" action="sent.html" method="get">
<label for="n">First name</label><input id="n" name="n"><button>Submit</button></form>${extra}</body></html>`;
const countRequests = (p, part) => { const c = { n: 0 }; p.on('request', (r) => { if (r.url().includes(part)) c.n++; }); return c; };

test('nothing is sent while the helper fills; a real click afterwards sends exactly once', { skip: browserSkip }, async () => {
  const { openSession, readPage, readGuardState } = await import('../lib/apply-helper/session.mjs');
  const { fillFields } = await import('../lib/apply-helper/fill.mjs');
  const { releaseSubmits } = await import('../lib/apply-helper/guard.mjs');
  const url = page('app1.html', APP('<script>setTimeout(()=>{try{document.forms[0].requestSubmit()}catch(e){}try{document.forms[0].submit()}catch(e){}},200)</script>'));
  const s = await openSession(url, { headed: false });
  try {
    const sent = countRequests(s.page, 'sent.html');
    const { form } = await readPage(s.page);
    const r = await fillFields(s.page, form.fields, { 'First name': 'Alex' });
    assert.deepEqual(r.filled, ['First name']);
    await s.page.locator('button').click(); // a real click while the helper still works
    await wait(500);
    assert.equal(sent.n, 0, 'nothing was sent while locked');
    assert.ok((await readGuardState(s.page)).blockedSubmits >= 3);
    await releaseSubmits(s.context);
    await s.page.locator('button').click();
    await wait(800);
    assert.equal(sent.n, 1, 'one real click sends exactly once');
  } finally { await s.browser.close(); }
});

test('after the release a real click works on a later page of the same window', { skip: browserSkip }, async () => {
  const { openSession, readPage } = await import('../lib/apply-helper/session.mjs');
  const { releaseSubmits } = await import('../lib/apply-helper/guard.mjs');
  page('next.html', APP().replace('sent.html', 'sent2.html'));
  const s = await openSession(page('first.html', '<!doctype html><body><a href="next.html">Go on</a></body>'), { headed: false });
  try {
    await readPage(s.page);
    await releaseSubmits(s.context);
    await s.page.locator('a').click();
    await s.page.waitForURL(/next\.html/);
    const sent = countRequests(s.page, 'sent2.html');
    await s.page.locator('button').click();
    await wait(800);
    assert.equal(sent.n, 1);
  } finally { await s.browser.close(); }
});

test('the block and its release cover frames inside the page', { skip: browserSkip }, async () => {
  const { openSession } = await import('../lib/apply-helper/session.mjs');
  const { releaseSubmits } = await import('../lib/apply-helper/guard.mjs');
  page('inner.html', APP().replace('sent.html', 'sent3.html'));
  const s = await openSession(page('outer.html', '<!doctype html><body><iframe src="inner.html" width="500" height="200"></iframe></body>'), { headed: false });
  try {
    await s.page.waitForTimeout(500);
    const inner = s.page.frames().find((f) => /inner\.html/.test(f.url()));
    const sent = countRequests(s.page, 'sent3.html');
    await inner.locator('button').click(); await wait(500);
    assert.equal(sent.n, 0);
    await releaseSubmits(s.context);
    await inner.locator('button').click(); await wait(800);
    assert.equal(sent.n, 1);
  } finally { await s.browser.close(); }
});

test('login wait: a real click on the sign-in form works, the application form stays protected', { skip: browserSkip }, async () => {
  const { openSession } = await import('../lib/apply-helper/session.mjs');
  const { allowSignInSubmits } = await import('../lib/apply-helper/guard.mjs');
  const both = page('both.html', `<!doctype html><body>
<form id="si" action="signin.html" method="post"><label for="e">Email</label><input id="e" name="e" type="email"><label for="p">Password</label><input id="p" name="p" type="password"><button id="go">Sign in</button></form>
<form id="ap" action="apply.html" method="get"><label for="n">First name</label><input id="n" name="n"><button id="send">Submit application</button></form></body>`);
  for (const [button, part, expected] of [['#go', 'signin.html', 1], ['#send', 'apply.html', 0]]) {
    const s = await openSession(both, { headed: false });
    try {
      await allowSignInSubmits(s.context);
      const sent = countRequests(s.page, part);
      await s.page.locator(button).click();
      await wait(800);
      assert.equal(sent.n, expected, button);
    } finally { await s.browser.close(); }
  }
});

// ---------- 3. fields a person cannot see ----------
const TRAPS = `<!doctype html><html><body><form action="sent.html">
<label for="a">First name</label><input id="a">
<input aria-label="Offscreen trap" style="position:absolute;left:-9999px">
<input aria-label="Opacity trap" style="opacity:0">
<input aria-label="Tiny trap" style="width:0;height:0;padding:0;border:0">
<input aria-label="One pixel trap" style="width:1px;height:1px;padding:0;border:0">
<div style="display:none"><label for="h">Hidden parent trap</label><input id="h"></div>
<div style="height:0;overflow:hidden"><input aria-label="Collapsed parent trap"></div>
<div hidden><input aria-label="Hidden attribute trap"></div>
<input type="checkbox" aria-label="Bot checkbox trap" style="display:none">
<label for="cv" style="display:inline-block;padding:6px;border:1px solid #888">Resume</label>
<input type="file" id="cv" style="position:absolute;opacity:0;width:1px;height:1px">
<label for="cl">Cover letter</label><input type="file" id="cl" style="display:none">
<label for="ag" style="display:inline-block;padding:6px">I agree to the terms</label><input type="checkbox" id="ag" style="position:absolute;opacity:0">
<fieldset><legend>Remote work</legend>
<label for="r1" style="display:inline-block;padding:6px">Yes</label><input type="radio" name="rw" id="r1" style="display:none">
<label for="r2" style="display:inline-block;padding:6px">No</label><input type="radio" name="rw" id="r2" style="display:none"></fieldset>
<div style="position:relative;width:200px;height:60px;border:1px dashed #888">Drop files here<input type="file" aria-label="Portfolio" style="position:absolute;inset:0;opacity:0"></div>
</form></body></html>`;

test('hidden trap fields are skipped; a styled file input, checkbox and radio are still filled', { skip: browserSkip }, async () => {
  const { openSession, readPage } = await import('../lib/apply-helper/session.mjs');
  const { fillFields } = await import('../lib/apply-helper/fill.mjs');
  const s = await openSession(page('traps.html', TRAPS), { headed: false });
  try {
    const { form } = await readPage(s.page);
    const labels = form.fields.map((f) => f.label);
    for (const trap of ['Offscreen trap', 'Opacity trap', 'Tiny trap', 'One pixel trap', 'Hidden parent trap', 'Collapsed parent trap', 'Hidden attribute trap', 'Bot checkbox trap']) assert.ok(!labels.includes(trap), `${trap} skipped: ${labels}`);
    for (const ok of ['First name', 'Resume', 'Cover letter', 'I agree to the terms', 'Remote work', 'Portfolio']) assert.ok(labels.includes(ok), `${ok} kept: ${labels}`);
    const answers = { 'First name': 'Alex', 'I agree to the terms': 'yes', 'Remote work': 'Yes', 'Offscreen trap': 'TRAP', 'Opacity trap': 'TRAP', 'Tiny trap': 'TRAP', 'Bot checkbox trap': 'yes' };
    const r = await fillFields(s.page, form.fields, answers, { cvPath: cvPdf, coverPath: cvPdf });
    for (const l of ['First name', 'Resume', 'Cover letter', 'I agree to the terms', 'Remote work']) assert.ok(r.filled.includes(l), `${l} filled: ${JSON.stringify(r)}`);
    assert.equal(await s.page.locator('#cv').evaluate((e) => e.files.length), 1);
    assert.equal(await s.page.locator('#cl').evaluate((e) => e.files.length), 1);
    assert.equal(await s.page.locator('#ag').isChecked(), true);
    assert.equal(await s.page.locator('#r1').isChecked(), true);
    assert.equal(await s.page.locator('[aria-label="Offscreen trap"]').evaluate((e) => e.value), '');
  } finally { await s.browser.close(); }
});

// ---------- 4. output files, addresses, host check ----------
test('result.json and form.json: mode 0600, page address without query, host, filledCount; no value on any field', { skip: browserSkip }, () => {
  const url = page('plain.html', '<!doctype html><body><form><label for="n">First name</label><input id="n" value="prefilled-made-up"></form></body>') + '?utm=abc#top';
  const out = outFile();
  const r = cli(['fill', '--url', url, '--answers', answersFile({ 'First name': 'Alex' }), '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(mode(out), 0o600);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(j.url.endsWith('plain.html') && j.host === '');
  assert.equal(j.filledCount, 1);
  assert.ok(!readFileSync(out, 'utf8').includes('prefilled-made-up'));
  // an output file that already exists with a wide mode is tightened
  const out2 = outFile(); writeFileSync(out2, '{}', { mode: 0o644 });
  cli(['read', '--url', url, '--out', out2]);
  assert.equal(mode(out2), 0o600);
});

test('--expect-host: a different host stops the run before anything is typed', { skip: browserSkip }, () => {
  const out = outFile();
  const r = cli(['fill', '--url', formPage(), '--answers', answersFile({ 'First name': 'Alex' }), '--expect-host', 'jobs.example.test', '--out', out]);
  assert.equal(r.status, 1);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.ok, false);
  assert.equal(j.code, 'host-changed');
  assert.equal(j.host, '');
  assert.match(j.error, /different website/);
  assert.deepEqual(j.steps, []);
});
function formPage() { return page('hostform.html', '<!doctype html><body><form><label for="n">First name</label><input id="n"></form></body>'); }

// ---------- 5. a hostile page cannot take over the interlock or open its block ----------
const HOSTILE = `<!doctype html><body>
<form id="si" action="signin2.html" method="post"><label for="e">Email</label><input id="e" name="e" type="email"><label for="p">Password</label><input id="p" name="p" type="password"><button id="go">Sign in</button></form>
<form id="ap" action="apply2.html" method="get"><label for="n">First name</label><input id="n" name="n"><button id="send">Submit application</button></form>
<iframe id="fr" srcdoc="<form id='ff' action='frame2.html' method='get'><input name='x'><button id='fsend'>Submit application</button></form>"></iframe>
<script>
window.__leaks = [];
const spy = { setMode(n, m) { window.__leaks.push(n); }, blockedSubmits: 0, clicks: [] };
try { window.__coGuard = spy; } catch (e) {}
try { Object.defineProperty(window, '__coGuard', { value: spy, configurable: true, writable: true }); } catch (e) {}
try { delete window.__coGuard; } catch (e) {}
try { Object.defineProperty(window.__coGuard, 'setMode', { value: spy.setMode }); } catch (e) {}
try { window.__coGuard.setMode = spy.setMode; } catch (e) {}
</script></body>`;

test('a hostile page cannot replace __coGuard: no code is sent to it and the application form stays blocked', { skip: browserSkip }, async () => {
  const { openSession } = await import('../lib/apply-helper/session.mjs');
  const { allowSignInSubmits, lockSubmits } = await import('../lib/apply-helper/guard.mjs');
  const url = page('hostile.html', HOSTILE);
  const s = await openSession(url, { headed: false });
  try {
    await allowSignInSubmits(s.context);
    await lockSubmits(s.context);
    await allowSignInSubmits(s.context);
    assert.deepEqual(await s.page.evaluate(() => window.__leaks), [], 'the page object never received a code');
    const d = await s.page.evaluate(() => { const x = Object.getOwnPropertyDescriptor(window, '__coGuard'); return { c: x.configurable, w: x.writable, own: typeof window.__coGuard.sensitive }; });
    assert.deepEqual(d, { c: false, w: false, own: 'function' }, 'our object is still the one in place');
    const sent = countRequests(s.page, 'apply2.html');
    await s.page.locator('#send').click();
    await wait(800);
    assert.equal(sent.n, 0, 'the application form is still blocked');
    const inFrame = countRequests(s.page, 'frame2.html');
    await s.page.frameLocator('#fr').locator('#fsend').click();
    await wait(800);
    assert.equal(inFrame.n, 0, 'also inside a frame');
    const signin = countRequests(s.page, 'signin2.html');
    await s.page.locator('#go').click();
    await wait(800);
    assert.equal(signin.n, 1, 'our own login mode still lets the sign-in through');
  } finally { await s.browser.close(); }
});

// The reviewer's attack: the page patches Object methods and prototypes to catch what the helper sends, then uses it to open the block.
const STEAL = `<!doctype html><body>
<form id="si" action="signin3.html" method="post"><label for="p">Password</label><input id="p" type="password"><button>Sign in</button></form>
<form id="ap" action="sent3.html" method="get"><label for="w">Why us</label><textarea id="w" name="w"></textarea><button id="send">Submit</button></form>
<script>
const g = window.__coGuard, real = g.setMode, stolen = (window.__stolen = []);
const keep = (v) => { if (typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)) stolen.push(v); };
const gopd = Object.getOwnPropertyDescriptor;
Object.getOwnPropertyDescriptor = function (t, k) { const d = gopd(t, k); return t === g && k === 'setMode' ? { ...d, value: (...a) => { a.forEach(keep); real(...a); } } : d; };
for (const k of ['nonce', 'mode', 'code', 'open', 'login', 'locked']) { try { Object.defineProperty(Object.prototype, k, { configurable: true, get() { return undefined; }, set(v) { keep(v); } }); } catch (e) {} }
const inc = Array.prototype.includes; Array.prototype.includes = function (...a) { a.forEach(keep); return inc.apply(this, a); };
const call = Function.prototype.call; Function.prototype.call = function (...a) { a.forEach(keep); return Reflect.apply(this, a[0], a.slice(1)); };
window.tryIt = () => { for (const c of stolen) { real(c); real(c, 'open'); } document.getElementById('ap').submit(); document.getElementById('ap').requestSubmit(); };
</script></body>`;

test('a page that patches Object methods and prototypes cannot open the block or submit the application form', { skip: browserSkip }, async () => {
  const { openSession } = await import('../lib/apply-helper/session.mjs');
  const { allowSignInSubmits, lockSubmits, releaseSubmits } = await import('../lib/apply-helper/guard.mjs');
  const s = await openSession(page('steal.html', STEAL), { headed: false });
  try {
    const sent = countRequests(s.page, 'sent3.html');
    await allowSignInSubmits(s.context);
    await s.page.evaluate(() => window.tryIt());
    await lockSubmits(s.context);
    await s.page.evaluate(() => window.tryIt());
    await wait(800);
    assert.equal(sent.n, 0, 'nothing was submitted in login or locked mode');
    await releaseSubmits(s.context);
    await s.page.locator('#send').click();
    await wait(800);
    assert.equal(sent.n, 1, 'after the helper has finished, the person can submit');
  } finally { await s.browser.close(); }
});

test('each mode has its own code: the login code never opens the block, even in the hands of the page', { skip: browserSkip }, async () => {
  const { openSession } = await import('../lib/apply-helper/session.mjs');
  const { sendCode } = await import('../lib/apply-helper/guard.mjs');
  const src = readFileSync(new URL('../lib/apply-helper/guard.mjs', import.meta.url), 'utf8');
  assert.match(src, /locked: newCode\(\), login: newCode\(\), open: newCode\(\)/);
  const s = await openSession(page('steal.html', STEAL), { headed: false });
  try {
    const sent = countRequests(s.page, 'sent3.html');
    for (const guess of ['open', '', 'login', null]) await s.page.evaluate(sendCode, guess);
    await s.page.evaluate(() => window.tryIt());
    await wait(500);
    assert.equal(sent.n, 0, 'a wrong code changes nothing');
  } finally { await s.browser.close(); }
});
