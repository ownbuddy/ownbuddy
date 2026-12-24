import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canImitate, githubEnv, hiddenPaths, imitateGithub, sandboxProfile } from './github-like.mjs';
import { careerForChange, moduleTests } from './gates.mjs';
import { selectCareerTests } from './select-tests.mjs';
import { fileURLToPath } from 'node:url';
import { newFailures, parseKnownFailures } from './rules.mjs';
import { careerNeeded, planForChange } from './suites.mjs';

test('the environment is that of a fresh computer', () => {
  const env = githubEnv('/fresh', { PATH: '/bin', HOME: '/mine', OWNBUDDY_DATA_DIR: '/mine/data', JOB_SEARCH_ROOT: '/x', TZ: 'Europe/Berlin', MY_SETTING: '1', GIT_DIR: '/r/.git' });
  assert.match(env.NODE_OPTIONS, /^--import file:.*later-day\.mjs$/);
  delete env.NODE_OPTIONS;
  assert.deepEqual(env, { HOME: '/fresh', TZ: 'UTC', LANG: 'C.UTF-8', CI: 'true', PATH: '/bin' });
});

test('a hidden program looks missing, and other files still work', { skip: !canImitate() }, () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gl-')));
  try {
    writeFileSync(join(dir, 'secret'), 'x'); writeFileSync(join(dir, 'open'), 'x'); writeFileSync(join(dir, 'p.sb'), sandboxProfile([join(dir, 'secret')]));
    const look = (f) => spawnSync('/usr/bin/sandbox-exec', ['-f', join(dir, 'p.sb'), '/bin/cat', join(dir, f)]).status;
    assert.notEqual(look('secret'), 0);
    assert.equal(look('open'), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Claude Code and the PDF browser cannot be opened inside', { skip: !canImitate() }, () => {
  const code = `const fs=require('fs');for(const p of ${JSON.stringify(hiddenPaths())}){try{fs.statSync(p);fs.accessSync(p,fs.constants.R_OK);console.log(p)}catch{}}`;
  const r = imitateGithub((wrap, env) => { const [c, a] = wrap(process.execPath, ['-e', code]); return spawnSync(c, a, { env, encoding: 'utf8' }); });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('a test that passes only on the own computer is caught before the push', { skip: !canImitate() }, () => {
  const root = mkdtempSync(join(tmpdir(), 'gl-mod-'));
  try {
    mkdirSync(join(root, 'm'));
    writeFileSync(join(root, 'm', 'package.json'), JSON.stringify({ name: 'm', scripts: { test: 'node t.mjs' } }));
    writeFileSync(join(root, 'm', 't.mjs'), "process.exit(process.env.CI === 'true' && process.env.TZ === 'UTC' ? 1 : 0);");
    const env = { ...process.env }; delete process.env.CI; delete process.env.TZ;
    try {
      assert.equal(moduleTests({ root }, 'm', 'x').ok, true);
      const r = moduleTests({ root }, 'm', 'x', { githubLike: true });
      assert.equal(r.ok, false);
      assert.match(r.lines.join('\n'), /would fail on GitHub/);
    } finally { Object.assign(process.env, env); }
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.equal(existsSync(root), false);
});

test('the GitHub-like run is 40 days later, so a test with a typed-in date fails at once', { skip: !canImitate() }, () => {
  const code = "const d=new Date();console.log(JSON.stringify([d.getTime(),Date.now(),new Date(0).getTime(),new Date('2026-12-13').toISOString(),d instanceof Date]))";
  const r = imitateGithub((wrap, env) => { const [c, a] = wrap(process.execPath, ['-e', code]); return spawnSync(c, a, { env, encoding: 'utf8' }); });
  assert.equal(r.status, 0, r.stderr);
  const [made, now, zero, fixed, isDate] = JSON.parse(r.stdout);
  for (const t of [made, now]) assert.ok(Math.abs(t - Date.now() - 40 * 864e5) < 60_000, String(t));
  assert.deepEqual([zero, fixed, isDate], [0, '2026-12-13T00:00:00.000Z', true]);
});

test('the long job-search suite runs only for changes that can affect it', () => {
  for (const p of ['job-search/a.mjs', 'scripts/checks/ci.mjs', '.github/workflows/checks.yml', '.githooks/pre-push', 'package.json']) assert.equal(careerNeeded([p]), true, p);
  assert.equal(careerNeeded(['ui/src/app.mjs', 'README.md']), false);
  assert.equal(careerNeeded(null), true, 'an unknown change runs everything');
});

const fail = (...places) => ({ ok: false, lines: ['failed'], fresh: places.map((place) => ({ place, count: 1, was: 0 })) });
const pass = { ok: true, lines: ['passed'] };
const A = 'tests/a.test.mjs';
const base = { knownFile: 'k', label: 'x', paths: ['job-search/a.mjs'], select: () => ({ files: [A, 'tests/walk-tree.test.mjs'], why: new Map([[A, 'changed itself'], ['tests/walk-tree.test.mjs', 'guard test']]), reason: 'r' }) };
const ctx = { root: '/x' };

test('a change runs its related tests, the guards and the checks inside test-all.mjs, whose failure always blocks', async () => {
  const calls = [];
  const r = await careerForChange(ctx, { ...base,
    run: (_c, o) => { calls.push([o.args, readFileSync(o.args[1], 'utf8')]); return fail('test-all.mjs', A); },
    runSome: () => assert.fail('must not be run again') });
  assert.equal(r.ok, false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0][0].includes('--with-inline'));
  assert.equal(calls[0][1], 'a.test.mjs\nwalk-tree.test.mjs\n');
});

test('the whole suite runs when asked, when the change is unknown, when packages change or when the selection failed', async () => {
  for (const extra of [{ everything: true }, { paths: null }, { paths: ['job-search/package.json'] }, { select: () => ({ ...base.select(), failed: true }) }]) {
    const calls = [];
    await careerForChange(ctx, { ...base, ...extra, run: (_c, o) => { if (!o.wrap) calls.push(o.args); return pass; } });
    assert.deepEqual(calls, [[]], JSON.stringify(extra));
  }
});

test('a failed file runs once more alone; a second failure blocks, a pass does not', async () => {
  for (const second of [pass, fail(A)]) {
    const again = [];
    const r = await careerForChange(ctx, { ...base, run: (_c, o) => (o.wrap ? pass : fail(A)), runSome: async (_c, o) => { again.push([o.files, o.jobs]); return second; } });
    assert.equal(r.ok, second.ok);
    assert.deepEqual(again, [[[A], 1]]);
  }
});

test('related tests that pass here but fail as on GitHub block the push', { skip: !canImitate() }, async () => {
  const r = await careerForChange(ctx, { ...base, run: (_c, o) => (o.wrap ? fail(A) : pass) });
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /would fail on GitHub/);
});

test('the real selection picks the test that pull request 3 missed, for any job-search change', () => {
  const r = selectCareerTests(fileURLToPath(new URL('../../job-search', import.meta.url)), ['job-search/cv-design.mjs']);
  assert.ok(r.files.includes('tests/walk-tree.test.mjs'));
});

test('the push check and GitHub choose with the same code', () => {
  for (const f of ['pre-push.mjs', 'ci.mjs']) {
    const text = readFileSync(new URL(f, import.meta.url), 'utf8');
    for (const fn of ['careerForChange(', 'planForChange(']) assert.ok(text.includes(fn), `${f}: ${fn}`);
    assert.doesNotMatch(text, /careerTests\(|careerSelectedTests\(|selectCareerTests\(/, f);
  }
  assert.deepEqual(planForChange(['README.md'], ['ui']), { career: false, modules: [] });
  assert.deepEqual(planForChange(['ui/a.mjs'], ['ui']), { career: false, modules: ['ui'] });
  assert.deepEqual(planForChange(['job-search/a.mjs'], ['ui']), { career: true, modules: ['ui'] });
  assert.deepEqual(planForChange(null, ['ui']), { career: true, modules: ['ui'] });
});

test('the two failures of pull request 3 are not hidden by the Mac list', () => {
  const known = parseKnownFailures(readFileSync(new URL('../../.githooks/known-test-failures.txt', import.meta.url), 'utf8'));
  const found = newFailures(new Map([['test-all.mjs', 1], ['tests/walk-tree.test.mjs', 1]]), known);
  assert.equal(found.length, 2);
});

test('later: false keeps today for tests that read real file times', () => {
  assert.equal(githubEnv('/h', {}, { later: false }).NODE_OPTIONS, undefined);
  assert.match(githubEnv('/h', {}).NODE_OPTIONS, /later-day/);
});

test('the app tests of the GitHub-like run see Linux, so a page that differs on a Mac fails here too', () => {
  assert.doesNotMatch(githubEnv('/h', {}).NODE_OPTIONS, /as-linux/);
  const env = githubEnv('/h', {}, { linux: true });
  assert.match(env.NODE_OPTIONS, /later-day\.mjs --import file:.*as-linux\.mjs$/);
  const r = spawnSync(process.execPath, ['-p', 'process.platform'], { env: { ...process.env, NODE_OPTIONS: env.NODE_OPTIONS }, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'linux');
});
