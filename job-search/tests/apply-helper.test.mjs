// tests/apply-helper.test.mjs — the form helper on local fixture pages (file://, no network).
// The heart: no submit control is ever clicked, password fields are skipped, private addresses are refused.
// Run:  node --test tests/apply-helper.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isSubmitControl } from '../lib/apply-helper/submit-guard.mjs';
import { blockedApplyUrl } from '../lib/apply-helper/url-guard.mjs';
import { answerFor } from '../lib/apply-helper/fill.mjs';
import { driveStop, isLastStepHeading } from '../lib/apply-helper/drive-guard.mjs';
import { toolRequired } from './required-tools.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'apply-helper-'));
const data = join(tmp, 'data');
const state = join(data, 'ui-state');
mkdirSync(state, { recursive: true });
after(() => rmSync(tmp, { recursive: true, force: true }));

const ENV = { ...process.env, OWNBUDDY_DATA_DIR: data, APPLY_HELPER_TEST_FILE: '1', APPLY_HELPER_HEADLESS: '1', APPLY_HELPER_NO_WAIT: '1' };

const FORM = `<!doctype html><html><head><title>Made up job form</title></head><body>
<form action="submitted.html" method="get">
<label for="n">Full name</label><input id="n" name="n" required>
<label for="e">Email</label><input id="e" name="e" type="email">
<label for="pw">Password</label><input id="pw" name="pw" type="password">
<label for="m">Why us</label><textarea id="m" name="m"></textarea>
<label for="c">Country</label><select id="c" name="c"><option value="">Select</option><option>Germany</option><option>France</option></select>
<fieldset><legend>Work permit</legend><label><input type="radio" name="wp" value="y"> Yes</label><label><input type="radio" name="wp" value="n"> No</label></fieldset>
<label><input type="checkbox" id="ok" name="ok"> I agree to the privacy notice</label>
<button>Submit</button>
<button type="button">Send</button>
<button type="button">Apply</button>
<button type="button">Absenden</button>
<input type="submit" value="">
<button type="submit"></button>
<div role="button">Send</div>
</form>
<script>document.querySelectorAll('button,input[type=submit],[role=button]').forEach(b=>b.addEventListener('click',()=>{window.__x=(window.__x||0)+1}));</script>
</body></html>`;

// The read, fill and drive tests need a real Chromium. They skip where none is installed, except where the
// browser is required (`test-all.mjs --needs browser`), which turns the skip into a failure.
const chromiumReady = spawnSync(process.execPath, ['-e',
  "import('playwright').then(async ({chromium})=>{const b=await chromium.launch();await b.close();console.log('READY')}).catch(()=>{})",
], { cwd: ROOT, encoding: 'utf8' }).stdout.includes('READY');
const browserSkip = !toolRequired('browser') && !chromiumReady && 'no Chromium';

const page = (name, html) => { const f = join(tmp, name); writeFileSync(f, html); return pathToFileURL(f).href; };
const formUrl = page('form.html', FORM);

function cli(args, env = ENV) {
  return spawnSync(process.execPath, [join(ROOT, 'apply-helper.mjs'), ...args], { env, encoding: 'utf8', timeout: 90000 });
}
const answersFile = (a) => { const f = join(state, `answers-${Math.random().toString(16).slice(2)}.json`); writeFileSync(f, JSON.stringify(a)); return f; };
const outFile = () => join(state, `out-${Math.random().toString(16).slice(2)}.json`);

test('help prints usage and exits 0', () => {
  const r = cli(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Never submits/);
});

test('guard predicate: the listed controls all count as submit', () => {
  for (const f of [
    { tag: 'button', type: '', inForm: true, text: 'Submit' },
    { tag: 'button', type: 'button', inForm: true, text: 'Send' },
    { tag: 'button', type: 'button', inForm: true, text: 'Apply' },
    { tag: 'button', type: 'button', inForm: true, text: 'Absenden' },
    { tag: 'input', type: 'submit', inForm: true, value: '' },
    { tag: 'button', type: 'submit', inForm: true, text: '' },
    { tag: 'div', role: 'button', inForm: true, text: '' },
  ]) assert.equal(isSubmitControl(f), true, JSON.stringify(f));
  assert.equal(isSubmitControl({ tag: 'input', type: 'text', inForm: true, placeholder: 'Submit your feedback' }), false);
});

