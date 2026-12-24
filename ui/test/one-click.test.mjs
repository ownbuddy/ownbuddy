// One click apply, Task 8: the orchestrator, driven by a fake runs manager. Made-up data only; no process, no browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOneClick } from '../src/run/one-click.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-oc8-'));
after(() => rmSync(base, { recursive: true, force: true }));
let nth = 0;
const HEAD = '# Applications\n\n| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n';
const ROW = '| 214 | 2026-12-13 | Example Co | direct | Backend Engineer | 4.3/5 | Evaluated | no | [219](reports/219-example-co-2026-12-13.md) | n |\n';
const report = (score, extra = '') => `# Evaluation: Example Co - Backend Engineer\n\n**Score:** ${score}/5\n\n## Verdict (lead)\n\nA fair match.\n\n## Red flags\n\n- Needs fluent German\n- Salary below minimum\n${extra}\n## Machine Summary\n\n\`\`\`yaml\ncompany: Example Co\nrole: Backend Engineer\nscore: ${score}/5\n\`\`\`\n`;

function setup({ busy = 0, company = 'Example Co' } = {}) {
  const root = join(base, `t${nth++}`);
  const dataDir = join(root, 'data');
  const stateDir = join(dataDir, 'ui-state');
  mkdirSync(join(dataDir, 'career', 'data'), { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(dataDir, 'career', 'data', 'applications.md'), HEAD);
  const files = new Map();
  const runList = [];
  let counter = 0;
  const claims = [];
  let busyLeft = busy;
  const log = [];
  const writes = [];
  const runs = {
    start(kind, params) {
      const id = `20261213-101500-${(++counter).toString(16).padStart(8, '0')}`;
      const run = { id, kind, params: { ...params }, status: 'running', exitCode: null, hasProposal: false, message: '', error: '', appliedLogId: null };
      runList.push(run);
      return { ok: true, run: { ...run } };
    },
    get: (id) => { const r = runList.find((x) => x.id === id); return r ? { ...r } : null; },
    list: () => runList.map((r) => ({ ...r })),
    readFile: (id, name) => files.get(`${id}/${name}`) ?? null,
    proposal: (id) => { const t = files.get(`${id}/proposal.json`); return t ? JSON.parse(t) : null; },
    claimApply(id) { const r = runList.find((x) => x.id === id); claims.push(id); if (r.appliedLogId) return 'This proposal was already applied.'; r.appliedLogId = 'applying'; return ''; },
    finishApply(id, seq) { const r = runList.find((x) => x.id === id); r.appliedLogId = !seq.ok && (seq.busy || seq.failedAt === 0) ? null : 'applied'; },
    cancel(id) { runList.find((x) => x.id === id).status = 'cancelled'; return { ok: true }; },
  };
  const runWriteSequence = async (steps) => {
    if (busyLeft > 0) { busyLeft -= 1; return { ok: false, busy: true, results: [], changed: [], failedAt: null, failed: { message: 'busy' } }; }
    writes.push(steps.map((s) => s.kind));
    for (const s of steps) if (s.kind === 'saveEvaluation') writeFileSync(join(dataDir, 'career', 'data', 'applications.md'), HEAD + ROW.replace('Example Co', company));
    return { ok: true, busy: false, results: steps.map(() => ({ ok: true, data: { num: '219' }, changed: true })), changed: steps, failedAt: null, failed: null };
  };
  const oc = createOneClick({ stateDir, dataDir, runs, runWriteSequence, appendLog: (e) => log.push(e), wait: async () => {}, busyMs: 0 });
  const find = (kind) => runList.filter((r) => r.kind === kind).at(-1);
  // Ends a run like the runs manager does: files first, onSettled, then the run the finished one starts by itself.
  async function settle(run, { status = 'done', exitCode = 0, out = {}, proposal = null, message = '', error = '', next = null } = {}) {
    for (const [k, v] of Object.entries(out)) files.set(`${run.id}/${k}`, v);
    if (proposal) files.set(`${run.id}/proposal.json`, JSON.stringify({ title: 't', sentence: 'Save it.', steps: proposal }));
    const r = runList.find((x) => x.id === run.id);
    Object.assign(r, { status, exitCode, hasProposal: Boolean(proposal), message, error });
    const p = oc.onSettled({ ...r });
    if (next) runs.start(next.kind, next.params);
    await p;
    await new Promise((res) => { setImmediate(res); });
    await new Promise((res) => { setImmediate(res); });
  }
  const formFile = (run, form) => {
    const dir = join(stateDir, 'runs', run.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'form.json'), JSON.stringify(form));
  };
  return { oc, runs, find, settle, formFile, log, writes, claims, runList, dataDir, stateDir, files };
}

