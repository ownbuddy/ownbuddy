// tests/ui-contract-scan.test.mjs — the finding-jobs commands the ownbuddy web UI runs:
// ui-write inbox-add, scheduled-create, scheduled-update, scheduled-delete, ui-read scheduled and the scheduled runner.
// Made-up data in temp folders only; nothing touches launchd or the network.
// Run:  node --test tests/ui-contract-scan.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let base; let dataRoot; let lifeData; let agents;

function run(script, args, stdin) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, input: stdin,
    env: {
      PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: base, LANG: 'en_US.UTF-8', NO_COLOR: '1',
      JOB_SEARCH_DATA_DIR: dataRoot, OWNBUDDY_DATA_DIR: lifeData, OWNBUDDY_LAUNCH_AGENTS_DIR: agents,
    },
  });
}
const write = (cmd, body, extra = []) => {
  const f = join(lifeData, 'ui-state', `${cmd}.json`);
  writeFileSync(f, JSON.stringify(body));
  return run('ui-write.mjs', [cmd, '--in', f, ...extra, '--json']);
};
const read = () => JSON.parse(run('ui-read.mjs', ['scheduled', '--json']).stdout);

before(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'ui-contract-scan-')));
  dataRoot = join(base, 'career'); lifeData = join(base, 'life'); agents = join(base, 'agents');
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  mkdirSync(join(lifeData, 'ui-state'), { recursive: true });
  mkdirSync(agents);
});
after(() => rmSync(base, { recursive: true, force: true }));

test('inbox-add writes new roles to the pending list once, and refuses bad input', () => {
  const offers = [
    { url: 'https://example.com/jobs/1', company: 'Example Co', title: 'Backend Engineer', location: 'Berlin' },
    { url: 'javascript:alert(1)', company: 'Bad Co', title: 'Nope' },
    { url: 'https://example.org/jobs/2', company: 'Sample Ltd', title: 'Platform Engineer' },
  ];
  const dry = write('inbox-add', { offers }, ['--dry-run']);
  assert.equal(dry.status, 0);
  assert.equal(JSON.parse(dry.stdout).count, 2);
  assert.equal(existsSync(join(dataRoot, 'data', 'pipeline.md')), false);
  const r = write('inbox-add', { offers });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.added, 2);
  const text = readFileSync(join(dataRoot, 'data', 'pipeline.md'), 'utf8');
  assert.match(text, /https:\/\/example\.com\/jobs\/1 \| Example Co \| Backend Engineer/);
  assert.doesNotMatch(text, /javascript:/);
  assert.equal(JSON.parse(write('inbox-add', { offers }).stdout).added, 0);
  assert.notEqual(write('inbox-add', { offers: [{ url: 'ftp://x', company: 'a', title: 'b' }] }).status, 0);
  assert.notEqual(write('inbox-add', { nothing: 1 }).status, 0);
});

test('scheduled scans: created paused, edited, resumed, paused, deleted; status reads only files', () => {
  assert.deepEqual(read().jobs, []);
  assert.equal(read().scheduler.installed, false);
  const made = write('scheduled-create', { name: 'Example weekly', every: 1, unit: 'days', timezone: 'UTC', filters: { positive: ['engineer', 'engineer', '*'], since: 3, ats: ['lever', 'nonsense'] } });
  assert.equal(made.status, 0, made.stderr);
  const job = JSON.parse(made.stdout).job;
  assert.equal(job.status, 'paused');
  assert.deepEqual(job.filters.positive, ['engineer']);
  assert.equal(job.filters.sinceDays, 3);
  assert.deepEqual(job.filters.ats, ['lever']);
  assert.equal(read().jobs.length, 1);
  assert.equal(write('scheduled-update', { id: job.id, name: 'Renamed', every: 2 }).status, 0);
  assert.equal(read().jobs[0].name, 'Renamed');
  assert.equal(read().jobs[0].status, 'paused');
  assert.equal(write('scheduled-update', { id: job.id, status: 'active' }).status, 0);
  assert.equal(read().jobs[0].status, 'active');
  assert.equal(write('scheduled-update', { id: job.id, status: 'paused' }).status, 0);
  assert.notEqual(write('scheduled-update', { id: job.id, unit: 'weeks' }).status, 0);
  assert.notEqual(write('scheduled-update', { id: 'not-an-id' }).status, 0);
  assert.equal(write('scheduled-delete', { id: job.id }, ['--dry-run']).status, 0);
  assert.equal(read().jobs.length, 1);
  assert.equal(write('scheduled-delete', { id: job.id }).status, 0);
  assert.deepEqual(read().jobs, []);
  assert.notEqual(write('scheduled-delete', { id: job.id }).status, 0);
  writeFileSync(join(agents, 'io.ownbuddy.scheduled-scan.plist'), '<plist/>');
  assert.equal(read().scheduler.installed, true);
});

test('the scheduled runner answers --help and does nothing when no scan is due', () => {
  const help = run('scheduled-scans-runner.mjs', ['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage/);
  const idle = run('scheduled-scans-runner.mjs', []);
  assert.equal(idle.status, 0, idle.stderr);
  assert.equal(JSON.parse(idle.stdout).status, 'idle');
});
