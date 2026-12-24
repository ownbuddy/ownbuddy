// One click apply, Task 13: the login wait check in the orchestrator. Made-up data only; no browser, no process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOneClick } from '../src/run/one-click.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { loginFormReady } from '../src/run/one-click-login.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-oc13-'));
after(() => rmSync(base, { recursive: true, force: true }));
let nth = 0;
const DRIVE = '20261213-101600-aaaaaaaa';
const FORM = JSON.stringify({ ok: true, fields: [{ label: 'First name', type: 'text' }] });

function setup(form, patch = {}) {
  const dataDir = join(base, `t${nth++}`, 'data');
  const stateDir = join(dataDir, 'ui-state');
  mkdirSync(stateDir, { recursive: true });
  const files = new Map(form === null ? [] : [[`${DRIVE}/form.json`, form]]);
  const started = [];
  const runs = {
    start(kind, params) { started.push({ kind, params }); return { ok: true, run: { id: '20261213-101700-bbbbbbbb' } }; },
    readFile: (id, name) => files.get(`${id}/${name}`) ?? null,
    get: () => null, list: () => [], cancel: () => ({ ok: true }),
  };
  const store = createOneClickStore({ stateDir, now: () => new Date() });
  const job = store.create({ url: 'https://jobs.example.com/a/1', company: 'Example Co', title: 'Engineer', employerUrl: 'https://jobs.example.com/a/1', formUrl: 'https://jobs.example.com/a/1', n: 214, report: 219, score: 4.3, reasons: [], warnings: [], ask: '', nearest: [], loginRun: DRIVE, current: 'fill', gate: 'pass' });
  const j = store.update(job.id, { status: 'running', steps: { read: { status: 'done' }, fill: { status: 'running', runId: DRIVE } }, ...patch });
  const oc = createOneClick({ stateDir, dataDir, runs, runWriteSequence: async () => ({ ok: true }), appendLog: () => {}, wait: async () => {}, busyMs: 0 });
  return { oc, runs, started, job: j, files };
}
const settled = () => new Promise((r) => { setImmediate(() => setImmediate(r)); });

test('tick: form.json with fields starts the drafting run on the login run, once', async () => {
  const t = setup(FORM);
  t.oc.tick();
  t.oc.tick();
  await settled();
  const drafts = t.started.filter((s) => s.kind === 'apply-prefill');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].params.formRun, DRIVE);
  assert.equal(drafts[0].params.n, '214');
  const job = t.oc.get(t.job.id);
  assert.equal(job.steps.draft.status, 'running');
  assert.equal(job.steps.fill.status, 'running'); // the window stays open
  t.oc.tick();
  await settled();
  assert.equal(t.started.filter((s) => s.kind === 'apply-prefill').length, 1);
});

test('tick: no form.json, a form with no fields, or a block does nothing', async () => {
  for (const form of [null, JSON.stringify({ fields: [] }), JSON.stringify({ fields: [{ label: 'a' }], block: { code: 'login-wall' } }), 'not json']) {
    const t = setup(form);
    t.oc.tick();
    await settled();
    assert.equal(t.started.length, 0, String(form));
  }
});

test('loginFormReady: only for the running login window of a running job', () => {
  const runs = { readFile: () => FORM };
  const job = { id: 'x', loginRun: DRIVE, status: 'running', steps: { fill: { status: 'running', runId: DRIVE } } };
  assert.equal(loginFormReady(job, runs), true);
  assert.equal(loginFormReady({ ...job, loginRun: null }, runs), false);
  assert.equal(loginFormReady({ ...job, loginRun: '../x' }, runs), false);
  assert.equal(loginFormReady({ ...job, status: 'stopped' }, runs), false);
  assert.equal(loginFormReady({ ...job, steps: { fill: { status: 'stopped', runId: DRIVE } } }, runs), false);
  assert.equal(loginFormReady({ ...job, steps: { ...job.steps, draft: { status: 'running' } } }, runs), false);
});
