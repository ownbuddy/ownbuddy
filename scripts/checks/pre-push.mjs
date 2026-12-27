#!/usr/bin/env node
// ownbuddy pre-push check. Runs before every push, and only what the pushed
// commits need (scripts/checks/suites.mjs decides):
//   1. Always: re-scan every commit being pushed (paths, added lines,
//      gitleaks) and run the ownbuddy check tests.
//   2. The tests for the whole pull request: everything changed since main, not only the newest
//      commits. planForChange and careerForChange choose them. GitHub uses the same two with the
//      same paths, so both run the same tests.
//   3. On a Mac the app tests and the related job-search tests also run the way GitHub's computer
//      sees them (github-like.mjs: no Claude, no browser, fresh home folder, 40 days later).
// All tests run once before a merge: npm run test:full, then scripts/merge.sh.
// Founder decision 2026-12-14: related tests on a push, the same here and on GitHub.
// Module and job-search tests run against the working folder, not the pushed commit.
//
// Git passes "<local ref> <local sha> <remote ref> <remote sha>" lines on stdin.
import { testEnv } from './test-env.mjs';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadContext } from './context.mjs';
import { careerForChange, moduleTests, scanCommits } from './gates.mjs';
import { changedForPush, changedSinceMain, discoverModules, gitIn, modulesInCommit, planForChange } from './suites.mjs';

const ctx = loadContext();
const git = gitIn(ctx.root);
const stop = (msg) => { console.error(msg); process.exit(1); };

const pushLines = readFileSync(0, 'utf8').split('\n');
// main changes only through a pull request the founder approves. GitHub enforces the same rule once the repo is public.
if (pushLines.some((l) => l.trim().split(/\s+/)[2] === 'refs/heads/main')) {
  stop('Push blocked: main is protected. Push a branch and open a pull request instead.');
}

let failed = false;
const { paths, firstPush, tips, ranges } = changedForPush(pushLines, git);
for (const range of ranges) {
  const r = scanCommits(ctx, { ...range, label: 'pre-push' });
  (r.ok ? console.log : console.error)(r.lines.join('\n'));
  if (!r.ok) failed = true;
}
if (failed) stop('\nPush blocked: a commit being pushed holds personal data or a secret. Nothing was pushed.');

const own = spawnSync(process.execPath, ['--test', 'scripts/checks/*.test.mjs', 'scripts/care/*.test.mjs'], { cwd: ctx.root, encoding: 'utf8', env: testEnv() });
if (own.status !== 0) stop(`${own.stdout}${own.stderr}\npre-push: ownbuddy check tests failed. Push blocked.`);
console.log('pre-push: ownbuddy check tests passed.');

const here = new Set(discoverModules(ctx.root));
const pushed = new Set(here);
for (const tip of tips) for (const m of modulesInCommit(tip, git)) pushed.add(m);
// Main not known here (the very first push): null, so everything runs.
const since = tips.map((t) => changedSinceMain(t, git));
const all = !tips.length ? [] : firstPush || since.includes(null) ? null : [...new Set([...paths, ...since.flat()])];
const plan = planForChange(all, [...pushed].sort());
if (!plan.career) console.log('pre-push: job-search tests skipped: nothing here can affect it (GitHub skips it too).');
else {
  const t = await careerForChange(ctx, { paths: all, knownFile: join(ctx.root, '.githooks', 'known-test-failures.txt'), label: 'pre-push' });
  (t.ok ? console.log : console.error)(t.lines.join('\n'));
  if (!t.ok) stop('\nPush blocked.');
}
for (const m of plan.modules) {
  if (!here.has(m)) {
    console.log(`pre-push: WARNING: ${m}/ is in the pushed commits but not in this working tree (another branch is checked out), so its tests were NOT run.`);
    continue;
  }
  const t = moduleTests(ctx, m, 'pre-push', { githubLike: true });
  (t.ok ? console.log : console.error)(t.lines.join('\n'));
  if (!t.ok) stop('\nPush blocked.');
}
console.log('pre-push: Push allowed.');