const URL1 = 'https://www.linkedin.com/jobs/view/123';
const EMP = 'https://jobs.example.com/acme/9f';
const employerOk = { 'employer.json': JSON.stringify({ verdict: 'found', match: 'exact', employerUrl: EMP, live: 'open', near: [] }) };

async function toScore(t, score) {
  const s = t.oc.start({ url: URL1 });
  assert.equal(s.ok, true);
  const emp = t.find('employer-check');
  assert.equal(emp.params.oneClick, s.job.id);
  await t.settle(emp, { out: employerOk });
  const fetchRun = t.find('evaluate');
  assert.equal(fetchRun.params.url, EMP);
  await t.settle(fetchRun, { out: { 'posting.txt': 'text' }, next: { kind: 'evaluate', params: { url: EMP, postingRun: fetchRun.id, oneClick: s.job.id, step: 'fetch' } } });
  const scoreRun = t.runList.filter((r) => r.kind === 'evaluate').at(-1);
  assert.equal(t.oc.get(s.job.id).steps.score.runId, scoreRun.id);
  await t.settle(scoreRun, { out: { 'report.md': report(score) }, proposal: [{ kind: 'saveEvaluation', params: {} }] });
  return s.job.id;
}

test('a whole job goes from the link to filled, each proposal applied once', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  let job = t.oc.get(id);
  assert.equal(job.n, 214);
  assert.equal(job.report, 219);
  assert.equal(job.company, 'Example Co');
  assert.equal(job.gate, 'pass');
  assert.equal(job.steps.save.status, 'done');
  const cv = t.find('pdf');
  assert.equal(cv.params.report, '219');
  await t.settle(cv, { out: { 'cv.html': '<p>x</p>' }, proposal: [{ kind: 'saveCvPdf', params: { report: '219' } }] });
  const cover = t.find('cover');
  assert.equal(cover.params.auto, '1');
  assert.equal(cover.params.report, '219');
  await t.settle(cover, { proposal: [{ kind: 'saveCoverPdf', params: { report: '219' } }] });
  const read = t.find('apply-read');
  assert.equal(read.params.n, '214');
  assert.equal(read.params.url, EMP);
  t.formFile(read, { fields: [{ label: 'Full name', type: 'text' }] });
  await t.settle(read);
  const draft = t.find('apply-prefill');
  assert.equal(draft.params.formRun, read.id);
  await t.settle(draft, { out: { 'answers.json': JSON.stringify({ 'Full name': 'Alex Example', City: 'Berlin' }) } });
  assert.deepEqual(JSON.parse(readFileSync(join(t.stateDir, 'apply-answers-n214.json'), 'utf8')), { 'Full name': 'Alex Example', City: 'Berlin' });
  assert.equal(t.find('apply-drive'), undefined); // nothing is typed before the check is approved
  job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'check');
  assert.equal(job.steps.check.status, 'waiting');
  assert.deepEqual(job.check.answers.map((a) => a.label).sort(), ['City', 'Full name']);
  assert.equal(job.check.host, 'jobs.example.com');
  assert.equal(job.check.newHost, false);
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const fill = t.find('apply-drive');
  assert.equal(fill.params.n, '214');
  assert.equal(fill.params.loginWait, undefined);
  assert.equal(fill.params.expectHost, 'jobs.example.com');
  assert.equal(t.oc.get(id).status, 'running');
  t.files.set(`${fill.id}/result.json`, JSON.stringify({ ok: true, filledCount: 2 }));
  await t.settle(fill);
  job = t.oc.get(id);
  assert.equal(job.status, 'filled');
  assert.deepEqual(t.writes, [['saveEvaluation'], ['saveCvPdf'], ['saveCoverPdf']]);
  assert.equal(t.log.length, 3);
  assert.equal(new Set(t.claims).size, 3);
  for (const k of ['employer', 'fetch', 'score', 'save', 'cv', 'cvSave', 'cover', 'coverSave', 'read', 'draft', 'answers', 'check', 'fill']) assert.equal(job.steps[k].status, 'done', k);
});

