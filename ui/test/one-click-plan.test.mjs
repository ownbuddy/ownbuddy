import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextMove, scoreOf, reasonsOf, isUnnamedEmployer } from '../src/run/one-click-plan.mjs';

const job = (o = {}) => ({
  id: '20261213-101500-ab12cd34', url: 'https://www.linkedin.com/jobs/view/1', company: 'Acme', title: 'Dev',
  employerUrl: 'https://jobs.ashbyhq.com/acme/9f', n: 214, gate: 'pending', status: 'running',
  steps: { score: { runId: 'rs' }, cv: { runId: 'rc' }, cover: { runId: 'rv' }, draft: { runId: 'rd' } }, ...o,
});
const runDone = (step, o = {}) => ({ type: 'run-done', step, status: 'done', runId: 'r1', ...o });
const writeDone = (step, o = {}) => ({ type: 'write-done', step, status: 'done', ...o });
const REPORT = '# Report\n\n**Score:** 3.4/5\n\n## Verdict (lead)\n\nNot a fit.\n\n## Red flags\n\n- Needs **fluent** German\n- Salary below minimum\n- Third\n- Fourth\n';

test('start asks the employer check first, with oneClick and step', () => {
  const m = nextMove(job({ n: undefined }), { type: 'start' });
  assert.equal(m.start.kind, 'employer-check');
  assert.deepEqual(m.start.params, { oneClick: job().id, step: 'employer', url: job().url, company: 'Acme', title: 'Dev' });
});

test('employer verdicts', () => {
  const j = job();
  const url = 'https://x.example/job';
  for (const result of [{ verdict: 'employer_url', employerUrl: url }, { verdict: 'found', match: 'exact', employerUrl: url }, { verdict: 'found', match: 'origin', employerUrl: url }]) {
    const m = nextMove(j, runDone('employer', { result }));
    assert.equal(m.start.kind, 'evaluate');
    assert.equal(m.start.params.url, url);
  }
  assert.equal(nextMove(j, runDone('employer', { result: { verdict: 'found', match: 'near', employerUrl: url } })).wait, 'same-job');
  assert.match(nextMove(j, runDone('employer', { result: { live: 'closed', verdict: 'found', match: 'exact', employerUrl: url } })).stop, /closed/);
  assert.equal(nextMove(j, runDone('employer', { result: { verdict: 'unidentified' } })).ask, 'company-title');
  for (const verdict of ['no_board', 'board_without_role']) {
    const m = nextMove(j, runDone('employer', { result: { verdict, nearest: [{ title: 'A' }] } }));
    assert.match(m.stop, /could not be found/);
    assert.equal(m.nearest.length, 1);
  }
});

test('same: yes goes on, no stops', () => {
  assert.equal(nextMove(job(), { type: 'same', yes: true, employerUrl: 'https://e.example/1' }).start.params.url, 'https://e.example/1');
  assert.ok(nextMove(job(), { type: 'same', yes: false }).stop);
});

test('fetch: closed, miss, ok', () => {
  assert.match(nextMove(job(), runDone('fetch', { status: 'failed', result: { exitCode: 3 } })).stop, /closed/);
  assert.equal(nextMove(job(), runDone('fetch', { status: 'failed', result: { miss: true } })).ask, 'posting');
  assert.equal(nextMove(job(), runDone('fetch')).wait, 'chained');
  const m = nextMove(job(), { type: 'retry', step: 'fetch', posting: 'pasted text' });
  assert.equal(m.start.params.posting, 'pasted text');
});

test('score: no report stops with the message, a report is saved', () => {
  assert.equal(nextMove(job(), runDone('score', { result: { report: false }, message: 'No fit data' })).stop, 'No fit data');
  assert.deepEqual(nextMove(job(), runDone('score')).write, { runId: 'rs', step: 'save' });
});

test('gate: below 4.0 waits with reasons; at 4.0 goes on', () => {
  const low = nextMove(job({ n: undefined }), writeDone('save', { n: 214, markdown: REPORT }));
  assert.equal(low.wait, 'low-score');
  assert.equal(low.score, 3.4);
  assert.deepEqual(low.reasons, ['Needs fluent German', 'Salary below minimum', 'Third']);
  const ok = nextMove(job(), writeDone('save', { markdown: REPORT.replace('3.4', '4.0') }));
  assert.equal(ok.start.kind, 'pdf');
  assert.equal(ok.start.params.n, '214');
});

