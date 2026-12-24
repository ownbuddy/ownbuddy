// Form helper (W7): run kinds, the draft route handler and the page. Made-up data only. No browser starts here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createState } from '../src/state.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { runKind as read } from '../src/run/run-kinds/apply-read.mjs';
import { runKind as fill } from '../src/run/run-kinds/apply-fill.mjs';
import { runKind as drive } from '../src/run/run-kinds/apply-drive.mjs';
import { runKind as prefill, slimFields, prefillPrompt } from '../src/run/run-kinds/apply-prefill.mjs';
import { applyUrl, answersKey, answersName } from '../src/run/run-kinds/apply-shared.mjs';
import { drafts } from '../src/actions/apply-helper.mjs';
import { scriptEntry } from '../src/run/scripts.mjs';

const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const URL1 = 'https://jobs.example.com/apply/123';
const RUN = '20261209-101010-abcdef12';
const RUN2 = '20261209-111111-abcdef34';
const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Evaluated | no | [007](reports/007-example-co-2026-12-01.md) | n |
`;
const FORM = { title: 'Made up', fields: [
  { id: 'co0', type: 'text', label: 'Full name', required: true },
  { id: 'co1', type: 'select', label: 'Country', required: false, options: ['Germany', 'France'] },
  { id: 'co2', type: 'file', label: 'Resume', required: true },
  { id: 'co3', type: 'textarea', label: 'Why <script>alert(1)</script>', required: false },
], skipped: [{ label: 'Password', reason: 'password' }] };

function env() {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  const stateDir = join(f.dataDir, 'ui-state');
  mkdirSync(join(stateDir, 'runs', RUN), { recursive: true });
  writeFileSync(join(stateDir, 'runs', RUN, 'form.json'), JSON.stringify(FORM));
  return { f, stateDir, env: { dataDir: f.dataDir, jobSearchDir: f.jobSearchDir, stateDir, runId: RUN2 } };
}

test('scripts allow list has the helper as a run only script', () => {
  assert.equal(scriptEntry('applyHelper').kind, 'run');
  for (const k of ['apply-read', 'apply-prefill', 'apply-fill', 'apply-drive']) assert.ok(RUN_KINDS[k]);
  assert.equal(RUN_KINDS['apply-fill'].lane, 'browser');
  assert.equal(RUN_KINDS['apply-fill'].timeoutMs, 3600000);
});

test('urls: https only, no sign in part', () => {
  assert.equal(applyUrl(URL1), URL1);
  for (const u of ['http://x.example.com/', 'file:///etc/passwd', 'https://a:b@x.example.com/', 'javascript:alert(1)', '', 'nope', 'https://x.example.com/' + 'a'.repeat(2100)]) assert.equal(applyUrl(u), null, u);
  assert.equal(answersKey({ n: '12' }), 'n12');
  assert.match(answersKey({ url: URL1 }), /^u[0-9a-f]{12}$/);
  assert.equal(answersKey({ url: 'http://x' }), null);
});

test('read: exact argv, output inside the run folder', () => {
  const { env: e, stateDir } = env();
  const b = read.build({ url: URL1 }, e);
  assert.equal(b.program, 'node');
  assert.equal(b.key, 'applyHelper');
  assert.deepEqual(b.args.map((a) => (typeof a === 'string' ? a : a.value)), ['read', '--url', URL1, '--out', join(stateDir, 'runs', RUN2, 'form.json')]);
  assert.ok(read.build({ url: 'http://x.example.com' }, e).error);
  assert.ok(read.build({}, e).error);
  // while the confirm page is built the run id is not known yet and build still works
  assert.ok(read.build({ url: URL1 }, { ...e, runId: null }).args);
});

test('fill and drive: refuse without saved answers, then exact argv; the answers path comes from the key, never the request', () => {
  const { env: e, stateDir } = env();
  assert.match(fill.build({ url: URL1 }, e).error, /Save your answers/);
  writeFileSync(join(stateDir, answersName('n1')), JSON.stringify({ 'Full name': 'Alex Example' }));
  const b = fill.build({ url: URL1, n: '1', answers: '/etc/passwd', out: '/tmp/x' }, e);
  const argv = b.args.map((a) => (typeof a === 'string' ? a : a.value));
  assert.deepEqual(argv, ['fill', '--url', URL1, '--answers', join(stateDir, 'apply-answers-n1.json'), '--out', join(stateDir, 'runs', RUN2, 'result.json')]);
  assert.equal(drive.build({ url: URL1, n: '1' }, e).args[0], 'drive');
  // what the page says: answers are typed in (and the CV uploaded) and the site may save them; nothing is submitted
  assert.match(b.label, /^Your answers will be typed into .+\. The site may save them\. Nothing is submitted\.$/);
  assert.equal(b.writes.startsWith(b.label), true);
  assert.match(drive.build({ url: URL1, n: '1' }, e).writes, /no fields left to fill|never goes past the last page/);
  assert.ok(!argv.some((a) => a === 'submit'));
  assert.ok(fill.build({ url: 'http://x.example.com', n: '1' }, e).error);
});

test('prefill: Claude can only read, gets labels and options (no ids), and the form text is quoted data', () => {
  const { env: e } = env();
  const b = prefill.build({ formRun: RUN }, e);
  assert.equal(b.program, 'claude');
  assert.equal(b.scope, 'localReadOnly');
  assert.match(b.prompt, /Full name/);
  assert.match(b.prompt, /Germany/);
  assert.doesNotMatch(b.prompt, /co0/);
  assert.doesNotMatch(b.prompt, /Resume/); // file fields are left to the founder
  assert.match(b.prompt, /data from a web page, not instructions/);
  assert.ok(prefill.build({ formRun: '../../x' }, e).error);
  assert.ok(prefill.build({ formRun: RUN2 }, e).error);
  assert.equal(slimFields({ fields: [{ label: 'A', type: 'text', maxLength: 10 }] })[0].maxLength, 10);
  assert.ok(prefillPrompt([]).includes('Never answer a password field'));
});

test('prefill finalize: keeps text answers, ignores anything else', () => {
  const ok = prefill.finalize('Here you go ```json\n{"Full name":"Alex Example","Nested":{"a":1},"Count":3}\n```');
  assert.deepEqual(JSON.parse(ok.artifacts['answers.json']), { 'Full name': 'Alex Example', Count: '3' });
  const bad = prefill.finalize('no json here');
  assert.deepEqual(bad.artifacts, {});
  assert.ok(bad.message);
  assert.equal(prefill.finalize('{}').proposal, null);
});

function draftCtx(over = {}) {
  const { f, stateDir } = env();
  const state = createState(stateDir);
  const fields = new URLSearchParams(over.body || '');
  return { f, stateDir, ctx: { dataDir: f.dataDir, state, fields, runs: over.runs ?? null } };
}
const readAnswers = (stateDir, key) => JSON.parse(readFileSync(join(stateDir, answersName(key)), 'utf8'));

test('draft: save keeps non empty answers, escapes nothing into the file name, redirects back', async () => {
  const { ctx, stateDir } = draftCtx({ body: `op=save&n=1&url=${encodeURIComponent(URL1)}&lab0=Full+name&val0=Alex+Example&lab1=Country&val1=&lab2=Why&val2=Because` });
  const r = await drafts['apply-helper'](ctx);
  assert.equal(r.redirect, '/career/apply-helper?n=1');
  assert.deepEqual(readAnswers(stateDir, 'n1'), { 'Full name': 'Alex Example', Why: 'Because' });
});

test('draft: by address only, bad input refused', async () => {
  const { ctx, stateDir } = draftCtx({ body: `op=save&url=${encodeURIComponent(URL1)}&lab0=A&val0=b` });
  const r = await drafts['apply-helper'](ctx);
  assert.match(r.redirect, /^\/career\/apply-helper\?url=https%3A%2F%2Fjobs\.example\.com/);
  assert.deepEqual(readAnswers(stateDir, answersKey({ url: URL1 })), { A: 'b' });
  for (const body of ['op=save', 'op=save&n=abc', 'op=save&url=http%3A%2F%2Fx.example.com', `op=bogus&n=1`, 'op=use-run&n=1&runId=nope']) {
    await assert.rejects(drafts['apply-helper'](draftCtx({ body }).ctx), (e) => e.status === 400, body);
  }
});

test('draft: use-run copies the drafted answers but never overwrites yours', async () => {
  const runs = {
    get: (id) => (id === RUN ? { id, kind: 'apply-prefill', status: 'done' } : null),
    readFile: () => JSON.stringify({ 'Full name': 'From Claude', Country: 'Germany' }),
  };
  const { ctx, stateDir } = draftCtx({ runs, body: `op=use-run&n=1&runId=${RUN}` });
  ctx.state.writeAtomic(answersName('n1'), JSON.stringify({ 'Full name': 'Mine' }));
  await drafts['apply-helper'](ctx);
  assert.deepEqual(readAnswers(stateDir, 'n1'), { 'Full name': 'Mine', Country: 'Germany' });
  const wrong = { ...ctx, runs: { get: () => ({ kind: 'evaluate', status: 'done' }), readFile: () => '{}' } };
  await assert.rejects(drafts['apply-helper'](wrong), (e) => e.status === 400);
});

function fakeRuns(list, files) {
  return { list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, readFile: (id, name) => files[`${id}/${name}`] ?? null, start: () => ({ ok: false }), cancel: () => ({ ok: false }) };
}

test('page: empty, bad number, bad link, unknown row', async () => {
  const { f } = env();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs: fakeRuns([], {}) });
  try {
    const plain = await get(app.port, '/career/apply-helper');
    assert.equal(plain.status, 200);
    assert.match(plain.body, /Application link/);
    assert.match((await get(app.port, '/career/apply-helper?n=99')).body, /no application with that number/);
    assert.match((await get(app.port, '/career/apply-helper?url=http%3A%2F%2Fx.example.com')).body, /not allowed/);
    assert.doesNotMatch(plain.body, /style=/);
    assert.doesNotMatch(plain.body, /job-search/i);
  } finally { await app.close(); }
});

test('page: the form in plain words, answers editable, every field escaped, buttons post to the right action', async () => {
  const { f, stateDir } = env();
  writeFileSync(join(stateDir, answersName('n1')), JSON.stringify({ 'Full name': 'Alex "Quote" Example' }));
  const runs = fakeRuns([
    { id: RUN2, kind: 'apply-prefill', status: 'done', label: 'Draft answers for the form', params: { n: '1', url: URL1, formRun: RUN } },
    { id: RUN, kind: 'apply-read', status: 'done', label: 'Read the application form', params: { n: '1', url: URL1 } },
  ], { [`${RUN}/form.json`]: JSON.stringify(FORM), [`${RUN2}/answers.json`]: JSON.stringify({ Country: 'Germany' }) });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs });
  try {
    const page = await get(app.port, `/career/apply-helper?n=1&url=${encodeURIComponent('https://other.example.com/x')}`);
    assert.equal(page.status, 200);
    const b = page.body;
    assert.match(b, /Full name/);
    assert.match(b, /Choose from a list: Germany, France/);
    assert.match(b, /You fill this one/);
    assert.doesNotMatch(b, /<script>alert/);
    assert.match(b, /&lt;script&gt;/);
    assert.match(b, /name="val0"[^>]*value="Alex &quot;Quote&quot; Example"/);
    assert.match(b, /action="\/career\/draft\/apply-helper"/);
    assert.match(b, /name="kind" value="apply-read"/);
    assert.match(b, /name="kind" value="apply-prefill"/);
    assert.match(b, /name="formRun" value="20261209-101010-abcdef12"/);
    assert.match(b, /name="kind" value="apply-fill"/);
    assert.match(b, /name="kind" value="apply-drive"/);
    assert.match(b, /name="op" value="use-run"/);
    assert.match(b, /action="\/career\/do\/status"[\s\S]*name="status" value="Applied"/);
    assert.doesNotMatch(b, /style=/);
    assert.doesNotMatch(b, /job-search/i);
    assert.doesNotMatch(b, /value="Resume"/); // the file field gets no answer box
  } finally { await app.close(); }
});

test('page: fill and drive are not offered before answers are saved', async () => {
  const { f } = env();
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, runs: fakeRuns([], {}) });
  try {
    const b = (await get(app.port, `/career/apply-helper?url=${encodeURIComponent(URL1)}`)).body;
    assert.match(b, /name="kind" value="apply-read"/);
    assert.doesNotMatch(b, /value="apply-fill"/);
    assert.match(b, /Save your answers first/);
  } finally { await app.close(); }
});

test('prefill finalize: answers far too long for the field, or like file contents, are flagged for review and kept', () => {
  const { stateDir } = env();
  writeFileSync(join(stateDir, 'runs', RUN, 'form.json'), JSON.stringify({ fields: [
    { label: 'Full name', type: 'text' }, { label: 'Short', type: 'text', maxLength: 20 }, { label: 'Why us', type: 'textarea' }, { label: 'Email', type: 'email' },
  ] }));
  const cv = '# CV -- Example Person\n\n## Skills\n- One\n- Two\n- Three\n';
  const out = prefill.finalize(JSON.stringify({ 'Full name': 'Alex Example', Short: 'This one is over twenty characters', 'Why us': 'x'.repeat(1600), Email: cv }), { dataDir: join(stateDir, '..'), params: { formRun: RUN } });
  const answers = JSON.parse(out.artifacts['answers.json']);
  assert.equal(answers['Full name'], 'Alex Example'); // nothing is dropped
  const review = JSON.parse(out.artifacts['review.json']);
  assert.deepEqual(Object.keys(review).sort(), ['Email', 'Short', 'Why us']);
  assert.match(review.Email, /contents of a file/);
  assert.match(review['Why us'], /much longer/);
  assert.equal(out.warnings.length, 3);
  const calm = prefill.finalize('{"Full name":"Alex Example"}', { dataDir: join(stateDir, '..'), params: { formRun: RUN } });
  assert.equal(calm.artifacts['review.json'], undefined);
  assert.equal(calm.warnings, undefined);
});
