// One click apply, fix round 1: failures, retries, restarts, stop and the start checks. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, settled, row, DRAFT, EMP } from './one-click-world.mjs';

const HEAD = '# Applications\n\n| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes | URL |\n|---|------|---------|-----|------|-------|--------|-----|--------|-------|-----|\n';
const URL1 = 'https://www.linkedin.com/jobs/view/123';

test('H2: a run that fails inside runs.start stops the job at once and frees the slot', async () => {
  const t = world({ failKinds: ['employer-check'] });
  const r = t.oc.start({ url: URL1 });
  await r.done;
  const job = t.oc.get(r.id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.steps.employer.status, 'stopped');
  assert.match(job.steps.employer.error, /sync failure/);
  assert.equal(t.oc.active(), null);
  assert.equal(t.oc.start({ url: URL1 }).ok, true);
});

test('H2: a run that ended inside runs.start without any notice is found by reading it again', async () => {
  const t = world();
  const orig = t.runs.start.bind(t.runs);
  t.runs.start = (kind, params) => { const out = orig(kind, params); t.list.at(-1).status = 'failed'; t.list.at(-1).error = 'quiet failure'; return out; };
  const r = t.oc.start({ url: URL1 });
  await r.done;
  assert.equal(t.oc.get(r.id).status, 'stopped');
  assert.match(t.oc.get(r.id).steps.employer.error, /quiet failure/);
});

test('H3: a fill retry of a sign in job opens the sign in window again, not a direct fill', async () => {
  const t = world();
  const id = t.seed({ patch: { viaLogin: true, loginRun: null, stopStep: 'fill' }, steps: { answers: { status: 'done' }, check: { status: 'done' }, fill: { status: 'stopped', error: 'window closed' } } });
  await t.oc.retry(id, 'fill').done;
  const w = t.find('apply-drive');
  assert.equal(w.params.loginWait, '1');
  assert.equal(t.oc.get(id).loginRun, w.id);
  assert.equal(t.oc.get(id).steps.draft.status, 'pending');
});

test('H3: a draft retry uses the open sign in window, else restarts the sign in', async () => {
  const t = world();
  t.add('apply-drive', { loginWait: '1' }, 'running');
  const win = t.list.at(-1);
  t.form(win.id);
  const id = t.seed({ patch: { viaLogin: true, loginRun: win.id }, steps: { draft: { status: 'stopped', error: 'x' }, answers: { status: 'pending' }, fill: { status: 'running', runId: win.id } } });
  await t.oc.retry(id, 'draft').done;
  assert.equal(t.find('apply-prefill').params.formRun, win.id);
  assert.equal(t.oc.get(id).steps.fill.status, 'running');
  const u = world();
  u.add('apply-drive', { loginWait: '1' }, 'failed');
  const dead = u.list.at(-1);
  const id2 = u.seed({ patch: { viaLogin: true, loginRun: dead.id }, steps: { draft: { status: 'stopped' }, answers: { status: 'pending' }, fill: { status: 'stopped', runId: dead.id } } });
  await u.oc.retry(id2, 'draft').done;
  assert.equal(u.find('apply-drive').params.loginWait, '1');
  assert.equal(u.find('apply-prefill').id, DRAFT);
});

test('H3: each sign in window gets its own draft; a window that ends clears loginRun and stops a running draft', async () => {
  const t = world();
  t.add('apply-drive', { loginWait: '1' }, 'running');
  const w1 = t.list.at(-1);
  t.form(w1.id);
  const id = t.seed({ patch: { status: 'running', viaLogin: true, loginRun: w1.id, stopStep: '' }, steps: { draft: { status: 'pending' }, answers: { status: 'pending' }, fill: { status: 'running', runId: w1.id } } });
  t.store.update(id, { status: 'running' });
  t.oc.tick(); t.oc.tick(); await settled();
  assert.equal(t.list.filter((r) => r.kind === 'apply-prefill' && r.params.formRun === w1.id).length, 1);
  const d1 = t.find('apply-prefill');
  assert.equal(t.oc.get(id).steps.draft.status, 'running');
  w1.params.oneClick = id;
  w1.status = 'failed'; w1.error = 'window closed';
  await t.oc.onSettled({ ...w1 }); await settled();
  const job = t.oc.get(id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.loginRun, null);
  assert.equal(job.steps.fill.status, 'stopped');
  assert.equal(job.steps.draft.status, 'stopped'); // not left running on a stopped job
  assert.ok(t.runs.cancelled.includes(d1.id));
  // a new window: its form is drafted again even though the first one was posted
  await t.oc.retry(id, 'fill').done;
  const w2 = t.find('apply-drive');
  t.form(w2.id);
  t.oc.tick(); await settled();
  assert.equal(t.list.filter((r) => r.kind === 'apply-prefill' && r.params.formRun === w2.id).length, 1);
});

