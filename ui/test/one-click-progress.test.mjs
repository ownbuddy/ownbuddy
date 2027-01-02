// The "What is happening now" card and the local times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { progressCard, doingText, usualMs } from '../src/pages/one-click-progress.mjs';
import { durationText, localTime } from '../src/time.mjs';
import { render as runPage } from '../src/pages/career-run.mjs';

const RUN = '20261213-101500-ab12cd34';
const NOW = Date.parse('2026-12-13T10:20:00.000Z');
const at = (msAgo) => new Date(NOW - msAgo).toISOString();
const job = { steps: { employer: { status: 'done' }, fetch: { status: 'done' }, score: { status: 'running', runId: RUN } } };
const step = { index: 1, total: 7, title: 'Score it' };
const ctx = (run, events = [], list = []) => ({ runs: { get: () => run, events: () => events, list: () => list } });
const card = (c, j = job, s = step) => String(progressCard(c, j, s, NOW).__html ?? progressCard(c, j, s, NOW));

test('shows the step, the steps left, the time and what it did last', () => {
  const h = card(ctx({ kind: 'evaluate', status: 'running', cli: 'claude', startedAt: at(165000), lastActivityAt: at(3000) }, [{ type: 'step', label: 'Using Read: /x/data/career/cv.md' }]));
  assert.match(h, /Step 2 of 7: Score it\./);
  assert.match(h, /5 more after this/);
  assert.match(h, /Running for 2 minutes 45 seconds/);
  assert.match(h, /Last thing it did: Reading your CV/);
  assert.match(h, /Last sign of life: 3 seconds ago/);
  assert.match(h, new RegExp(`/career/runs/${RUN}`));
  assert.doesNotMatch(h, /\/x\/data|stuck/);
});

test('says so when it goes quiet, and what to do when it may be stuck', () => {
  const run = (ago) => ({ kind: 'evaluate', status: 'running', cli: 'claude', startedAt: at(900000), lastActivityAt: at(ago) });
  assert.match(card(ctx(run(180000))), /Quiet for 3 minutes/);
  assert.match(card(ctx(run(360000))), /may be stuck\. Press Stop/);
});

test('a queued run says it waits; nothing running gives no card; a broken run record still shows the step', () => {
  assert.match(card(ctx({ status: 'queued', cli: null })), /Waiting for another Claude run/);
  assert.equal(progressCard(ctx(null), { steps: {} }, { index: -1, total: 7 }, NOW), '');
  assert.match(card({ runs: { get() { throw new Error('x'); } } }), /Step 2 of 7/);
});

test('plain words for what it does, never a file name', () => {
  const say = (label) => doingText([{ type: 'step', label }]);
  assert.equal(say('Using Read: /a/modes/_custom.md'), 'Reading your rules');
  assert.equal(say('Using Read: /a/modes/_profile.md'), 'Reading your preferences');
  assert.equal(say('Using Read: /a/modes/oferta.md'), 'Reading the instructions for this step');
  assert.equal(say('Using Grep: secret-name.txt'), 'Looking through the job search files');
  assert.equal(doingText([{ type: 'step', label: 'x' }, { type: 'text', text: 'y' }]), 'Writing the result');
  assert.equal(doingText([{ type: 'step', label: 'x' }, { type: 'writing' }]), 'Writing the result'); // before the whole text is there
  assert.equal(doingText([{ type: 'writing' }, { type: 'text', text: 'y' }, { type: 'step', label: 'Using Read: cv.md' }]), 'Reading your CV');
  assert.equal(doingText([]), '');
});

test('the usual time needs 3 finished runs of the same kind, done by the same program', () => {
  const r = (m, kind = 'evaluate', cli = 'claude') => ({ kind, cli, status: 'done', startedAt: at(m * 60000), endedAt: at(0) });
  assert.equal(usualMs([r(2), r(4)], r(1)), null);
  assert.equal(usualMs([r(2), r(4), r(6), r(50, 'pdf')], r(1)), 240000);
  const fetched = [0.005, 0.015, 0.009].map((m) => r(m, 'evaluate', 'node')); // the download of the posting is an evaluate run too
  assert.equal(usualMs([...fetched, r(2), r(4)], r(1)), null);
  assert.equal(usualMs([...fetched, r(2), r(3), r(4)], r(1)), 180000);
  const scoring = { kind: 'evaluate', cli: 'claude', status: 'running', startedAt: at(135000), lastActivityAt: at(0) };
  assert.match(card(ctx(scoring, [], [...fetched, r(2), r(3), r(4)])), /Running for 2 minutes 15 seconds\. This step usually takes about 3 minutes\./);
  assert.match(card(ctx(scoring, [], fetched)), /Several minutes is normal here/);
  assert.match(card(ctx({ ...scoring, cli: 'node' }, [], fetched)), /This step usually takes a few seconds\./);
});

test('times are shown in the time of this computer', () => {
  const run = (tz) => spawnSync(process.execPath, ['--input-type=module', '-e', `const { localTime } = await import(${JSON.stringify(new URL('../src/time.mjs', import.meta.url).href)}); console.log(localTime('2026-12-13T17:21:58.281Z'))`], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }).stdout.trim();
  assert.equal(run('Europe/Berlin'), '2026-12-13 18:21');
  assert.equal(run('UTC'), '2026-12-13 17:21');
  assert.equal(localTime('2026-12-13 10:00'), '2026-12-13 10:00');
  assert.equal(localTime(null), '');
  assert.equal(durationText(1000), '1 second');
  assert.equal(durationText(3660000), '1 hour 1 minute');
});

test('a saving step says what it saves, never the old clock of the run before it', () => {
  const old = { id: '20261213-182702-8d1eaa75', kind: 'pdf', cli: 'claude', status: 'done', startedAt: '2026-12-13T17:27:00.000Z', lastActivityAt: '2026-12-13T17:28:00.000Z' };
  const s = card(ctx(old), { steps: { cv: { status: 'done', runId: old.id }, cvSave: { status: 'running', runId: old.id } } });
  assert.match(s, /Making the CV PDF and checking it/);
  assert.doesNotMatch(s, /Running for|may be stuck/);
});

test('the page of the task says when the result is being written, and only while it is', async () => {
  const page = async (status, events) => {
    const run = { id: RUN, kind: 'evaluate', label: 'Score a job', status, cli: 'claude', startedAt: at(60000), endedAt: status === 'done' ? at(0) : null };
    const p = await runPage({ params: { runId: RUN }, dataDir: '/x', csrf: 'c', query: new URLSearchParams(), runs: { get: () => run, list: () => [run], events: () => events, files: () => [], readFile: () => '', proposal: () => null } });
    return String(p.body.__html ?? p.body);
  };
  const read = { type: 'step', label: 'Using Read: /a/modes/oferta.md' };
  assert.match(await page('running', [read, { type: 'writing' }]), /<li>Reading the instructions for this step<\/li><li>Writing the result<\/li>/);
  assert.match(await page('running', [{ type: 'writing' }]), /<h2>Steps<\/h2>.*Writing the result/s);
  assert.doesNotMatch(await page('running', [{ type: 'writing' }, { type: 'text', text: 'y' }, read]), /Writing the result/);
  assert.doesNotMatch(await page('done', [read, { type: 'writing' }, { type: 'text', text: 'y' }]), /Writing the result/);
});