test('gate: anyway goes on, skip ends and leaves the row', () => {
  assert.equal(nextMove(job({ gate: 'low', score: 3.4 }), { type: 'anyway' }).start.kind, 'pdf');
  assert.deepEqual(nextMove(job({ gate: 'low' }), { type: 'skip' }), { done: 'skipped' });
  assert.deepEqual(nextMove(job({ status: 'skipped' }), runDone('cv')), { wait: 'job is skipped' });
});

test('gate: no saved row stops', () => {
  assert.match(nextMove(job({ n: undefined }), writeDone('save', { markdown: 'x' })).wait ?? nextMove(job({ n: undefined }), { type: 'anyway' }).stop, /./);
  assert.ok(nextMove(job({ n: undefined, gate: 'low' }), { type: 'anyway' }).stop);
});

test('continue from a tracker row: the employer check first when there is no employer link, then the gate', () => {
  const steps = { save: { status: 'done' } };
  assert.equal(nextMove(job({ employerUrl: '', score: 4.3, steps }), { type: 'start' }).start.kind, 'employer-check');
  const found = nextMove(job({ employerUrl: '', score: 4.3, steps }), runDone('employer', { result: { verdict: 'found', match: 'exact', employerUrl: 'https://e.example/j' } }));
  assert.equal(found.start.kind, 'pdf');
  assert.equal(nextMove(job({ score: 4.3, steps }), { type: 'start' }).start.kind, 'pdf');
  assert.equal(nextMove(job({ score: 3.4, steps }), { type: 'start' }).wait, 'low-score');
});

test('cv then cover then read', () => {
  assert.deepEqual(nextMove(job(), runDone('cv')).write, { runId: 'rc', step: 'cvSave' });
  const c = nextMove(job(), writeDone('cvSave'));
  assert.equal(c.start.kind, 'cover');
  assert.equal(c.start.params.auto, '1');
  assert.deepEqual(nextMove(job(), runDone('cover')).write, { runId: 'rv', step: 'coverSave' });
  assert.equal(nextMove(job(), writeDone('coverSave')).start.kind, 'apply-read');
});

test('cover is skipped for an unnamed employer or COVER: skip', () => {
  for (const company of ['', 'Confidential', 'Our client in Berlin', 'Acme Recruitment agency']) {
    const m = nextMove(job({ company }), writeDone('cvSave'));
    assert.equal(m.start.kind, 'apply-read');
    assert.ok(m.skipped.cover);
  }
  const m = nextMove(job(), runDone('cover', { result: { skip: 'no angle' } }));
  assert.equal(m.start.kind, 'apply-read');
  assert.equal(m.skipped.cover, 'no angle');
  assert.equal(isUnnamedEmployer('Acme'), false);
});

test('read: clean form goes to the draft; blocks', () => {
  assert.equal(nextMove(job(), runDone('read', { result: {} })).start.kind, 'apply-prefill');
  const login = nextMove(job(), runDone('read', { result: { block: { code: 'login-wall', message: 'Sign in' } } }));
  assert.equal(login.wait, 'login');
  assert.equal(nextMove(job(), runDone('read', { result: { block: { code: 'bot-challenge' } } })).wait, 'login');
  assert.match(nextMove(job(), runDone('read', { result: { block: { code: 'expired' } } })).stop, /closed/);
  for (const code of ['workday', 'listing-page', 'no-form']) {
    const m = nextMove(job(), runDone('read', { result: { block: { code, message: 'Use the form link' } } }));
    assert.equal(m.stop, 'Use the form link');
    assert.equal(m.ask, 'form-url');
  }
});

test('draft, answers, fill, submitted', () => {
  assert.deepEqual(nextMove(job(), runDone('draft')).write, { runId: 'rd', step: 'answers' });
  assert.deepEqual(nextMove(job(), writeDone('answers')), { wait: 'check' }); // nothing starts the fill but approve
  assert.deepEqual(nextMove(job(), { type: 'fill-result' }), { done: 'filled' });
  assert.deepEqual(nextMove(job(), runDone('fill')), { done: 'filled' });
  assert.deepEqual(nextMove(job({ status: 'filled' }), { type: 'submitted' }), { done: 'done' });
});

