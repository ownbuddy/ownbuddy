// tests/ui-contract.test.mjs — the JSON the ownbuddy web UI reads from job-search scripts.
//
// The UI (ui/) never runs a real script in its own tests. This file runs the
// real read-only scripts, and the four write scripts the UI may run (set-status,
// mark-pdf-ready, tracker delete, inbox-skip), on made-up data in a temp folder
// and checks the keys the UI depends on. The write tests each build their own
// temp folder, so they never touch the read tests' data. If a script changes its JSON, this test fails first.
// Made-up data only (Example Co, example.com). Never touches real data.
//
// Run:  node --test tests/ui-contract.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let dataRoot;

// Same shape of environment the UI passes: nothing inherited except what is listed.
function run(script, args, dir = dataRoot) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      PATH: `/usr/bin:/bin:${dirname(process.execPath)}`,
      HOME: dir,
      LANG: 'en_US.UTF-8',
      NO_COLOR: '1',
      JOB_SEARCH_DATA_DIR: dir,
    },
  });
  return r;
}

before(() => {
  dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'ui-contract-')));
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  mkdirSync(join(dataRoot, 'reports'), { recursive: true });
  writeFileSync(join(dataRoot, 'cv.md'),
    '# Example Person\n\nBuilt services in Python and Docker. Used PostgreSQL daily.\n');
  writeFileSync(join(dataRoot, 'reports', '001-example-co-2026-12-01.md'), [
    '# Evaluation: Example Co, Backend Engineer',
    '',
    '**URL:** https://example.com/jobs/1',
    '**Score:** 4.2/5',
    '',
    '## Keywords extracted',
    '',
    '- Python',
    '- Docker',
    '- Kubernetes',
    '- PostgreSQL',
    '',
  ].join('\n'));
  writeFileSync(join(dataRoot, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    '| 1 | 2026-10-01 | Example Co | Backend Engineer | 4.2/5 | Applied | no | [1](reports/001-example-co-2026-12-01.md) | made up |',
    '',
  ].join('\n'));
});

const extraRoots = [];
after(() => {
  if (dataRoot) rmSync(dataRoot, { recursive: true, force: true });
  for (const d of extraRoots) rmSync(d, { recursive: true, force: true });
});

test('keyword-match.mjs <report> --json: fields the UI reads', () => {
  const r = run('keyword-match.mjs', [join(dataRoot, 'reports', '001-example-co-2026-12-01.md'), '--json']);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(typeof j.total, 'number');
  assert.equal(typeof j.presentCount, 'number');
  assert.equal(typeof j.coveragePct, 'number');
  assert.ok(Array.isArray(j.present) && j.present.every((x) => typeof x === 'string'));
  assert.ok(Array.isArray(j.missing) && j.missing.every((x) => typeof x === 'string'));
  assert.ok(Array.isArray(j.cvTermsNotInJd));
  assert.equal(typeof j.keywordSource, 'string');
  // made-up data gives a known answer
  assert.equal(j.total, 4);
  assert.deepEqual(j.present.sort(), ['Docker', 'PostgreSQL', 'Python']);
  assert.deepEqual(j.missing, ['Kubernetes']);
  assert.equal(j.coveragePct, 75);
});

test('keyword-match.mjs on a missing report exits non-zero with a stderr line and no stdout', () => {
  const r = run('keyword-match.mjs', [join(dataRoot, 'reports', '999-nothing.md'), '--json']);
  assert.ok(exitedNonZero(r), describeSpawn(r, 'keyword-match.mjs on a missing report'));
  assert.ok(r.stderr.trim().length > 0);
  assert.equal(r.stdout.trim(), '');
});

test('company-history.mjs --company: card fields the UI reads (known company)', () => {
  const r = run('company-history.mjs', ['--company', 'Example Co']);
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(r.stdout);
  assert.equal(c.company, 'Example Co');
  assert.equal(typeof c.key, 'string');
  assert.equal(typeof c.responsiveness.label, 'string');
  assert.ok(Array.isArray(c.responsiveness.facts));
  assert.equal(typeof c.postingChurn.label, 'string');
  assert.ok(Array.isArray(c.postingChurn.clusters));
  assert.ok(Array.isArray(c.explanations));
  // the one Applied row has no reply: one silence fact with these fields
  assert.equal(c.responsiveness.facts.length, 1);
  const f = c.responsiveness.facts[0];
  assert.equal(f.num, 1);
  assert.equal(f.appliedDate, '2026-10-01');
  assert.equal(f.status, 'Applied');
  assert.equal(typeof f.silentDays, 'number');
  assert.equal(typeof f.followupsSent, 'number');
  assert.ok(c.metadata && typeof c.metadata.sources === 'object');
});

