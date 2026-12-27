import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { settle } from './after.mjs';
import { put, world, tree } from './helpers.mjs';
import { createPasteStore } from '../../ui/src/data/paste-store.mjs';
import { createPasteRun } from '../../ui/src/run/paste-run.mjs';
import { createPasteApply } from '../../ui/src/run/paste-apply.mjs';
import { createOneClickStore } from '../../ui/src/data/one-click-store.mjs';
import { createWatcher } from '../../ui/src/run/one-click-watch.mjs';
import { readScheduledStore } from '../../job-search/lib/scheduled/store.mjs';

const ID = '11111111-1111-4111-8111-111111111111';
const WHEN = '2026-01-02T03:04:05.000Z';

function setup(t, today, coming) {
  const w = world(t, {});
  const fresh = join(w.base, 'new');
  fs.mkdirSync(fresh);
  if (today !== undefined) put(w.data, 'ui-state/settings.json', today);
  if (coming !== undefined) put(fresh, 'ui-state/settings.json', coming);
  const settings = () => JSON.parse(fs.readFileSync(join(fresh, 'ui-state/settings.json'), 'utf8'));
  return { ...w, fresh, settings, run: () => settle(fs, w.data, fresh) };
}

test('the backup’s settings, with today’s backup wishes', (t) => {
  const w = setup(t, '{"backup":{"weekly":true},"ai":"today"}', '{"backup":{"weekly":false},"ai":"then"}');
  w.run();
  assert.deepEqual(w.settings(), { ai: 'then', backup: { weekly: true } });
});

test('today’s settings unreadable or without backup wishes: the backup’s without them', (t) => {
  for (const today of ['{ broken', '{}', undefined]) {
    const w = setup(t, today, '{"backup":{"weekly":true},"ai":"then"}');
    w.run();
    assert.deepEqual(w.settings(), { ai: 'then' });
  }
});

test('no settings in the backup: only today’s backup wishes are written', (t) => {
  const w = setup(t, '{"backup":{"weekly":true},"ai":"today"}');
  w.run();
  assert.deepEqual(w.settings(), { backup: { weekly: true } });
});

test('a list of pasted jobs that was being read or applied starts nothing', async (t) => {
  const w = setup(t);
  const stateDir = join(w.fresh, 'ui-state');
  const store = createPasteStore({ stateDir });
  const item = (i, more) => ({ i, title: 't', company: 'c', url: 'https://example.com/j', link: 'pending', linkRun: '', score: 'pending', scoreRun: '', apply: null, selected: false, ...more });
  const reading = store.create({ items: [item(0, { link: 'running', linkRun: 'x' }), item(1), item(2, { link: 'found' }), item(3, { link: 'found', score: 'running' })] });
  const applying = store.create({ status: 'applying', items: [item(0, { link: 'found', score: 'done', value: 4.5, apply: { status: 'queued' } })] });
  w.run();
  const started = [];
  const runs = { start: (...a) => { started.push(a); return { ok: false }; }, get: () => null, list: () => [], readFile: () => null };
  const pasteRun = createPasteRun({ stateDir, dataDir: w.fresh, runs });
  pasteRun.tick();
  await createPasteApply({ pasteRun, deps: {}, oneClick: { get: () => null, list: () => [], active: () => null, start: (...a) => started.push(a) } }).tick();
  assert.deepEqual(started, []);
  assert.equal(store.get(reading.id).status, 'review');
  assert.deepEqual(store.get(reading.id).items.map((i) => [i.link, i.score]), [['missing', 'pending'], ['missing', 'pending'], ['found', 'failed'], ['found', 'failed']]);
  assert.equal(store.get(applying.id).status, 'done');
  assert.equal(store.get(applying.id).items[0].apply.status, 'skipped');
});

test('a one click job that was running is stopped before the app looks at it', (t) => {
  const w = setup(t);
  const store = createOneClickStore({ stateDir: join(w.fresh, 'ui-state') });
  const job = store.create({ url: 'https://example.com/j' });
  store.update(job.id, { steps: { fetch: { status: 'done' }, score: { status: 'running', runId: 'x' } } });
  w.run();
  const posted = [];
  const watch = createWatcher({ store, runs: { get: () => ({ status: 'done' }), readFile: () => null }, post: (...a) => posted.push(a), onSettled: (...a) => posted.push(a), setSteps: (...a) => posted.push(a), rowOfJob: () => null });
  watch.recover();
  watch.tick();
  assert.deepEqual(posted, []);
  const now = store.get(job.id);
  assert.deepEqual([now.status, now.stopStep, now.steps.score.status], ['stopped', 'score', 'stopped']);
});

test('saved searches come back paused with nothing queued', (t) => {
  const w = setup(t);
  const job = { id: ID, name: 'n', status: 'active', startAt: WHEN, createdAt: WHEN, updatedAt: WHEN, nextRunAt: WHEN };
  const file = join(w.fresh, 'career/data/scheduled-jobs.json');
  put(w.fresh, 'career/data/scheduled-jobs.json', JSON.stringify({ jobs: [job], runs: [{ id: ID, jobId: ID, state: 'running', at: WHEN }], queue: [{ id: ID, jobId: ID, queuedAt: WHEN }] }));
  w.run();
  const store = readScheduledStore(file);
  assert.deepEqual([store.jobs[0].status, store.runs[0].state, store.queue], ['paused', 'cancelled', []]);
});

test('files that are not what they should be are left alone, and a link is never written through', (t) => {
  const w = setup(t, '{"backup":{"weekly":true}}');
  put(w.fresh, 'ui-state/paste/a.json', '{ broken');
  put(w.fresh, 'ui-state/one-click/a.json', '[1]');
  const away = join(w.base, 'away');
  put(away, 'data/scheduled-jobs.json', '{"jobs":[{"status":"active"}]}');
  fs.symlinkSync(away, join(w.fresh, 'career'));
  const before = tree(away);
  w.run();
  assert.deepEqual(tree(away), before);
  assert.equal(fs.readFileSync(join(w.fresh, 'ui-state/paste/a.json'), 'utf8'), '{ broken');
});