test('a low score saves the evaluation, then stops before the CV; Skip leaves the row Evaluated', async () => {
  const t = setup();
  const id = await toScore(t, '3.4');
  const job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.gate, 'low');
  assert.equal(job.score, 3.4);
  assert.deepEqual(job.reasons, ['Needs fluent German', 'Salary below minimum']);
  assert.equal(t.find('pdf'), undefined);
  assert.deepEqual(t.writes, [['saveEvaluation']]);
  const r = t.oc.skip(id);
  await r.done;
  assert.equal(t.oc.get(id).status, 'skipped');
  assert.equal(t.oc.get(id).gate, 'skipped');
  assert.match(readFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), 'utf8'), /Evaluated/);
  assert.equal(t.oc.start({ url: URL1 }).ok, true);
});

test('Apply anyway goes on to the CV', async () => {
  const t = setup();
  const id = await toScore(t, '3.4');
  await t.oc.anyway(id).done;
  assert.equal(t.oc.get(id).gate, 'anyway');
  assert.equal(t.find('pdf').params.report, '219');
  assert.equal(t.oc.get(id).steps.score.status, 'done');
});

test('a failed step stops with its reason; retry restarts only it and keeps earlier results', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  const cv = t.find('pdf');
  await t.settle(cv, { status: 'failed', error: 'The run took too long and was stopped.' });
  let job = t.oc.get(id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.steps.cv.status, 'stopped');
  assert.equal(job.steps.cv.error, 'The run took too long and was stopped.');
  assert.equal(job.steps.save.status, 'done');
  assert.equal(job.n, 214);
  assert.equal(t.oc.retry(id, 'save').ok, false);
  await t.oc.retry(id, 'cv').done;
  job = t.oc.get(id);
  assert.equal(job.status, 'running');
  assert.equal(job.steps.cv.status, 'running');
  assert.notEqual(t.find('pdf').id, cv.id);
  assert.equal(job.steps.save.status, 'done');
  assert.equal(t.writes.length, 1);
});

test('a busy write lock is retried, then applied once', async () => {
  const t = setup({ busy: 3 });
  const id = await toScore(t, '4.3');
  assert.equal(t.oc.get(id).steps.save.status, 'done');
  assert.equal(t.writes.length, 1);
  assert.equal(t.claims.length, 4);
});

test('a lock that stays busy stops the step with a retry', async () => {
  const t = setup({ busy: 99 });
  const id = await toScore(t, '4.3');
  const job = t.oc.get(id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.steps.save.status, 'stopped');
  assert.match(job.steps.save.error, /Another change is running/);
  assert.equal(t.claims.length, 10);
});

test('a proposal is never applied twice', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  const scoreRun = t.oc.get(id).steps.score.runId;
  assert.equal(t.runs.claimApply(scoreRun), 'This proposal was already applied.');
  const cv = t.find('pdf');
  await t.settle(cv, { proposal: [{ kind: 'saveCvPdf', params: { report: '219' } }] });
  await t.settle(cv, { proposal: [{ kind: 'saveCvPdf', params: { report: '219' } }] }); // a second settle of the same run is ignored
  assert.equal(t.writes.filter((w) => w[0] === 'saveCvPdf').length, 1);
});