test('company-history.mjs --company: unknown company still gives the same shape', () => {
  const r = run('company-history.mjs', ['--company', 'Nobody Ltd']);
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(r.stdout);
  assert.equal(c.company, 'Nobody Ltd');
  assert.equal(c.responsiveness.label, 'no-history');
  assert.deepEqual(c.responsiveness.facts, []);
  assert.deepEqual(c.postingChurn.clusters, []);
  assert.ok(Array.isArray(c.explanations));
});

// ---- write scripts: made-up data in a fresh temp folder per test ----

const URL_A = 'https://example.com/jobs/9';

function writeRoot() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ui-contract-w-')));
  extraRoots.push(dir);
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'reports'), { recursive: true });
  writeFileSync(join(dir, 'reports', '001-example-co-2026-12-01.md'), '# Evaluation: Example Co\n\n**URL:** https://example.com/jobs/1\n**Score:** 4.2/5\n');
  writeFileSync(join(dir, 'reports', '002-sample-ltd-2026-12-01.md'), '# Evaluation: Sample Ltd\n\n**URL:** https://example.com/jobs/2\n**Score:** 3.9/5\n');
  writeFileSync(join(dir, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    '| 1 | 2026-10-01 | Example Co | Backend Engineer | 4.2/5 | Evaluated | no | [1](reports/001-example-co-2026-12-01.md) | made up |',
    '| 2 | 2026-10-02 | Sample Ltd | Data Engineer | 3.9/5 | Evaluated | no | [2](reports/002-sample-ltd-2026-12-01.md) | made up |',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'data', 'pipeline.md'),
    `# Pipeline\n\n## Pending\n\n- [ ] ${URL_A} | Example Co | Role\n\n## Processed\n`);
  return dir;
}

test('set-status.mjs --row N <state> --source web --detach-jd-archive --json: fields the UI reads', () => {
  const dir = writeRoot();
  const args = ['--row', '1', 'Applied', '--source', 'web', '--detach-jd-archive'];
  const dry = run('set-status.mjs', [...args, '--dry-run', '--json'], dir);
  assert.equal(dry.status, 0, dry.stderr);
  const d = JSON.parse(dry.stdout);
  assert.equal(d.dryRun, true);
  assert.equal(d.changed, true);
  assert.match(readFileSync(join(dir, 'data', 'applications.md'), 'utf8'), /\| Evaluated \|/, 'dry run wrote nothing');

  const r = run('set-status.mjs', [...args, '--json'], dir);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.changed, true);
  assert.equal(j.num, 1);
  assert.equal(j.company, 'Example Co');
  assert.equal(j.role, 'Backend Engineer');
  assert.equal(j.oldStatus, 'Evaluated');
  assert.equal(j.newStatus, 'Applied');
  assert.equal(j.statusLogged, true);
  assert.equal(typeof j.tracker, 'string');
  assert.match(readFileSync(join(dir, 'data', 'applications.md'), 'utf8'), /\| Applied \|/);

  const u = run('set-status.mjs', ['--row', '1', '--undo', '--source', 'web', '--json'], dir);
  assert.equal(u.status, 0, u.stderr);
  const k = JSON.parse(u.stdout);
  assert.equal(k.changed, true);
  assert.equal(k.oldStatus, 'Applied');
  assert.equal(k.newStatus, 'Evaluated');
  assert.equal(k.undone.from, 'Evaluated');
  assert.equal(k.undone.to, 'Applied');
});