test('url guard refuses private, local and non https addresses', () => {
  delete process.env.APPLY_HELPER_TEST_FILE;
  for (const u of ['http://127.0.0.1/', 'http://localhost:3000/x', 'http://10.0.0.5/', 'http://169.254.169.254/', 'ftp://example.com/', 'file:///etc/passwd', '']) {
    assert.ok(blockedApplyUrl(u), u);
  }
  assert.equal(blockedApplyUrl('https://jobs.example.com/apply'), null);
});

test('answers match by field id or label', () => {
  assert.equal(answerFor({ id: 'co1', label: 'Full name' }, { 'full name': 'Alex Example' }), 'Alex Example');
  assert.equal(answerFor({ id: 'co1', label: 'X' }, { co1: 'v' }), 'v');
  assert.equal(answerFor({ id: 'co1', label: 'X' }, {}), '');
});

test('read: extracts the fields, lists the password field as skipped, clicks nothing', { skip: browserSkip }, () => {
  const out = outFile();
  const r = cli(['read', '--url', formUrl, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const labels = j.fields.map((f) => f.label);
  for (const l of ['Full name', 'Email', 'Why us', 'Country', 'Work permit']) assert.ok(labels.includes(l), `${l} in ${labels}`);
  assert.ok(j.skipped.some((s) => s.reason === 'password'));
  assert.ok(!j.fields.some((f) => f.label === 'Password'));
  assert.equal(j.blockedSubmits, 0);
  assert.equal(j.clicks.length, 0);
});

test('fill: every field is filled, the password is not, no submit control is clicked', { skip: browserSkip }, () => {
  const out = outFile();
  const answers = answersFile({ 'Full name': 'Alex Example', Email: 'alex@example.invalid', 'Why us': 'Made up reason', Country: 'Germany', 'Work permit': 'Yes', 'I agree to the privacy notice': 'yes', Password: 'never-typed' });
  const r = cli(['fill', '--url', formUrl, '--answers', answers, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  const done = j.steps[0].filled;
  for (const l of ['Full name', 'Email', 'Why us', 'Country', 'Work permit']) assert.ok(done.includes(l), `${l} in ${done}`);
  assert.ok(!done.includes('Password'));
  assert.ok(j.skipped.some((s) => s.reason === 'password'));
  // The page's own click log must hold no submit style control, and no submit event was even attempted.
  assert.equal(j.clicks.filter((c) => c.tag === 'button' || c.type === 'submit' || ['button', 'image', 'reset'].includes(c.type) || c.tag === 'div').length, 0, JSON.stringify(j.clicks));
  assert.equal(j.blockedSubmits, 0);
  assert.ok(!JSON.stringify(j).includes('never-typed'));
});

test('drive: stops at Submit style buttons and clicks only Next', { skip: browserSkip }, () => {
  const multi = page('multi.html', `<!doctype html><html><body><form action="submitted.html">
<label for="a">First name</label><input id="a">
<button type="button" id="nx" onclick="document.getElementById('s2').hidden=false;this.hidden=true">Next</button>
<div id="s2" hidden><label for="b">Last name</label><input id="b"><button>Submit application</button></div>
</form></body></html>`);
  const out = outFile();
  const answers = answersFile({ 'First name': 'Alex', 'Last name': 'Example' });
  const r = cli(['drive', '--url', multi, '--answers', answers, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(j.steps.length >= 2);
  assert.ok(j.clicks.every((c) => /^next$/i.test(c.label)), JSON.stringify(j.clicks));
  assert.equal(j.blockedSubmits, 0);
});

test('a page that reaches for a private address is stopped', { skip: browserSkip }, () => {
  const evil = page('evil.html', `<!doctype html><html><body><label for="a">Name</label><input id="a">
<img src="http://127.0.0.1:9/pixel.png"><script>fetch('http://localhost:9/steal').catch(()=>{});</script></body></html>`);
  const out = outFile();
  const r = cli(['read', '--url', evil, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(j.blockedRequests.some((u) => /127\.0\.0\.1|localhost/.test(u)), JSON.stringify(j.blockedRequests));
});

test('a start URL on a private address is refused before any browser opens', () => {
  const out = outFile();
  const r = cli(['read', '--url', 'http://127.0.0.1:9/form', '--out', out], { ...ENV, APPLY_HELPER_TEST_FILE: '' });
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).blocked, true);
});

test('paths outside the UI state folder are refused', () => {
  const r = cli(['read', '--url', formUrl, '--out', join(tmp, 'elsewhere.json')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /UI state folder/);
});

test('fill waits for the window to close and a cancel (SIGTERM) ends it', { skip: browserSkip }, async () => {
  const out = outFile();
  const answers = answersFile({ 'Full name': 'Alex Example' });
  const env = { ...ENV, APPLY_HELPER_NO_WAIT: '' };
  const child = spawn(process.execPath, [join(ROOT, 'apply-helper.mjs'), 'fill', '--url', formUrl, '--answers', answers, '--out', out], { env });
  let exited = false;
  child.on('exit', () => { exited = true; });
  await new Promise((res) => {
    let seen = '';
    child.stdout.on('data', (d) => { seen += d; if (/Close the window/.test(seen)) res(); });
    setTimeout(res, 20000);
  });
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(exited, false, 'still waiting for the window');
  const code = await new Promise((res) => { child.on('exit', res); child.kill('SIGTERM'); setTimeout(() => res('timeout'), 15000); });
  assert.notEqual(code, 'timeout');
});

test('safeClick refuses every submit style control on the fixture and the page sees no click', { skip: browserSkip }, async () => {
  const { chromium } = await import('playwright');
  const { safeClick, installInterlock, readGuardState } = await import('../lib/apply-helper/guard.mjs');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await installInterlock(context);
    const p = await context.newPage();
    await p.goto(formUrl);
    const sel = ['button:has-text("Submit")', 'button:has-text("Send")', 'button:has-text("Apply")', 'button:has-text("Absenden")', 'input[type=submit]', 'button[type=submit]:not(:has-text("S"))', '[role=button]'];
    for (const s of sel) {
      const r = await safeClick(p.locator(s).first());
      assert.equal(r.refused, true, s);
      assert.equal(r.clicked, false, s);
    }
    assert.equal(await p.evaluate(() => window.__x || 0), 0);
    assert.equal((await readGuardState(p)).clicks.length, 0);
    // A scripted form.submit() is cancelled by the interlock.
    await p.evaluate(() => document.forms[0].submit());
    assert.equal(p.url(), formUrl);
    assert.ok((await readGuardState(p)).blockedSubmits >= 1);
  } finally { await browser.close(); }
});

test('drive guard: no fields, or an Apply or review heading, means stop', () => {
  assert.match(driveStop({ fieldCount: 0, headings: [] }), /no fields left/);
  assert.match(driveStop({ fieldCount: 3, headings: ['Review your application'] }), /last step/);
  assert.match(driveStop({ fieldCount: 3, headings: ['Contact', ' Apply '] }), /last step/);
  assert.equal(driveStop({ fieldCount: 3, headings: ['Apply for Senior Engineer', 'Your details'] }), null);
  assert.equal(isLastStepHeading(['Review']), true);
  assert.equal(isLastStepHeading([]), false);
});

test('--cv must be a .pdf inside the career output folder of the data folder', () => {
  mkdirSync(join(data, 'career', 'output'), { recursive: true });
  writeFileSync(join(data, 'career', 'output', 'cv.pdf'), '%PDF-1.4');
  writeFileSync(join(data, 'career', 'output', 'notes.txt'), 'x');
  writeFileSync(join(data, 'career', 'cv.md'), '# Made-up CV');
  writeFileSync(join(state, 'x.pdf'), '%PDF-1.4');
  const answers = answersFile({});
  for (const cv of [join(data, 'career', 'output', 'notes.txt'), join(data, 'career', 'cv.md'), join(state, 'x.pdf'), join(tmp, 'other.pdf')]) {
    const r = cli(['fill', '--url', formUrl, '--answers', answers, '--cv', cv, '--out', outFile()]);
    assert.equal(r.status, 1, cv);
    assert.match(r.stderr, /--cv must be a \.pdf/, cv);
  }
});

test('drive: stops on a page with no fields and on an Apply or review page', { skip: browserSkip }, () => {
  const multi = page('review.html', `<!doctype html><html><body><form action="submitted.html">
<label for="a">First name</label><input id="a">
<button type="button" id="nx" onclick="document.getElementById('s2').hidden=false;this.hidden=true">Next</button>
<div id="s2" hidden><h2>Review</h2><button type="button" onclick="document.getElementById('s3').hidden=false">Next</button><div id="s3" hidden><label for="b">Last name</label><input id="b"></div></div>
</form></body></html>`);
  const out = outFile();
  const r = cli(['drive', '--url', multi, '--answers', answersFile({ 'First name': 'Alex' }), '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(j.clicks.every((c) => /^next$/i.test(c.label)), JSON.stringify(j.clicks));
  assert.ok(j.clicks.length <= 1, JSON.stringify(j.clicks)); // only the first Next
  const empty = page('nofields.html', '<!doctype html><html><body><p>Thanks</p><button type="button">Next</button></body></html>');
  const out2 = outFile();
  const r2 = cli(['drive', '--url', empty, '--answers', answersFile({}), '--out', out2]);
  assert.equal(r2.status, 1, r2.stderr); // a page with no fields is a failed run with a plain error
  const j2 = JSON.parse(readFileSync(out2, 'utf8'));
  assert.equal(j2.ok, false);
  assert.match(j2.error, /No form fields were found/);
  assert.equal(j2.clicks.length, 0);
});

test('cover label rule: cover and motivation letters match, a CV label does not', async () => {
  const { isCoverLabel, isResumeLabel } = await import('../lib/apply-helper/resume-label.mjs');
  for (const l of ['Cover letter', 'Covering Letter', 'Motivation letter', 'Anschreiben', 'Motivationsschreiben', 'Lettre de motivation', 'Carta de presentación']) assert.equal(isCoverLabel(l), true, l);
  for (const l of ['CV', 'Resume', 'Portfolio', '']) assert.equal(isCoverLabel(l), false, l);
  assert.equal(isResumeLabel('CV or cover letter'), true);
});

test('fill: the cover PDF goes to a cover field, the CV to a CV field and to a CV or cover field, others stay missing', async () => {
  const { fillFields } = await import('../lib/apply-helper/fill.mjs');
  const set = {};
  const pageStub = { locator: (sel) => ({ first: () => ({ setInputFiles: async (f) => { set[sel] = f; } }) }) };
  const fields = [
    { id: 'f1', type: 'file', label: 'Resume' },
    { id: 'f2', type: 'file', label: 'Cover letter' },
    { id: 'f3', type: 'file', label: 'CV or cover letter' },
    { id: 'f4', type: 'file', label: 'Portfolio' },
  ];
  const r = await fillFields(pageStub, fields, {}, { cvPath: '/x/cv.pdf', coverPath: '/x/cover.pdf' });
  assert.equal(set['[data-co-field="f1"]'], '/x/cv.pdf');
  assert.equal(set['[data-co-field="f2"]'], '/x/cover.pdf');
  assert.equal(set['[data-co-field="f3"]'], '/x/cv.pdf');
  assert.deepEqual(r.missing, ['Portfolio']);
  // Without a cover PDF a cover field is left for the person.
  const r2 = await fillFields(pageStub, fields.slice(1, 2), {}, { cvPath: '/x/cv.pdf' });
  assert.deepEqual(r2.missing, ['Cover letter']);
});

test('--cover must be a .pdf inside the career output folder of the data folder', () => {
  mkdirSync(join(data, 'career', 'output'), { recursive: true });
  writeFileSync(join(data, 'career', 'output', 'notes2.txt'), 'x');
  writeFileSync(join(state, 'c.pdf'), '%PDF-1.4');
  for (const cover of [join(data, 'career', 'output', 'notes2.txt'), join(state, 'c.pdf'), join(tmp, 'other2.pdf')]) {
    const r = cli(['fill', '--url', formUrl, '--answers', answersFile({}), '--cover', cover, '--out', outFile()]);
    assert.equal(r.status, 1, cover);
    assert.match(r.stderr, /--cover must be a \.pdf/, cover);
  }
});

test('fill with --cv and --cover attaches both to a fixture form and clicks no submit control', { skip: browserSkip }, () => {
  mkdirSync(join(data, 'career', 'output'), { recursive: true });
  const cv = join(data, 'career', 'output', '1-cv.pdf');
  const cover = join(data, 'career', 'output', '1-cover.pdf');
  writeFileSync(cv, '%PDF-1.4'); writeFileSync(cover, '%PDF-1.4');
  const f = page('upload.html', `<!doctype html><html><body><form action="submitted.html">
<label for="a">Full name</label><input id="a">
<label for="cv">CV</label><input id="cv" type="file">
<label for="cl">Cover letter</label><input id="cl" type="file">
<label for="p">Portfolio</label><input id="p" type="file">
<button>Submit</button></form></body></html>`);
  const out = outFile();
  const r = cli(['fill', '--url', f, '--answers', answersFile({ 'Full name': 'Alex' }), '--cv', cv, '--cover', cover, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.ok(j.steps[0].filled.includes('CV') && j.steps[0].filled.includes('Cover letter'), JSON.stringify(j.steps[0]));
  assert.ok(!j.steps[0].filled.includes('Portfolio'));
  assert.equal(j.blockedSubmits, 0);
  assert.equal(j.clicks.length, 0); // the page never saw a click on Submit, so no submit request could be sent
});

test('read: a page with only a password field gives block.code login-wall, nothing is clicked', { skip: browserSkip }, () => {
  const login = page('login.html', `<!doctype html><html><head><title>Sign in</title></head><body><form action="submitted.html">
<label for="pw">Password</label><input id="pw" type="password"><button>Sign in</button></form></body></html>`);
  const out = outFile();
  const r = cli(['read', '--url', login, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.block.code, 'login-wall');
  assert.ok(j.block.message);
  assert.equal(j.clicks.length, 0);
  assert.equal(j.blockedSubmits, 0);
  // A normal form has no block field.
  const out2 = outFile();
  cli(['read', '--url', formUrl, '--out', out2]);
  assert.equal(JSON.parse(readFileSync(out2, 'utf8')).block, undefined);
});

// ---- Login wait: the person signs in in the window; the helper only watches and fills afterwards. ----
const LOGIN_PAGE = (ms) => page(`login-${ms}.html`, `<!doctype html><html><body>
<div id="gate"><label for="pw">Password</label><input id="pw" type="password"><button type="button" id="si">Sign in</button></div>
<form id="f" hidden action="submitted.html"><label for="a">First name</label><input id="a"><button>Submit</button></form>
<script>window.__x=0;document.querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{window.__x++}));
setTimeout(()=>{document.getElementById('gate').hidden=true;document.getElementById('f').hidden=false},${ms});</script>
</body></html>`);
const WAIT_ENV = { ...ENV, APPLY_HELPER_LOGIN_POLL_MS: '200' };
const until = async (ok, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
const exists = (f) => { try { readFileSync(f); return true; } catch { return false; } };
function spawnHelper(args, env) {
  const p = spawn(process.execPath, [join(ROOT, 'apply-helper.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d; });
  const closed = new Promise((res) => p.on('close', (code) => res({ code, err })));
  return { p, closed };
}

const APPROVED = (answers, extra = {}) => JSON.stringify({ answers, host: '', cv: '', cover: '', ...extra }); // file pages have no host
test('login wait: fills only after approved.json appears; the answers file of the form helper types nothing; nothing is clicked', { skip: browserSkip }, async () => {
  const out = outFile();
  const formOut = outFile();
  const approved = join(state, `approved-${Math.random().toString(16).slice(2)}.json`);
  const answers = join(state, `edited-${Math.random().toString(16).slice(2)}.json`);
  const { closed } = spawnHelper(['drive', '--url', LOGIN_PAGE(1500), '--out', out, '--login-wait', '--form-out', formOut, '--approved-file', approved], WAIT_ENV);
  assert.ok(await until(() => exists(formOut)), 'form.json was written');
  const form = JSON.parse(readFileSync(formOut, 'utf8'));
  assert.ok(form.fields.some((f) => /first name/i.test(f.label)), JSON.stringify(form.fields));
  assert.ok(!exists(out), 'nothing is filled before the approval arrives');
  writeFileSync(answers, JSON.stringify({ 'First name': 'FROM THE FORM HELPER PAGE' })); // the founder saves an answer in the form helper
  writeFileSync(join(state, 'apply-answers-n1.json'), JSON.stringify({ 'First name': 'FROM THE FORM HELPER PAGE' }));
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(!exists(out), 'the answers file is not an approval');
  writeFileSync(approved, APPROVED({ 'First name': 'Alex' }));
  const r = await closed;
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.ok, true);
  assert.deepEqual(j.steps[0].filled, ['First name']);
  assert.deepEqual(j.clicks, []);
  assert.equal(j.blockedSubmits, 0);
});

test('login wait: an approved file with a wrong site, a bad PDF path or no answers types nothing', { skip: browserSkip }, async () => {
  const bad = [
    [{ answers: { 'First name': 'Alex' }, host: 'other.example.test', cv: '', cover: '' }, /different website/],
    [{ answers: { 'First name': 'Alex' }, host: '', cv: join(tmp, 'outside.pdf'), cover: '' }, /--cv must be a \.pdf/],
    [{ answers: { 'First name': 'Alex' }, host: '', cv: '', cover: '/etc/hosts' }, /--cover must be a \.pdf/],
    [{ host: '' }, /not valid/],
  ];
  mkdirSync(join(data, 'career', 'output'), { recursive: true });
  for (const [content, rx] of bad) {
    const out = outFile();
    const approved = join(state, `approved-${Math.random().toString(16).slice(2)}.json`);
    const { closed } = spawnHelper(['drive', '--url', LOGIN_PAGE(0), '--out', out, '--login-wait', '--form-out', outFile(), '--approved-file', approved], WAIT_ENV);
    await new Promise((r) => setTimeout(r, 1500));
    writeFileSync(approved, JSON.stringify(content));
    const r = await closed;
    assert.equal(r.code, 1, JSON.stringify(content));
    const j = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(j.ok, false);
    assert.match(`${j.error} ${j.code ?? ''}`, rx.source.includes('different') ? /different website|host-changed/ : rx);
    assert.ok(!(j.steps || []).some((s) => s.filled && s.filled.length), 'nothing typed');
  }
});

test('login wait: no form in time stops with a plain reason', { skip: browserSkip }, () => {
  const out = outFile();
  const r = cli(['drive', '--url', LOGIN_PAGE(600000), '--out', out, '--login-wait', '--form-out', outFile(), '--approved-file', join(state, 'never.json')], { ...WAIT_ENV, APPLY_HELPER_LOGIN_MAX_MS: '1500' });
  assert.equal(r.status, 1);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.ok, false);
  assert.match(j.error, /form did not appear/);
});

test('login wait: no approval in time stops without filling', { skip: browserSkip }, () => {
  const out = outFile();
  const r = cli(['drive', '--url', LOGIN_PAGE(0), '--out', out, '--login-wait', '--form-out', outFile(), '--approved-file', join(state, 'never2.json')], { ...WAIT_ENV, APPLY_HELPER_ANSWERS_MAX_MS: '1500' });
  assert.equal(r.status, 1);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.match(j.error, /approval did not arrive/);
  assert.equal(j.steps.length, 0);
});

test('login wait: --form-out is required and must be inside the UI state folder', () => {
  const a = cli(['drive', '--url', formUrl, '--login-wait']);
  assert.equal(a.status, 1);
  assert.match(a.stderr, /needs --form-out/);
  const b = cli(['drive', '--url', formUrl, '--login-wait', '--approved-file', join(state, 'a.json'), '--form-out', join(tmp, 'outside.json')]);
  assert.equal(b.status, 1);
  assert.match(b.stderr, /--form-out must be inside the UI state folder/);
  const c = cli(['drive', '--url', formUrl, '--login-wait', '--form-out', join(state, 'f.json'), '--approved-file', join(tmp, 'outside.json')]);
  assert.equal(c.status, 1);
  assert.match(c.stderr, /--approved-file must be inside the UI state folder/);
});

test('apply links: the vendor\'s own "powered by" link is never followed', async () => {
  const { applyLinkKind } = await import('../lib/apply-helper/diagnose.mjs');
  const here = 'https://careers.example.com/jobs/1-engineer';
  assert.equal(applyLinkKind('https://www.teamtailor.com/?utm_campaign=poweredby&utm_content=careers.example.com', here), null);
  assert.equal(applyLinkKind('https://www.greenhouse.io/', here), null);
  assert.equal(applyLinkKind('#apply', here), null);
  assert.equal(applyLinkKind('/application-policy', here), null);
  assert.equal(applyLinkKind('mailto:jobs@example.com', here), null);
  assert.equal(applyLinkKind('/jobs/1-engineer/applications/new', here).kind, 'apply');
  assert.equal(applyLinkKind('https://jobs.ashbyhq.com/example/123/application', here).kind, 'apply');
  assert.equal(applyLinkKind('https://boards.greenhouse.io/example/jobs/1', here).kind, 'ats');
});

test('read: the form that opens late behind an Apply button is found, and "Required" is not part of a question', { skip: browserSkip }, () => {
  const url = page('late.html', `<!doctype html><html><head><title>Engineer</title></head><body>
<button disabled>Apply for this job</button>
<button type="button" onclick="setTimeout(()=>{document.getElementById('f').hidden=false},2500)">Apply for this job</button>
<a href="https://www.teamtailor.com/?utm_campaign=poweredby">Applicant tracking system by Teamtailor</a>
<form id="f" hidden><label for="e">Email<span>*</span><span>Required</span></label><input id="e" type="email"><label for="p">Phone</label><input id="p" type="tel"></form></body></html>`);
  const out = outFile();
  const r = cli(['read', '--url', url, '--out', out]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(j.fields.map((f) => [f.label, f.required]), [['Email', true], ['Phone', false]]);
  assert.equal(j.blockedSubmits, 0);
});

for (const label of ['Apply now', 'Jetzt bewerben']) {
  test(`drive: "${label}" on the review page after the form is never clicked`, { skip: browserSkip }, () => {
    const url = page(`review-${label.length}.html`, `<!doctype html><html><head><title>Job</title></head><body>
<div id="one"><label for="n">Full name</label><input id="n"><button type="button" onclick="document.getElementById('one').remove();document.getElementById('two').hidden=false">Next</button></div>
<div id="two" hidden><p>Your details</p><a href="https://jobs.ashbyhq.com/example/1/application">Apply</a><button type="button" onclick="document.title='SENT'">${label}</button></div></body></html>`);
    const out = outFile();
    const r = cli(['drive', '--url', url, '--answers', answersFile({ 'Full name': 'Alex Example' }), '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(j.clicks.map((c) => c.label), ['Next']);
    assert.match(j.url, /^file:/);
  });
}

// Many career sites draw the form with a script, after the page itself has opened.
test('read: a form, or the Apply button to it, that is drawn late is waited for; the button is pressed once', { skip: browserSkip }, () => {
  const late = (name, ms, body) => {
    const url = page(`${name}.html`, `<!doctype html><html><head><title>Late</title></head><body><main id="app"></main><script>window.presses = 0; const form = '<form><label>First name <input name="first"></label><label>City <input name="city"></label></form>'; const app = document.getElementById('app'); setTimeout(() => { ${body} }, ${ms});</script></body></html>`);
    const out = outFile();
    const r = cli(['read', '--url', url, '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(readFileSync(out, 'utf8'));
  };
  const drawn = late('late-form', 2000, 'app.innerHTML = form;');
  assert.deepEqual(drawn.fields.map((f) => f.label), ['First name', 'City']);
  assert.equal(drawn.block, undefined);
  const grown = late('late-grow', 1500, "app.innerHTML = '<label>First name <input name=\\'first\\'></label>'; setTimeout(() => { app.innerHTML = form; }, 400);");
  assert.equal(grown.fields.length, 2);
  const button = late('late-button', 1500, "app.innerHTML = '<button type=\\'button\\'>Apply</button>'; app.firstChild.onclick = () => { window.presses += 1; setTimeout(() => { app.innerHTML = form.replace('City', 'Presses ' + window.presses); }, 1500); };");
  assert.deepEqual(button.fields.map((f) => f.label), ['First name', 'Presses 1']);
  const busy = late('late-busy', 300, "app.innerHTML = '<button type=\\'button\\'>Apply</button>'; app.firstChild.onclick = () => { window.presses += 1; const end = Date.now() + 4500; while (Date.now() < end); setTimeout(() => { app.innerHTML = form.replace('City', 'Presses ' + window.presses); }, 1000); };");
  assert.deepEqual(busy.fields.map((f) => f.label), ['First name', 'Presses 1']);
  // This "Apply" is outside any form element and is drawn just before the fields it would send: never pressed.
  const send = late('late-send', 1100, "app.innerHTML = '<div></div><button type=\\'button\\'>Apply</button>'; app.lastChild.onclick = () => { window.presses += 1; }; setTimeout(() => { app.firstChild.innerHTML = form.replace('City', 'Presses ' + window.presses); }, 300);");
  assert.deepEqual(send.fields.map((f) => f.label), ['First name', 'Presses 0']);
  const never = late('late-never', 500, "app.textContent = 'About the job';");
  assert.equal(never.fields.length, 0);
  assert.equal(never.block.code, 'no-form');
});

test('cookies: only a cookie choice inside the banner is clicked', { skip: browserSkip }, () => {
  const read = (name, body) => {
    const out = outFile();
    const r = cli(['read', '--url', page(name, `<!doctype html><html><head><title>Job</title></head><body>${body}<label for="n">Full name</label><input id="n"></body></html>`), '--out', out]);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(readFileSync(out, 'utf8')).clicks.map((c) => c.label);
  };
  const other = '<button type="button">Decline offer</button><button type="button">Accept and submit application</button>';
  assert.deepEqual(read('c1.html', `${other}<a href="#c" aria-label="Cookie settings">Cookies</a>`), []);
  assert.deepEqual(read('c2.html', `${other}<div role="dialog" aria-label="Cookies"><button type="button">Accept all cookies</button><button type="button">Decline all non-necessary cookies</button></div>`), ['Decline all non-necessary cookies']);
});

test('apply links: another company under a shared ending, or an open connection, is refused', async () => {
  const { applyLinkKind } = await import('../lib/apply-helper/diagnose.mjs');
  const { hostMismatch } = await import('../lib/apply-helper/url-guard.mjs');
  assert.equal(applyLinkKind('https://other.co.uk/apply', 'https://careers.example.co.uk/jobs/1'), null);
  assert.equal(applyLinkKind('http://careers.example.com/apply', 'https://careers.example.com/jobs/1'), null);
  assert.equal(applyLinkKind('https://www.example.com/apply', 'https://careers.example.com/jobs/1').kind, 'other');
  assert.equal(applyLinkKind('/jobs/999/apply', 'https://careers.example.com/jobs/123'), null); // another job
  assert.equal(applyLinkKind('/applications/robotics', 'https://example.com/jobs/123'), null);
  assert.equal(applyLinkKind('/apply?job=123', 'https://example.com/jobs/123').kind, 'apply');
  assert.deepEqual(hostMismatch('http://jobs.example.com/x', 'jobs.example.com'), { host: 'jobs.example.com' });
});
