import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOneClickStore, MAX_JOB_BYTES } from '../src/data/one-click-store.mjs';
import { StateError } from '../src/state.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-oc-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(base, `s${n++}`, 'ui-state');
let tick = 0;
const clock = () => new Date(Date.UTC(2026, 11, 13, 10, 0, tick++));

test('create then get; files live only under one-click/ and no temp file stays', () => {
  const sd = fresh();
  const s = createOneClickStore({ stateDir: sd, now: clock });
  const job = s.create({ url: 'https://example.com/job/1' });
  assert.match(job.id, /^\d{8}-\d{6}-[0-9a-f]{8}$/);
  assert.equal(job.status, 'running');
  assert.equal(job.gate, 'pending');
  assert.deepEqual(s.get(job.id), job);
  assert.deepEqual(readdirSync(sd), ['one-click']);
  assert.deepEqual(readdirSync(join(sd, 'one-click')), [`${job.id}.json`]);
});

test('update is atomic, merges steps and keeps id and createdAt', () => {
  const s = createOneClickStore({ stateDir: fresh(), now: clock });
  const job = s.create({ url: 'https://example.com/a' });
  s.update(job.id, { steps: { employer: { status: 'running', runId: 'x' } } });
  const out = s.update(job.id, { id: 'evil', createdAt: 'no', score: 4.2, steps: { employer: { status: 'done' } } });
  assert.equal(out.id, job.id);
  assert.equal(out.createdAt, job.createdAt);
  assert.equal(out.score, 4.2);
  assert.deepEqual(out.steps.employer, { status: 'done', runId: 'x' });
  assert.notEqual(out.updatedAt, job.updatedAt);
  assert.deepEqual(s.get(job.id), out);
});

test('a bad id is refused; unknown or damaged jobs are not found', () => {
  const sd = fresh();
  const s = createOneClickStore({ stateDir: sd, now: clock });
  for (const bad of ['../x', 'abc', '', null, 5, '20261213-101500-ZZZZZZZZ']) {
    assert.throws(() => s.get(bad), StateError, String(bad));
    assert.throws(() => s.update(bad, {}), StateError, String(bad));
  }
  assert.equal(s.get('20261213-101500-ab12cd34'), null);
  assert.throws(() => s.update('20261213-101500-ab12cd34', {}), /Unknown job/);
  mkdirSync(join(sd, 'one-click'), { recursive: true });
  writeFileSync(join(sd, 'one-click', '20261213-101500-ab12cd34.json'), '{broken');
  assert.equal(s.get('20261213-101500-ab12cd34'), null);
});

test('list is newest first and ignores other files; active finds running or waiting', () => {
  const sd = fresh();
  const s = createOneClickStore({ stateDir: sd, now: () => new Date() });
  assert.deepEqual(s.list(), []);
  assert.equal(s.active(), null);
  const a = s.create({ url: 'https://example.com/a' });
  s.update(a.id, { status: 'done' });
  writeFileSync(join(sd, 'one-click', 'notes.txt'), 'x');
  assert.equal(s.active(), null);
  const b = s.create({ url: 'https://example.com/b' });
  assert.ok(s.list().length === 2);
  assert.equal(s.active().id, b.id);
  s.update(b.id, { status: 'waiting' });
  assert.equal(s.active().id, b.id);
  s.update(b.id, { status: 'skipped' });
  assert.equal(s.active(), null);
});

test('a job file over the size cap is refused and nothing is written', () => {
  const sd = fresh();
  const s = createOneClickStore({ stateDir: sd, now: clock });
  const job = s.create({ url: 'https://example.com/a' });
  assert.throws(() => s.update(job.id, { note: 'x'.repeat(MAX_JOB_BYTES) }), /too big/);
  assert.equal(s.get(job.id).note, undefined);
  assert.throws(() => s.create({ big: 'x'.repeat(MAX_JOB_BYTES) }), /too big/);
  assert.equal(readdirSync(join(sd, 'one-click')).length, 1);
});

test('reading never makes the folder', () => {
  const sd = fresh();
  const s = createOneClickStore({ stateDir: sd });
  s.list();
  s.get('20261213-101500-ab12cd34');
  assert.equal(existsSync(sd), false);
});