test('H4: a restart during a save stops the step; a retry continues when the PDF exists, never applying twice', async () => {
  const t = world();
  const cv = t.add('pdf', { oneClick: 'x' }, 'done', { hasProposal: true, appliedLogId: 'applying' });
  const id = t.seed({ patch: { status: 'running', stopStep: '' }, steps: { cv: { status: 'done', runId: cv.id }, cvSave: { status: 'running', runId: cv.id }, cover: { status: 'pending' }, read: { status: 'pending' }, draft: { status: 'pending' }, answers: { status: 'pending' } } });
  t.oc.recover(); await settled();
  let job = t.oc.get(id);
  assert.equal(job.status, 'stopped');
  assert.equal(job.steps.cvSave.status, 'stopped');
  assert.match(job.steps.cvSave.error, /restarted/);
  writeFileSync(join(t.dataDir, 'career', 'output', 'cv-219-example.pdf'), '%PDF-1.4');
  await t.oc.retry(id, 'cvSave').done;
  job = t.oc.get(id);
  assert.equal(job.steps.cvSave.status, 'done');
  assert.equal(t.claims.length, 0);
  assert.equal(t.writes.length, 0);
  assert.equal(job.steps.cover.status, 'running'); // went on to the cover letter
});

test('H4: nothing was written, only a stale claim: the retry applies once', async () => {
  const t = world();
  const cv = t.add('pdf', { oneClick: 'x' }, 'done', { hasProposal: true, appliedLogId: 'applying' });
  const id = t.seed({ patch: { status: 'stopped', stopStep: 'cvSave' }, steps: { cv: { status: 'done', runId: cv.id }, cvSave: { status: 'stopped', runId: cv.id } } });
  await t.oc.retry(id, 'cvSave').done;
  assert.deepEqual(t.writes, [['saveCvPdf']]);
  assert.equal(t.oc.get(id).steps.cvSave.status, 'done');
});

test('H4: a save applied by hand on the run page (tracker row there) is not applied again', async () => {
  const t = world();
  writeFileSync(t.tracker, HEAD + `${row().trimEnd()} ${EMP} |\n`.replace(' | n |', ' | n').replace(/\| n (https)/, '| n | $1'));
  const score = t.add('evaluate', { oneClick: 'x' }, 'done', { hasProposal: true, appliedLogId: '2026-12-13-log' });
  t.files.set(`${score.id}/report.md`, '# Evaluation: Example Co - Backend Engineer\n\n**Score:** 4.3/5\n');
  const id = t.seed({ patch: { status: 'stopped', n: null, report: null, stopStep: 'save' }, steps: { score: { status: 'done', runId: score.id }, save: { status: 'stopped', runId: score.id } } });
  await t.oc.retry(id, 'save').done;
  assert.equal(t.claims.length, 0);
  assert.equal(t.oc.get(id).steps.save.status, 'done');
  assert.equal(t.oc.get(id).n, 214);
});

test('M2: stop during a write is recorded at once, and no later step starts', async () => {
  const t = world({ writeMs: 40 });
  const cv = t.add('pdf', { oneClick: 'x' }, 'running');
  const id = t.seed({ patch: { status: 'running', stopStep: '' }, steps: { cv: { status: 'running', runId: cv.id }, cover: { status: 'pending' } } });
  cv.params.oneClick = id; cv.status = 'done'; cv.hasProposal = true;
  const p = t.oc.onSettled({ ...cv });
  await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(t.oc.get(id).steps.cvSave.status, 'running');
  t.oc.stop(id);
  assert.equal(t.oc.get(id).status, 'stopped'); // at once, before the write ends
  await p;
  await settled();
  assert.equal(t.oc.get(id).status, 'stopped');
  assert.equal(t.find('cover'), undefined);
});

