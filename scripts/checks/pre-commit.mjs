#!/usr/bin/env node
// ownbuddy pre-commit check. Runs on every commit; blocks the commit when a
// staged change holds personal data or a secret. See CLAUDE.md.
import { execFileSync } from 'node:child_process';
import { loadContext } from './context.mjs';
import { report, runGitleaks, scanDiff, scanPaths } from './scan.mjs';

const ctx = loadContext();
const git = (args) => execFileSync('git', args, { cwd: ctx.root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });

const staged = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean);
if (!staged.length) process.exit(0);

const pathHits = scanPaths(staged);
const diff = git(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=ACMR']);
const findings = scanDiff(diff, ctx);
const leaks = runGitleaks(['git', '--staged'], ctx.root);

for (const w of ctx.warnings) console.error(`pre-commit warning: ${w}`);

let failed = false;
if (pathHits.length || findings.length) {
  console.error(report('pre-commit', pathHits, findings));
  failed = true;
}
if (!leaks.ok) {
  console.error(`\npre-commit: gitleaks ${leaks.ran ? 'found possible secrets' : 'could not run'}:\n${leaks.output}`);
  failed = true;
}

if (failed) {
  console.error('\nCommit blocked. Nothing was committed.');
  process.exit(1);
}
console.log(`pre-commit: ${staged.length} files checked, no personal data or secrets found.`);