test('login wait: drive with loginWait, prefill from the drive run, then wait for the helper', () => {
  assert.equal(nextMove(job(), { type: 'login' }).start.params.loginWait, '1');
  const p = nextMove(job(), { type: 'login-ready', runId: 'drv1' });
  assert.equal(p.start.kind, 'apply-prefill');
  assert.equal(p.start.params.formRun, 'drv1');
  assert.equal(nextMove(job({ loginRun: 'drv1' }), writeDone('answers')).wait, 'check');
});

test('approve is the only event that starts the fill; the mode decides how', () => {
  const run = nextMove(job(), { type: 'approve', mode: 'run', host: 'jobs.example.com', noCover: true });
  assert.equal(run.start.kind, 'apply-drive');
  assert.equal(run.start.params.expectHost, 'jobs.example.com');
  assert.equal(run.start.params.noCover, '1');
  assert.equal(nextMove(job(), { type: 'approve', mode: 'window' }).wait, 'filling');
  assert.equal(nextMove(job(), { type: 'approve', mode: 'login' }).start.params.loginWait, '1');
});

test('retry fill goes back to the check, or to a new sign in; draft retry follows the window', () => {
  assert.deepEqual(nextMove(job({ status: 'stopped' }), { type: 'retry', step: 'fill' }), { wait: 'check' });
  assert.equal(nextMove(job({ status: 'stopped', loginRun: 'drv1' }), { type: 'retry', step: 'fill' }).start.params.loginWait, '1');
  assert.equal(nextMove(job({ status: 'stopped', viaLogin: true }), { type: 'retry', step: 'fill' }).start.params.loginWait, '1');
  assert.equal(nextMove(job({ viaLogin: true, loginRun: 'drv1' }), { type: 'retry', step: 'draft', loginOpen: true }).start.params.formRun, 'drv1');
  assert.equal(nextMove(job({ viaLogin: true }), { type: 'retry', step: 'draft', loginOpen: false }).start.params.loginWait, '1');
});

test('failures stop with a reason; interrupted says restart; every step retries', () => {
  assert.equal(nextMove(job(), runDone('cv', { status: 'failed', message: 'took too long' })).stop, 'took too long');
  assert.match(nextMove(job(), runDone('cv', { status: 'failed' })).stop, /CV run failed/);
  assert.match(nextMove(job(), runDone('fill', { status: 'interrupted' })).stop, /restarted/);
  assert.match(nextMove(job(), writeDone('cvSave', { status: 'failed', message: 'Another change is running' })).stop, /Another/);
  const kinds = { employer: 'employer-check', fetch: 'evaluate', score: 'evaluate', cv: 'pdf', cover: 'cover', read: 'apply-read', draft: 'apply-prefill' };
  for (const [step, kind] of Object.entries(kinds)) assert.equal(nextMove(job({ status: 'stopped' }), { type: 'retry', step }).start.kind, kind, step);
  for (const [step, from] of [['save', 'score'], ['cvSave', 'cv'], ['coverSave', 'cover'], ['answers', 'draft']]) {
    assert.equal(nextMove(job({ status: 'stopped' }), { type: 'retry', step }).write.runId, job().steps[from].runId, step);
  }
  assert.ok(nextMove(job(), { type: 'retry', step: 'nope' }).stop);
  assert.ok(nextMove(job(), { type: 'stop' }).stop);
});

test('retry of employer takes a new link, company and title', () => {
  const m = nextMove(job(), { type: 'retry', step: 'employer', url: 'https://e.example/j', company: 'Beta', title: 'QA' });
  assert.equal(m.start.params.url, 'https://e.example/j');
  assert.equal(m.start.params.company, 'Beta');
});

test('scoreOf and reasonsOf are safe on junk', () => {
  assert.equal(scoreOf(REPORT), 3.4);
  assert.equal(scoreOf(null), null);
  assert.deepEqual(reasonsOf(undefined), []);
  assert.deepEqual(reasonsOf('# x\n\n## Verdict (lead)\n\nGo for it.\n'), ['Go for it.']);
});

test('the module starts no process', () => {
  const src = readFileSync(new URL('../src/run/one-click-plan.mjs', import.meta.url), 'utf8');
  assert.ok(!/child_process|node:fs|spawn|exec\(/.test(src));
});
