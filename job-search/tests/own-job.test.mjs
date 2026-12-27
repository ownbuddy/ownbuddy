// tests/own-job.test.mjs — the mark and the hold of the jobs that run by themselves (lib/own-job.mjs), and the three jobs
// that use it. Made-up data in temp folders only. fetch is replaced in every job run, so nothing reaches the network,
// and alerts are off.
// Run:  node --test tests/own-job.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { listTree } from '../lib/walk-tree.mjs';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { beginJob, dataFolder } from '../lib/own-job.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// A made-up data folder, gone when the test ends.
function made(t, { uiState = true, hold = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'own-job-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = join(base, 'data');
  const career = join(data, 'career');
  mkdirSync(join(career, 'data'), { recursive: true });
  if (uiState) mkdirSync(join(data, 'ui-state'));
  if (hold) { mkdirSync(join(data, '.restore')); writeFileSync(join(data, '.restore', 'hold'), ''); }
  const jobs = join(data, 'ui-state', 'jobs');
  return { base, data, career, jobs, mark: (id) => JSON.parse(readFileSync(join(jobs, `${id}.json`), 'utf8')) };
}
const fakeProc = (pid = 4242) => Object.assign(new EventEmitter(), { pid, kill: () => true });
const begin = (d, o = {}) => beginJob('workable-watch', { env: { OWNBUDDY_DATA_DIR: d.data }, proc: fakeProc(), ...o });

test('the data folder: OWNBUDDY_DATA_DIR, else above an outside career folder that has ui-state, else data beside job-search', (t) => {
  const d = made(t);
  const usual = join(ROOT, '..', 'data');
  assert.equal(dataFolder({ OWNBUDDY_DATA_DIR: join(d.base, 'a'), JOB_SEARCH_DATA_DIR: d.career }), join(d.base, 'a'));
  assert.equal(dataFolder({ JOB_SEARCH_DATA_DIR: d.career }), d.data);
  assert.equal(dataFolder({ JOB_SEARCH_DATA_DIR: join(d.base, 'elsewhere') }), usual);
  assert.equal(dataFolder({}), usual);
  // An outside folder that is itself named career: its parent is not a data folder.
  mkdirSync(join(d.base, 'docs', 'career'), { recursive: true });
  assert.equal(dataFolder({ JOB_SEARCH_DATA_DIR: join(d.base, 'docs', 'career') }), usual);
  assert.equal(dataFolder({ JOB_SEARCH_DATA_DIR: join(d.base, 'unplugged', 'career') }), usual);
});

test('data/career that is a link: the installer names where it leads, the data folder stays the usual one', (t) => {
  const d = made(t);
  const module = join(d.base, 'repo', 'job-search');
  const usual = join(d.base, 'repo', 'data');
  const disk = join(d.base, 'disk', 'career');
  for (const dir of [module, usual, disk, join(d.base, 'disk', 'ui-state')]) mkdirSync(dir, { recursive: true });
  symlinkSync(disk, join(usual, 'career'));
  assert.equal(dataFolder({ JOB_SEARCH_DATA_DIR: disk }, { module }), usual);
});

test('the mark holds pid and start, then end and exit code, and nothing else', (t) => {
  const d = made(t);
  const proc = fakeProc();
  assert.equal(begin(d, { proc }), true);
  const running = d.mark('workable-watch');
  assert.deepEqual(Object.keys(running), ['pid', 'start']);
  assert.equal(running.pid, 4242);
  assert.ok(Number.isFinite(Date.parse(running.start)));
  proc.emit('exit', 3);
  const done = d.mark('workable-watch');
  assert.deepEqual(Object.keys(done), ['pid', 'start', 'end', 'code']);
  assert.equal(done.start, running.start);
  assert.equal(done.code, 3);
  assert.ok(Number.isFinite(Date.parse(done.end)));
  assert.deepEqual(readdirSync(d.jobs), ['workable-watch.json'], 'no half files are left');
});

test('no ui-state: no mark, and it is not made', (t) => {
  const d = made(t, { uiState: false });
  const proc = fakeProc();
  assert.equal(begin(d, { proc }), true);
  proc.emit('exit', 0);
  assert.equal(existsSync(join(d.data, 'ui-state')), false);
});

test('held: the job does not go on and writes no mark', (t) => {
  const d = made(t, { hold: true });
  assert.equal(begin(d), false);
  assert.equal(existsSync(d.jobs), false);
});

test('a hold set between the two looks: the mark is taken back', (t) => {
  const d = made(t);
  let looks = 0;
  const fs = { ...nodeFs, existsSync: (p) => (p.endsWith('hold') ? ++looks > 1 : nodeFs.existsSync(p)) };
  assert.equal(begin(d, { fs }), false);
  assert.equal(looks, 2);
  assert.deepEqual(readdirSync(d.jobs), []);
});

test('the other order: a mark made before the hold is there for the server to see', (t) => {
  const d = made(t);
  assert.equal(begin(d), true);
  mkdirSync(join(d.data, '.restore'));
  writeFileSync(join(d.data, '.restore', 'hold'), '');
  assert.equal(d.mark('workable-watch').end, undefined);
});

test('a mark that cannot be written never stops the job, and the hold still does', (t) => {
  const d = made(t);
  const broken = { ...nodeFs, writeFileSync: () => { throw new Error('no space'); } };
  const proc = fakeProc();
  assert.equal(begin(d, { fs: broken, proc }), true);
  assert.doesNotThrow(() => proc.emit('exit', 0));
  let looks = 0;
  assert.equal(begin(d, { fs: { ...broken, existsSync: (p) => (p.endsWith('hold') ? ++looks > 1 : nodeFs.existsSync(p)) } }), false);
});

test('a second start does not take over the mark of one that is still running', (t) => {
  const d = made(t);
  const now = () => new Date('2030-01-01T12:00:00Z');
  begin(d, { now, proc: fakeProc(1) });
  const second = fakeProc(2);
  assert.equal(begin(d, { now, proc: second }), true);
  second.emit('exit', 1);
  assert.deepEqual(d.mark('workable-watch'), { pid: 1, start: '2030-01-01T12:00:00.000Z' });
  // Gone, or 2 hours old: the mark is not running any more.
  const dead = Object.assign(fakeProc(3), { kill: () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); } });
  begin(d, { now, proc: dead });
  assert.equal(d.mark('workable-watch').pid, 3);
  begin(d, { now: () => new Date('2030-01-01T14:00:00Z'), proc: fakeProc(4) });
  assert.equal(d.mark('workable-watch').pid, 4);
});