test('set-status.mjs on an unknown row: exit 2, JSON error with a code on stdout', () => {
  const dir = writeRoot();
  const r = run('set-status.mjs', ['--row', '99', 'Applied', '--json'], dir);
  assert.ok(exitedNonZero(r), describeSpawn(r, 'expected exit 2'));
  assert.equal(r.status, 2);
  const j = JSON.parse(r.stdout.split('\n')[0]);
  assert.equal(j.code, 'not-found');
  assert.equal(typeof j.error, 'string');
});

test('mark-pdf-ready.mjs <report#> --json: fields the UI reads', () => {
  const dir = writeRoot();
  const dry = run('mark-pdf-ready.mjs', ['2', '--dry-run', '--json'], dir);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).dryRun, true);
  assert.doesNotMatch(readFileSync(join(dir, 'data', 'applications.md'), 'utf8'), /\u2705/, 'dry run wrote nothing');

  const r = run('mark-pdf-ready.mjs', ['2', '--json'], dir);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.changed, true);
  assert.equal(j.num, 2);
  assert.equal(j.company, 'Sample Ltd');
  assert.equal(j.role, 'Data Engineer');
  assert.equal(j.reportNum, 2);
  assert.equal(typeof j.tracker, 'string');
  assert.match(readFileSync(join(dir, 'data', 'applications.md'), 'utf8'), /\| \u2705 \|/);

  const bad = run('mark-pdf-ready.mjs', ['77', '--json'], dir);
  assert.ok(exitedNonZero(bad), describeSpawn(bad, 'expected exit 2'));
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stdout.split('\n')[0]).code, 'not-found');
});

test('tracker.mjs delete --num N [--dry-run]: exit codes and the lines the UI reads', () => {
  const dir = writeRoot();
  const dry = run('tracker.mjs', ['delete', '--num', '2', '--dry-run'], dir);
  assert.equal(dry.status, 0, dry.stderr);
  const dryText = dry.stdout + dry.stderr;
  assert.match(dryText, /Would remove application 2 \(1 row\)/);
  assert.match(dryText, /orphaned: \[2\]\(reports\/002-sample-ltd-2026-12-01\.md\)/);
  assert.match(readFileSync(join(dir, 'data', 'applications.md'), 'utf8'), /Sample Ltd/, 'dry run wrote nothing');

  const r = run('tracker.mjs', ['delete', '--num', '2'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /Removed application 2 \(1 row\)/);
  assert.match(r.stdout + r.stderr, /orphaned/);
  const after = readFileSync(join(dir, 'data', 'applications.md'), 'utf8');
  assert.doesNotMatch(after, /Sample Ltd/);
  assert.match(after, /Example Co/);

  const none = run('tracker.mjs', ['delete', '--num', '55'], dir);
  assert.ok(exitedNonZero(none), describeSpawn(none, 'expected exit 1'));
  assert.equal(none.status, 1);
  assert.match(none.stdout + none.stderr, /No application numbered 55/);
});

test('inbox-skip.mjs --url <url> [--undo]: exit codes 0, 3, 4 and the file change', () => {
  const dir = writeRoot();
  const file = join(dir, 'data', 'pipeline.md');
  const skip = run('inbox-skip.mjs', ['--url', URL_A], dir);
  assert.equal(skip.status, 0, skip.stderr);
  assert.match(skip.stdout, /^Skipped: /);
  assert.match(readFileSync(file, 'utf8'), new RegExp(`- \\[x\\] ${URL_A.replace(/[.]/g, '\\.')}`));

  const again = run('inbox-skip.mjs', ['--url', URL_A], dir);
  assert.ok(exitedNonZero(again), describeSpawn(again, 'expected exit 3'));
  assert.equal(again.status, 3);
  assert.match(again.stdout, /Already skipped, nothing changed/);

  const undo = run('inbox-skip.mjs', ['--url', URL_A, '--undo'], dir);
  assert.equal(undo.status, 0, undo.stderr);
  assert.match(undo.stdout, /^Back in Pending: /);
  assert.match(readFileSync(file, 'utf8'), /- \[ \] https:\/\/example\.com\/jobs\/9/);

  const missing = run('inbox-skip.mjs', ['--url', 'https://example.com/jobs/8'], dir);
  assert.ok(exitedNonZero(missing), describeSpawn(missing, 'expected exit 4'));
  assert.equal(missing.status, 4);
  assert.ok(missing.stderr.trim().length > 0);
});
