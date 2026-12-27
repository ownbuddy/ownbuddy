#!/usr/bin/env node
// `npm run test:full`: every suite, whatever changed. The ownbuddy check
// tests, the full job-search suite (no --quick) against the Mac known list,
// and every module's own tests. Prints a one-line verdict at the end.
// When everything passes on a clean tree it notes the commit in the git folder, and
// scripts/merge.sh merges a pull request only when its newest commit has that note.
import { testEnv } from './test-env.mjs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { loadContext } from './context.mjs';
import { writeFileSync } from 'node:fs';
import { careerForChange, moduleTests } from './gates.mjs';
import { gitIn, modulesInCommit } from './suites.mjs';

const ctx = loadContext();
let ok = true;
const git = gitIn(ctx.root);
const state = () => `${git(['rev-parse', 'HEAD']).trim()}${git(['status', '--porcelain', '--untracked-files=no']).trim() ? ' with edits' : ''}`;
const before = state();
const own = spawnSync(process.execPath, ['--test', 'scripts/checks/*.test.mjs', 'scripts/care/*.test.mjs'], { cwd: ctx.root, stdio: 'inherit', env: testEnv() });
if (own.status !== 0) ok = false;
console.log(`full: ownbuddy check tests ${own.status === 0 ? 'passed' : 'FAILED'}.`);
console.log('full: running the full job-search suite (several minutes)...');
const t = await careerForChange(ctx, { paths: null, everything: true, knownFile: join(ctx.root, '.githooks', 'known-test-failures.txt'), label: 'full' });
console.log(t.lines.join('\n'));
if (!t.ok) ok = false;
// Only folders that are in the commit: a parked, git-ignored folder is not part of the project.
for (const m of modulesInCommit('HEAD', git)) {
  const r = moduleTests(ctx, m, 'full', { githubLike: true });
  console.log(r.lines.join('\n'));
  if (!r.ok) ok = false;
}
console.log(ok ? 'full: everything passed (known failures excluded).' : 'full: something failed, see above.');
if (ok && (before !== state() || before.endsWith(' with edits'))) console.log('full: not noted for a merge, because files were edited. Commit, then run this again.');
else if (ok) {
  writeFileSync(join(git(['rev-parse', '--absolute-git-dir']).trim(), 'ownbuddy-full-check'), `${before}\n`);
  console.log(`full: noted ${before.slice(0, 7)} as ready to merge.`);
}
process.exit(ok ? 0 : 1);
