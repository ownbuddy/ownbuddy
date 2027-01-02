import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { join } from 'node:path';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { render } from '../src/pages/career-one-click.mjs';

const RUN = '20261213-101500-ab12cd34';
const st = (status, extra = {}) => ({ status, ...extra });

// Renders the page for a made-up job; returns the HTML text.
async function page(patch, { runs, files } = {}) {
  const temp = makeTemp();
  try {
    if (files) writeFiles(temp.dataDir, files);
    const store = createOneClickStore({ stateDir: join(temp.dataDir, 'ui-state') });
    const job = store.create({ url: 'https://example.com/jobs/1', company: 'Acme Example', title: 'Backend Engineer', n: 214, report: 219 });
    const saved = patch ? store.update(job.id, patch) : job;
    const out = await render({ dataDir: temp.dataDir, params: { id: saved.id }, csrf: 'tok', runs });
    return String(out.body.__html ?? out.body);
  } finally { temp.cleanup(); }
}

test('running: progress list, refresh every 3 seconds, Stop, no Submit claim', async () => {
  const h = await page({ steps: { employer: st('done', { note: 'Found at the employer (exact title)' }), fetch: st('running') } });
  assert.match(h, /http-equiv="refresh" content="3"/);
  assert.match(h, /Read the posting/);
  assert.match(h, /Found at the employer \(exact title\)/);
  assert.match(h, /one-click-stop/);
  assert.match(h, /Acme Example/);
  assert.match(h, /href="\/career\/apply-helper"/);
  assert.doesNotMatch(h, /I submitted it/);
});