test('M2: stop cancels every running run of the job, also the one not linked yet', async () => {
  const t = world();
  const r = t.oc.start({ url: URL1 });
  await r.done;
  const emp = t.find('employer-check');
  t.oc.stop(r.id);
  assert.ok(t.runs.cancelled.includes(emp.id));
  await settled();
  assert.equal(t.oc.get(r.id).status, 'stopped');
});

test('L1: stopping at the low score gate does not mark the saved step stopped', async () => {
  const t = world();
  const id = t.seed({ patch: { status: 'waiting', gate: 'low', current: 'save', stopStep: '' }, steps: { score: { status: 'waiting' }, save: { status: 'done' } } });
  t.oc.stop(id);
  const job = t.oc.get(id);
  assert.equal(job.steps.save.status, 'done');
  assert.equal(job.steps.score.status, 'stopped');
  assert.equal(job.steps.cv.status, 'done');
});

test('M4: a row already past Evaluated stops the job after the employer check, and refuses a retry', async () => {
  const t = world();
  const r = t.oc.start({ url: URL1, n: 214 });
  await r.done;
  writeFileSync(t.tracker, HEAD + row('Applied').trimEnd().replace(/\|$/, '| |') + '\n');
  const emp = t.find('employer-check');
  t.files.set(`${emp.id}/employer.json`, JSON.stringify({ verdict: 'found', match: 'exact', employerUrl: EMP, live: 'open', near: [] }));
  Object.assign(emp, { status: 'done' });
  await t.oc.onSettled({ ...emp }); await settled();
  const job = t.oc.get(r.id);
  assert.equal(job.status, 'stopped');
  assert.match(job.reasonText, /already marked Applied/);
  assert.equal(job.steps.employer.status, 'done'); // L1
  assert.equal(t.find('pdf'), undefined);
  const s = world();
  const id = s.seed({ patch: { stopStep: 'fill' }, steps: { answers: { status: 'done' }, check: { status: 'done' }, fill: { status: 'stopped' } } });
  writeFileSync(s.tracker, HEAD + row('Applied').trimEnd().replace(/\|$/, '| |') + '\n');
  assert.match(s.oc.retry(id, 'fill').error, /already marked Applied/);
});

test('retry does the same start checks as start: not while another job is active or a window is open', async () => {
  const t = world();
  const id = t.seed({ patch: { stopStep: 'fill' }, steps: { answers: { status: 'done' }, check: { status: 'done' }, fill: { status: 'stopped' } } });
  const other = t.oc.start({ url: URL1 });
  assert.match(t.oc.retry(id, 'fill').error, /Another job is already running/);
  t.oc.stop(other.id);
  t.add('apply-drive', {}, 'running');
  t.store.update(other.id, { steps: { fill: { status: 'running', runId: t.list.at(-1).id } } });
  assert.match(t.oc.retry(id, 'fill').error, /window is still open/);
  assert.match(t.oc.start({ url: URL1 }).error, /window is still open/); // M6
});

test('M7: refill sends a filled job through the check again; recover settles a dead fill step', async () => {
  const t = world();
  const fill = t.add('apply-drive', {}, 'running');
  const id = t.seed({ patch: { status: 'filled', stopStep: '' }, steps: { answers: { status: 'done' }, check: { status: 'done' }, fill: { status: 'running', runId: fill.id } } });
  assert.match(t.oc.refill(id).error, /window is still open/);
  fill.status = 'cancelled';
  t.oc.recover();
  assert.equal(t.oc.get(id).steps.fill.status, 'done');
  assert.equal(t.oc.refill(id).ok, true);
  await settled();
  const job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'check');
  assert.equal(job.steps.fill.status, 'pending');
  assert.equal(t.list.filter((r) => r.kind === 'apply-drive').length, 1); // nothing started
  assert.equal(t.oc.refill(id).ok, false);
});