test('a proposal with another kind of step is refused before it is claimed', async () => {
  const t = setup();
  const s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: employerOk });
  const f = t.find('evaluate');
  await t.settle(f, { next: { kind: 'evaluate', params: { url: EMP, postingRun: f.id, oneClick: s.job.id } } });
  const sc = t.runList.filter((r) => r.kind === 'evaluate').at(-1);
  await t.settle(sc, { out: { 'report.md': report('4.3') }, proposal: [{ kind: 'setStatus', params: {} }] });
  assert.equal(t.oc.get(s.job.id).status, 'stopped');
  assert.equal(t.claims.length, 0);
  assert.equal(t.writes.length, 0);
});

test('an unnamed employer skips the cover letter and goes to the form', async () => {
  const t = setup({ company: 'Confidential' });
  // the report names the company, so the unnamed case comes from the report's own company
  const s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: employerOk });
  const f = t.find('evaluate');
  await t.settle(f, { next: { kind: 'evaluate', params: { url: EMP, postingRun: f.id, oneClick: s.job.id } } });
  const sc = t.runList.filter((r) => r.kind === 'evaluate').at(-1);
  await t.settle(sc, { out: { 'report.md': report('4.3').replaceAll('Example Co', 'Confidential') }, proposal: [{ kind: 'saveEvaluation', params: {} }] });
  await t.settle(t.find('pdf'), { proposal: [{ kind: 'saveCvPdf', params: {} }] });
  assert.equal(t.find('cover'), undefined);
  assert.equal(t.oc.get(s.job.id).steps.cover.status, 'skipped');
  assert.ok(t.find('apply-read'));
});

test('a cover skip line skips the cover step with its reason', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  await t.settle(t.find('pdf'), { proposal: [{ kind: 'saveCvPdf', params: {} }] });
  await t.settle(t.find('cover'), { message: 'No cover letter: the posting asks for none.' });
  assert.equal(t.oc.get(id).steps.cover.status, 'skipped');
  assert.match(t.oc.get(id).steps.cover.message, /asks for none/);
  assert.ok(t.find('apply-read'));
});

test('employer verdicts: near title asks, same yes goes on; closed and unidentified stop', async () => {
  let t = setup();
  let s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: { 'employer.json': JSON.stringify({ verdict: 'found', match: 'near', employerUrl: EMP, live: 'open', near: [{ title: 'Backend Dev', url: EMP }] }) } });
  let job = t.oc.get(s.job.id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'same');
  assert.equal(job.sameTitle, 'Backend Dev');
  await t.oc.same(s.job.id, true).done;
  assert.equal(t.find('evaluate').params.url, EMP);
  assert.equal(t.oc.get(s.job.id).ask, '');

  t = setup();
  s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: { 'employer.json': JSON.stringify({ verdict: 'found', match: 'exact', employerUrl: EMP, live: 'closed', near: [] }) } });
  assert.match(t.oc.get(s.job.id).reasonText, /closed/);

  t = setup();
  s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: { 'employer.json': JSON.stringify({ verdict: 'no_board', live: 'unknown', near: [{ title: 'Other', url: '' }] }) } });
  job = t.oc.get(s.job.id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.ask, 'company-title');
  assert.equal(job.nearest[0].title, 'Other');

  t = setup();
  s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: { 'employer.json': JSON.stringify({ verdict: 'found', match: 'exact', live: 'open', near: [] }) } });
  assert.equal(t.oc.get(s.job.id).status, 'stopped');
});