test('low score: stopped with reasons, Apply anyway and Skip, no refresh', async () => {
  const h = await page({ status: 'waiting', gate: 'low', score: 3.4, reasons: ['Needs fluent German', '<b>x</b>'], steps: { score: st('done'), save: st('done') } });
  assert.match(h, /3\.4 out of 5/);
  assert.match(h, /Below 4\.0/);
  assert.match(h, /Needs fluent German/);
  assert.match(h, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(h, /one-click-anyway/);
  assert.match(h, /one-click-skip/);
  assert.doesNotMatch(h, /http-equiv="refresh"/);
});

test('stopped with retry: plain reason (escaped), retry form with the stopped step, run link', async () => {
  const h = await page({ status: 'stopped', steps: { cv: st('stopped', { runId: RUN, error: 'The run took <i>too long</i>.' }) } });
  assert.match(h, /The run took &lt;i&gt;too long&lt;\/i&gt;/);
  assert.match(h, /one-click-retry/);
  assert.match(h, /name="step" value="cv"/);
  assert.match(h, /Try this step again/);
  assert.match(h, new RegExp(`/career/runs/${RUN}`));
  assert.doesNotMatch(h, /http-equiv="refresh"/);
});

test('stopped on the posting: shows a paste box', async () => {
  const h = await page({ status: 'stopped', ask: 'posting', steps: { fetch: st('stopped', { error: 'Could not read it.' }) } });
  assert.match(h, /name="posting"/);
  assert.match(h, /name="step" value="fetch"/);
});

test('same job question has Yes and No buttons', async () => {
  const h = await page({ status: 'waiting', ask: 'same', sameTitle: 'Senior Engineer', employerUrl: 'https://example.com/careers/9', steps: { employer: st('waiting') } });
  assert.match(h, /Yes, same job/);
  assert.match(h, /one-click-same/);
  assert.match(h, /Senior Engineer/);
  assert.doesNotMatch(h, /http-equiv="refresh"/);
});

test('cover skipped: shows the reason, step is skipped', async () => {
  const h = await page({ steps: { cover: st('skipped', { note: 'The employer is not named, so no cover letter.' }), read: st('running') } });
  assert.match(h, /The employer is not named, so no cover letter\./);
  assert.match(h, /Skipped/);
});

test('filled: check the window, list of empty questions, I submitted it, slow refresh', async () => {
  const runs = { readFile: (id, name) => (id === RUN && name === 'result.json' ? JSON.stringify({ steps: [{ missing: ['Salary expectation', 'Upload: Portfolio <x>'] }], notes: [] }) : null) };
  const h = await page({ steps: { fill: st('running', { runId: RUN }) } }, { runs });
  assert.match(h, /Check the form in the open window, then click Submit yourself/);
  assert.match(h, /Salary expectation/);
  assert.match(h, /Portfolio &lt;x&gt;/);
  assert.match(h, /I submitted it/);
  assert.match(h, /name="status" value="Applied"/);
  assert.match(h, /value="\/career\/one-click\/\d{8}-/);
  assert.match(h, /http-equiv="refresh" content="10"/);
});

test('done: marked Applied, no refresh, no submit button; PDF links when files exist', async () => {
  const files = { 'career/output/219-acme-cv.pdf': '%PDF', 'career/output/219-acme-cover.pdf': '%PDF' };
  const h = await page({ status: 'done', steps: { save: st('done'), cv: st('done'), cvSave: st('done'), cover: st('done'), coverSave: st('done') } }, { files });
  assert.match(h, /Marked as Applied/);
  assert.match(h, /\/career\/applications\/214\/pdf\/cv/);
  assert.match(h, /\/career\/applications\/214\/pdf\/cover/);
  assert.match(h, /Saved report 219 and tracker row #214/);
  assert.doesNotMatch(h, /I submitted it/);
  assert.doesNotMatch(h, /http-equiv="refresh"/);
});

test('unknown job and missing fields do not throw', async () => {
  const out = await render({ dataDir: makeTemp().dataDir, params: { id: 'nope' }, csrf: 't' });
  assert.match(String(out.body.__html ?? out.body), /not known/);
  const h = await page(null);
  assert.match(h, /Read the posting/);
});

test('labels: a low score job that waits for you says Waiting for you, not Stopped', async () => {
  const h = await page({ status: 'waiting', gate: 'low', score: 3.4, steps: { score: st('waiting') } });
  assert.match(h, /Waiting for you<\/span> <strong>Score it: 3\.4 out of 5/);
  assert.doesNotMatch(h, /Stopped/);
  assert.match(h, /one-click-skip/);
});

test('labels: after Skip no step still says Waiting for you', async () => {
  const h = await page({ status: 'skipped', gate: 'skipped', score: 3.4, steps: { fetch: st('done'), score: st('waiting') } });
  assert.doesNotMatch(h, /Waiting for you/);
  assert.match(h, /Skipped<\/span> <strong>Score it/);
  assert.doesNotMatch(h, /one-click-skip/);
});

const aheadRuns = (status) => ({ get: (id) => (id === RUN ? { id, status } : null) });
const AHEAD = { ahead: { runId: RUN, report: 219 } };

test('the letter written ahead: Running, then Written, and a way to stop it when the CV stopped first', async () => {
  const cvRuns = { status: 'running', ...AHEAD, steps: { cv: st('running') } };
  assert.match(await page(cvRuns, { runs: aheadRuns('running') }), /Written at the same time as the CV\./);
  assert.match(await page(cvRuns, { runs: aheadRuns('done') }), />Written<[^]*It is checked and saved after the CV\./);
  const stopped = await page({ status: 'stopped', ...AHEAD, steps: { cv: st('stopped', { error: 'No luck.' }) } }, { runs: aheadRuns('running') });
  assert.match(stopped, new RegExp(`Still being written[^]*href="/career/runs/${RUN}">Open it to stop it`));
  assert.match(stopped, /http-equiv="refresh" content="3"/);
});

test('a site that wants a sign in is never called Claude being signed out; a Claude step still is', async () => {
  const wall = await page({ status: 'waiting', ask: 'login', steps: { read: st('waiting', { message: 'The site asks you to sign in first.' }) } });
  assert.doesNotMatch(wall, /Claude is not signed in|signin-start/);
  assert.match(wall, /Open the form so I can sign in/);
  const open = await page({ status: 'running', loginRun: RUN, viaLogin: true, steps: { read: st('done'), fill: st('running', { runId: RUN }) } });
  assert.match(open, /Sign in yourself in the window that opened/);
  const claude = await page({ status: 'stopped', steps: { cv: st('stopped', { error: 'Not logged in. Please run /login' }) } });
  assert.match(claude, /Claude is not signed in/);
});
