// Tests for the changed-folders plan. Run: node --test 'scripts/checks/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changedForPush, discoverModules, gitIn, modulesInCommit, planSuites } from './suites.mjs';

const MODULES = ['ui'];

test('first push runs every suite', () => {
  const p = planSuites(['README.md'], MODULES, { firstPush: true });
  assert.equal(p.jobSearch, true);
  assert.deepEqual(p.modules, ['ui']);
  assert.deepEqual(p.skipped, []);
});

test('a job-search change runs job-search only', () => {
  const p = planSuites(['job-search/scan.mjs', 'job-search/tests/x.test.mjs'], MODULES);
  assert.equal(p.jobSearch, true);
  assert.deepEqual(p.modules, []);
  assert.deepEqual(p.skipped.map((s) => s.suite), ['ui']);
});

test('a docs only change skips job-search and modules, with a reason', () => {
  const p = planSuites(['status.md', 'decisions.md', 'docs/specs/a.md'], MODULES);
  assert.equal(p.jobSearch, false);
  assert.deepEqual(p.modules, []);
  assert.deepEqual(p.skipped, [
    { suite: 'job-search', reason: 'no pushed file is under job-search/' },
    { suite: 'ui', reason: 'no pushed file is under ui/' },
  ]);
});

test('a mixed push runs each touched suite once', () => {
  const p = planSuites(['ui/server.mjs', 'job-search/doctor.mjs', 'status.md', 'ui/public/app.css'], MODULES);
  assert.equal(p.jobSearch, true);
  assert.deepEqual(p.modules, ['ui']);
  assert.deepEqual(p.skipped, []);
});

test('a folder that only starts with a module name does not count', () => {
  const p = planSuites(['job-search-notes.md', 'ui-sketch.md'], MODULES);
  assert.equal(p.jobSearch, false);
  assert.deepEqual(p.modules, []);
});

test('modules are top-level folders with a real npm test script', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'suites-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const placeholder = 'echo "Error: no test specified" && exit 1';
  for (const [dir, pkg] of [['ui', { scripts: { test: 'node --test' } }], ['notes', { scripts: {} }], ['stub', { scripts: { test: placeholder } }], ['job-search', { scripts: { test: 'x' } }]]) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(pkg));
  }
  mkdirSync(join(root, 'docs'));
  assert.deepEqual(discoverModules(root), ['ui']);
});

// Real git repo with made-up files.
function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'push-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  run('init', '-q', '-b', 'main');
  const put = (f, text) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); };
  const commit = (msg) => { run('add', '-A'); run('commit', '-q', '-m', msg); return run('rev-parse', 'HEAD'); };
  return { dir, run, put, commit, git: gitIn(dir) };
}
const Z = '0'.repeat(40);
const sorted = (r) => [...r.paths].sort();

test('first push (no remote refs): everything, firstPush true', (t) => {
  const r = makeRepo(t);
  r.put('README.md', 'a'); r.put('job-search/a.mjs', 'a');
  const tip = r.commit('one');
  const c = changedForPush([`refs/heads/main ${tip} refs/heads/main ${Z}`], r.git);
  assert.equal(c.firstPush, true);
  assert.deepEqual(sorted(c), ['README.md', 'job-search/a.mjs']);
});

test('new branch with an all-zero base uses only commits no remote has', (t) => {
  const r = makeRepo(t);
  r.put('job-search/a.mjs', 'a');
  const base = r.commit('base');
  r.run('update-ref', 'refs/remotes/origin/main', base);
  r.run('checkout', '-q', '-b', 'topic');
  r.put('docs/x.md', 'x');
  const tip = r.commit('docs');
  const c = changedForPush([`refs/heads/topic ${tip} refs/heads/topic ${Z}`], r.git);
  assert.equal(c.firstPush, false);
  assert.deepEqual(c.paths, ['docs/x.md']);
  assert.equal(planSuites(c.paths, [], {}).jobSearch, false);
});

test('a base missing locally falls back to commits not on any remote', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const base = r.commit('base');
  r.run('update-ref', 'refs/remotes/origin/main', base);
  r.put('job-search/b.mjs', 'b');
  const tip = r.commit('b');
  const c = changedForPush([`refs/heads/main ${tip} refs/heads/main ${'1'.repeat(40)}`], r.git);
  assert.equal(c.firstPush, false);
  assert.deepEqual(c.paths, ['job-search/b.mjs']);
});

test('two refs in one push are combined', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const base = r.commit('base');
  r.put('docs/d.md', 'd');
  const one = r.commit('docs');
  r.run('checkout', '-q', '-b', 'other', base);
  r.put('ui/u.mjs', 'u');
  const two = r.commit('ui');
  const c = changedForPush([`refs/heads/main ${one} refs/heads/main ${base}`, `refs/heads/other ${two} refs/heads/other ${base}`], r.git);
  assert.deepEqual(sorted(c), ['docs/d.md', 'ui/u.mjs']);
  assert.equal(c.tips.length, 2);
});

test('a deleted and a renamed job-search file both count', (t) => {
  const r = makeRepo(t);
  r.put('job-search/old.mjs', 'content that is long enough to be detected as a rename\n'.repeat(5));
  r.put('job-search/gone.mjs', 'gone\n'.repeat(5));
  const base = r.commit('base');
  r.run('mv', 'job-search/old.mjs', 'job-search/new.mjs');
  r.run('rm', '-q', 'job-search/gone.mjs');
  const tip = r.commit('rename and delete');
  const c = changedForPush([`refs/heads/main ${tip} refs/heads/main ${base}`], r.git);
  assert.deepEqual(sorted(c), ['job-search/gone.mjs', 'job-search/new.mjs', 'job-search/old.mjs']);
});