test('fetch: a miss asks for the text; the retry carries it, and a closed posting stops', async () => {
  const t = setup();
  const s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: employerOk });
  await t.settle(t.find('evaluate'), { status: 'failed', exitCode: 1, error: 'The posting text could not be fetched.' });
  let job = t.oc.get(s.job.id);
  assert.equal(job.ask, 'posting');
  assert.equal(job.steps.fetch.status, 'stopped');
  await t.oc.retry(s.job.id, 'fetch', { posting: 'Pasted text of the job.' }).done;
  const run = t.runList.filter((r) => r.kind === 'evaluate').at(-1);
  assert.equal(run.params.posting, 'Pasted text of the job.');
  job = t.oc.get(s.job.id);
  assert.equal(job.steps.fetch.status, 'done');
  assert.equal(job.steps.score.status, 'running');
  assert.equal(job.postingText, true);
  assert.equal(JSON.stringify(job).includes('Pasted text'), false);

  const u = setup();
  const s2 = u.oc.start({ url: URL1 });
  await u.settle(u.find('employer-check'), { out: employerOk });
  await u.settle(u.find('evaluate'), { status: 'failed', exitCode: 3, error: 'closed' });
  assert.match(u.oc.get(s2.job.id).reasonText, /closed/);
});

test('a score retry restarts from the fetch', async () => {
  const t = setup();
  const s = t.oc.start({ url: URL1 });
  await t.settle(t.find('employer-check'), { out: employerOk });
  const f = t.find('evaluate');
  await t.settle(f, { next: { kind: 'evaluate', params: { url: EMP, postingRun: f.id, oneClick: s.job.id } } });
  await t.settle(t.runList.filter((r) => r.kind === 'evaluate').at(-1), { status: 'failed', error: 'Claude failed.' });
  assert.equal(t.oc.get(s.job.id).steps.score.status, 'stopped');
  await t.oc.retry(s.job.id, 'score').done;
  const job = t.oc.get(s.job.id);
  assert.equal(job.steps.fetch.status, 'running');
  assert.equal(t.runList.filter((r) => r.kind === 'evaluate').at(-1).params.postingRun, undefined);
});

test('a login wall waits; login starts the window with loginWait', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  await t.settle(t.find('pdf'), { proposal: [{ kind: 'saveCvPdf', params: {} }] });
  await t.settle(t.find('cover'), { proposal: [{ kind: 'saveCoverPdf', params: {} }] });
  const read = t.find('apply-read');
  t.formFile(read, { fields: [], block: { code: 'login-wall', message: 'Sign in first.' } });
  await t.settle(read);
  let job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'login');
  assert.equal(job.steps.read.status, 'waiting');
  await t.oc.login(id).done;
  const drive = t.find('apply-drive');
  assert.equal(drive.params.loginWait, '1');
  job = t.oc.get(id);
  assert.equal(job.loginRun, drive.id);
  assert.equal(job.status, 'running');
});

test('checks: second job refused, Applied row refused, bad link refused, Continue from a tracked row', async () => {
  const t = setup();
  assert.equal(t.oc.start({ url: 'not a link' }).ok, false);
  const a = t.oc.start({ url: URL1 });
  const b = t.oc.start({ url: URL1 });
  assert.equal(b.ok, false);
  assert.equal(b.activeId, a.job.id);
  await t.oc.stop(a.job.id).done;
  assert.equal(t.oc.get(a.job.id).status, 'stopped');
  assert.equal(t.oc.get(a.job.id).steps.employer.status, 'stopped');
  writeFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), HEAD + ROW.replace('Evaluated', 'Applied'));
  assert.match(t.oc.start({ url: URL1, n: 214 }).error, /already marked Applied/);
  writeFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), HEAD + ROW);
  const c = t.oc.start({ url: EMP, n: 214 });
  assert.equal(c.ok, true);
  await t.settle(t.find('employer-check'), { out: employerOk });
  assert.equal(t.oc.get(c.job.id).gate, 'pass');
  assert.equal(t.find('pdf').params.report, '219');
});

test('recover stops a step that was running and finishes a run that ended meanwhile', async () => {
  const t = setup();
  const s = t.oc.start({ url: URL1 });
  t.oc.recover();
  const job = t.oc.get(s.job.id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.steps.employer.status, 'stopped');
  assert.match(job.steps.employer.error, /restarted/);
  const u = setup();
  const s2 = u.oc.start({ url: URL1 });
  const emp = u.find('employer-check');
  u.files.set(`${emp.id}/employer.json`, employerOk['employer.json']);
  Object.assign(u.runList[0], { status: 'done' });
  u.oc.recover();
  await new Promise((res) => { setImmediate(res); });
  assert.ok(u.find('evaluate'));
  assert.equal(u.oc.get(s2.job.id).status, 'running');
});

