#!/usr/bin/env node
// The ownbuddy gates for GitHub Actions, the same code as the local hooks.
//   node scripts/checks/ci.mjs scan <base> <head>
//       Scans every commit in base..head. A base of all zeros or empty (a new
//       branch) scans everything reachable from head.
//   node scripts/checks/ci.mjs tests <base> <head>
//       The job-search tests for the pull request (base...head), chosen by careerForChange,
//       the same code and the same paths as the pre-push check. Compared with
//       .githooks/known-test-failures-ci.txt, which is empty and stays empty.
//   node scripts/checks/ci.mjs modules <base> <head>
//       Every module's own tests (folders with an npm test, such as ui/) that the pull request needs.
// CI has no data folder, so the founder's own identifiers are checked only by
// the local hooks; the path, secret, IBAN, email and phone rules run here too.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { loadContext } from './context.mjs';
import { careerForChange, moduleTests, scanCommits, scanWords } from './gates.mjs';
import { discoverModules, gitIn, planForChange } from './suites.mjs';

const [mode, base, head] = process.argv.slice(2);
const ctx = loadContext();

if (mode === 'scan') {
  if (!head) { console.error('usage: ci.mjs scan <base> <head>'); process.exit(2); }
  let haveBase = Boolean(base) && !/^0+$/.test(base);
  if (haveBase) { try { execFileSync('git', ['cat-file', '-e', `${base}^{commit}`], { cwd: ctx.root, stdio: 'ignore' }); } catch { haveBase = false; } }
  const range = !haveBase
    ? { revs: [head], logOpts: head }
    : { revs: [`${base}..${head}`], logOpts: `${base}..${head}` };
  const r = scanCommits(ctx, { ...range, label: 'ci scan' });
  console.log(r.lines.join('\n'));
  // The title, text and branch name of a pull request are as public as its files.
  const words = scanWords(process.env.PR_WORDS, ctx);
  for (const f of words) console.log(`ci scan: the pull request title, text or branch name holds ${f.label}: ${f.value}`);
  process.exit(r.ok && !words.length ? 0 : 1);
}

if (mode === 'tests' || mode === 'modules') {
  let paths = null; // null: not known, so everything runs
  if (base && head) { try { paths = gitIn(ctx.root)(['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`]).split('\0').filter(Boolean); } catch { /* history missing */ } }
  const plan = planForChange(paths, discoverModules(ctx.root));
  let ok = true;
  if (mode === 'tests') {
    if (!plan.career) console.log('ci tests: job-search tests skipped: this pull request changes nothing that can affect it.');
    else {
      const r = await careerForChange(ctx, { paths, knownFile: join(ctx.root, '.githooks', 'known-test-failures-ci.txt'), label: 'ci tests' });
      console.log(r.lines.join('\n'));
      ok = r.ok;
    }
  } else {
    if (!plan.modules.length) console.log('ci modules: this pull request changes nothing that can affect a module.');
    for (const m of plan.modules) {
      const r = moduleTests(ctx, m, 'ci modules');
      console.log(r.lines.join('\n'));
      if (!r.ok) ok = false;
    }
  }
  process.exit(ok ? 0 : 1);
}

console.error('usage: ci.mjs scan|tests|modules <base> <head>');
process.exit(2);