test('a merge commit that resolves a conflict in job-search lists the path', (t) => {
  const r = makeRepo(t);
  r.put('job-search/c.mjs', 'base\n');
  const base = r.commit('base');
  r.run('checkout', '-q', '-b', 'side');
  r.put('job-search/c.mjs', 'side\n');
  r.commit('side');
  r.run('checkout', '-q', 'main');
  r.put('job-search/c.mjs', 'main\n');
  r.commit('main');
  assert.throws(() => r.run('merge', 'side'));
  r.put('job-search/c.mjs', 'resolved\n');
  const merge = r.commit('merge');
  assert.equal(r.run('rev-list', '--parents', '-n1', merge).split(' ').length, 3);
  // the remote has the main side only
  const mainParent = r.run('rev-parse', `${merge}^1`);
  const c = changedForPush([`refs/heads/main ${merge} refs/heads/main ${mainParent}`], r.git);
  assert.ok(c.paths.includes('job-search/c.mjs'));
  assert.equal(base.length, 40);
});

test('a docs only push skips job-search and modules', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const base = r.commit('base');
  r.put('docs/x.md', 'x');
  const tip = r.commit('docs');
  const c = changedForPush([`refs/heads/main ${tip} refs/heads/main ${base}`], r.git);
  const p = planSuites(c.paths, ['ui'], { firstPush: c.firstPush });
  assert.equal(p.jobSearch, false);
  assert.deepEqual(p.modules, []);
});

test('deleting a remote branch plans nothing', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const base = r.commit('base');
  const c = changedForPush([`(delete) ${Z} refs/heads/old ${base}`], r.git);
  assert.deepEqual(c, { paths: [], firstPush: false, tips: [], ranges: [] });
});

test('a push with no new commits (a tag) plans no paths', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const tip = r.commit('base');
  r.run('update-ref', 'refs/remotes/origin/main', tip);
  const c = changedForPush([`refs/tags/v1 ${tip} refs/tags/v1 ${Z}`], r.git);
  assert.deepEqual(c.paths, []);
  assert.equal(c.firstPush, false);
});

test('modules are discovered from a pushed commit too', (t) => {
  const r = makeRepo(t);
  r.put('ui/package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  r.put('docs/package.json', JSON.stringify({ scripts: {} }));
  r.put('job-search/package.json', JSON.stringify({ scripts: { test: 'x' } }));
  const tip = r.commit('ui');
  assert.deepEqual(modulesInCommit(tip, r.git), ['ui']);
});

test('moduleTests reports pass and fail, and says why', async (t) => {
  const { moduleTests } = await import('./gates.mjs');
  const root = mkdtempSync(join(tmpdir(), 'mod-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [dir, test] of [['good', 'node -e "process.exit(0)"'], ['bad', 'node -e "console.log(1);process.exit(1)"']]) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ scripts: { test } }));
  }
  assert.equal(moduleTests({ root }, 'good', 'x').ok, true);
  const bad = moduleTests({ root }, 'bad', 'x');
  assert.equal(bad.ok, false);
  assert.match(bad.lines.join('\n'), /bad tests FAILED/);
});

test('a tag that points at a blob is skipped, not a crash', (t) => {
  const r = makeRepo(t);
  r.put('a.md', 'a');
  const base = r.commit('base');
  const blob = r.run('rev-parse', `${base}:a.md`);
  r.run('tag', '-a', '-m', 'blob tag', 'blobtag', blob);
  const tagObj = r.run('rev-parse', 'blobtag');
  const c = changedForPush([`refs/tags/blobtag ${tagObj} refs/tags/blobtag ${Z}`], r.git);
  assert.deepEqual(c.paths, []);
  assert.deepEqual(c.tips, []);
});

test('careerTests fails loudly when its known-failures list is missing', async () => {
  const { careerTests } = await import('./gates.mjs');
  const r = careerTests({ root: tmpdir() }, { knownFile: join(tmpdir(), 'no-such-known-list.txt'), label: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /known-failures list .* is missing/);
});

test('installPlan decides whether and how to install', async (t) => {
  const { installPlan } = await import('./gates.mjs');
  const { utimesSync } = await import('node:fs');
  const root = mkdtempSync(join(tmpdir(), 'plan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mod = (name, files, deps = { left: '1.0.0' }) => {
    const d = join(root, name);
    mkdirSync(d);
    writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: { test: 'x' }, dependencies: deps }));
    for (const f of files) writeFileSync(join(d, f), '{}');
    return d;
  };
  const old = (f) => utimesSync(f, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const installed = (d) => { mkdirSync(join(d, 'node_modules')); writeFileSync(join(d, 'node_modules', '.package-lock.json'), '{}'); };
  assert.equal(installPlan(mod('none', [], {})), null);
  assert.deepEqual(installPlan(mod('nolock', [])), ['install', '--ignore-scripts', '--no-package-lock']);
  assert.deepEqual(installPlan(mod('lock', ['package-lock.json'])), ['ci', '--ignore-scripts']);
  assert.deepEqual(installPlan(mod('shrink', ['npm-shrinkwrap.json'])), ['ci', '--ignore-scripts']);
  const fresh = mod('fresh', ['package-lock.json']);
  installed(fresh);
  old(join(fresh, 'package.json')); old(join(fresh, 'package-lock.json'));
  assert.equal(installPlan(fresh), null);
  const stale = mod('stale', ['package-lock.json']);
  installed(stale);
  old(join(stale, 'node_modules', '.package-lock.json'));
  assert.deepEqual(installPlan(stale), ['ci', '--ignore-scripts']);
});

test('discoverModules never walks into the personal data folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'mods-'));
  try {
    for (const name of ['ui', 'data']) {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    }
    assert.deepEqual(discoverModules(root), ['ui']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