test('tick: the fill result file makes the job filled, a submitted row makes it done', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  await t.settle(t.find('pdf'), { proposal: [{ kind: 'saveCvPdf', params: {} }] });
  await t.settle(t.find('cover'), { proposal: [{ kind: 'saveCoverPdf', params: {} }] });
  const read = t.find('apply-read');
  t.formFile(read, { fields: [{ label: 'Name', type: 'text' }] });
  await t.settle(read);
  await t.settle(t.find('apply-prefill'), { out: { 'answers.json': JSON.stringify({ Name: 'Alex Example' }) } });
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const fill = t.find('apply-drive');
  t.files.set(`${fill.id}/result.json`, JSON.stringify({ ok: true, filledCount: 1 }));
  t.oc.tick();
  await new Promise((res) => { setImmediate(res); });
  assert.equal(t.oc.get(id).status, 'filled');
  writeFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), HEAD + ROW.replace('Evaluated', 'Applied'));
  t.oc.tick();
  await new Promise((res) => { setImmediate(res); });
  assert.equal(t.oc.get(id).status, 'done');
  assert.equal(existsSync(join(t.stateDir, 'one-click', `${id}.json`)), true);
});

function withReport(t, score) {
  mkdirSync(join(t.dataDir, 'career', 'reports'), { recursive: true });
  writeFileSync(join(t.dataDir, 'career', 'reports', '219-example-co-2026-12-13.md'), report(score));
  writeFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), HEAD + ROW);
}

test('an existing tracker row with a high score skips to the CV and keeps the report numbers', async () => {
  const t = setup();
  withReport(t, '4.3');
  const r = t.oc.start({ url: URL1, n: 214 });
  assert.equal(r.ok, true);
  assert.equal(typeof r.id, 'string');
  await r.done;
  const job = t.oc.get(r.id);
  assert.equal(job.status, 'running');
  assert.equal(job.score, 4.3);
  assert.equal(job.company, 'Example Co');
  assert.equal(job.steps.employer.status, 'running'); // no employer link yet: the check runs before the form is read
  await t.settle(t.find('employer-check'), { out: employerOk });
  assert.equal(t.find('evaluate'), undefined);
  assert.equal(t.find('pdf').params.report, '219');
  assert.equal(t.oc.get(r.id).employerUrl, EMP);
  assert.equal(t.oc.get(r.id).gate, 'pass');
  assert.equal(t.writes.length, 0);
});

test('an existing tracker row with a low score waits for Apply anyway before the CV', async () => {
  const t = setup();
  withReport(t, '3.4');
  const r = t.oc.start({ url: URL1, n: 214 });
  await r.done;
  await t.settle(t.find('employer-check'), { out: employerOk });
  const job = t.oc.get(r.id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.gate, 'low');
  assert.equal(job.score, 3.4);
  assert.deepEqual(job.reasons, ['Needs fluent German', 'Salary below minimum']);
  assert.equal(t.find('pdf'), undefined);
  await t.oc.anyway(r.id).done;
  assert.equal(t.find('pdf').params.report, '219');
});

test('retry url: the employer link for fetch and score, the form address for read', async () => {
  const t = setup();
  const id = await toScore(t, '4.3');
  await t.settle(t.find('pdf'), { proposal: [{ kind: 'saveCvPdf', params: {} }] });
  await t.settle(t.find('cover'), { proposal: [{ kind: 'saveCoverPdf', params: {} }] });
  await t.settle(t.find('apply-read'), { status: 'failed', error: 'The browser failed.' });
  await t.oc.retry(id, 'read', { url: 'https://forms.example.com/apply/1' }).done;
  assert.equal(t.find('apply-read').params.url, 'https://forms.example.com/apply/1');
  assert.equal(t.oc.get(id).employerUrl, EMP);
});