// ---- the three jobs, run for real on made-up data ----

function run(d, script, args = [], { fetchBody = null } = {}) {
  const stub = join(d.base, 'no-network.mjs');
  writeFileSync(stub, `globalThis.fetch = async () => { ${fetchBody ?? "throw new Error('the network is off in tests')"} };\n`);
  return spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
    env: { PATH: dirname(process.execPath), HOME: d.base, OWNBUDDY_ALERTS: '0', OWNBUDDY_DATA_DIR: d.data, JOB_SEARCH_DATA_DIR: d.career },
  });
}
// The made-up job hunt files the three jobs read.
function files(d) {
  writeFileSync(join(d.career, 'portals.yml'), 'title_filter:\n  positive: ["Engineer"]\ntracked_companies: []\n');
  writeFileSync(join(d.career, 'data', 'pipeline.md'), '## Pending\n');
  writeFileSync(join(d.career, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n');
}
const EMPTY = 'return { ok: true, json: async () => ({ jobs: [] }) };';
const JOBS = [
  ['interview-reminder', 'local-jobs/interview-reminder.mjs', []],
  ['workable-watch', 'local-jobs/workable-watch.mjs', ['--json']],
  ['scheduled-scan', 'scheduled-scans-runner.mjs', []],
];

for (const [id, script, args] of JOBS) {
  test(`${id}: a run leaves start, end and exit code`, (t) => {
    const d = made(t);
    files(d);
    const r = run(d, script, args, { fetchBody: EMPTY });
    assert.equal(r.status, 0, r.stderr);
    const m = d.mark(id);
    assert.equal(m.code, 0);
    assert.ok(Date.parse(m.end) >= Date.parse(m.start));
  });

  test(`${id}: held, it ends quietly with exit 0 and writes nothing`, (t) => {
    const d = made(t, { hold: true });
    files(d);
    const before = listTree(d.career).sort();
    const r = run(d, script, args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    if (id === 'workable-watch') assert.deepEqual(JSON.parse(r.stdout), { added: [], held: true });
    else assert.equal(r.stdout, '');
    assert.equal(existsSync(d.jobs), false);
    assert.deepEqual(listTree(d.career).sort(), before);
  });
}

test('a job that fails leaves its exit code', (t) => {
  const d = made(t);
  files(d);
  const r = run(d, 'local-jobs/workable-watch.mjs', ['--json']); // fetch throws
  assert.ok(exitedNonZero(r), describeSpawn(r, 'a failed run'));
  assert.equal(d.mark('workable-watch').code, r.status);
});

test('a held watcher without --json says nothing', (t) => {
  const d = made(t, { hold: true });
  files(d);
  const r = run(d, 'local-jobs/workable-watch.mjs');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('use by hand is not a run: --list, --dry-run and --help write no mark', (t) => {
  const d = made(t);
  files(d);
  for (const [script, args] of [['local-jobs/interview-reminder.mjs', ['--list']], ['local-jobs/workable-watch.mjs', ['--dry-run']], ['scheduled-scans-runner.mjs', ['--help']]]) {
    const r = run(d, script, args, { fetchBody: EMPTY });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.equal(existsSync(d.jobs), false);
});
