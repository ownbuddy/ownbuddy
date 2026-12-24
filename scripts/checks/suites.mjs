// Which test suites a set of changed paths needs. Shared by the pre-push hook,
// GitHub Actions and `npm run test:full`, so they all agree on what a module is.
//
// Suites:
//   checks      ownbuddy check tests (scripts/checks): always run
//   job-search  job-search/test-all.mjs, compared with a known-failures list
//   <module>    any other top-level folder with a package.json that has a
//               "test" script (for example ui/): runs `npm test` in it
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ZERO = /^0+$/;
// npm init's default script: it always fails, so it is not a real test.
const PLACEHOLDER_TEST = /^\s*echo\s+["']?Error: no test specified["']?\s*&&\s*exit 1\s*$/;

function hasRealTest(pkgText) {
  try {
    const t = JSON.parse(pkgText).scripts?.test;
    return typeof t === 'string' && t.trim() !== '' && !PLACEHOLDER_TEST.test(t);
  } catch { return false; /* unreadable package.json: not a test module */ }
}

const skipDir = (n) => n.startsWith('.') || n === 'job-search' || n === 'node_modules' || n === 'data';

/** Top-level folders with their own `npm test` in the working tree, job-search excluded. */
export function discoverModules(root) {
  const out = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || skipDir(entry.name)) continue;
    const pkg = join(root, entry.name, 'package.json');
    if (existsSync(pkg) && hasRealTest(readFileSync(pkg, 'utf8'))) out.push(entry.name);
  }
  return out.sort();
}

/** Same rule, read from a commit: top-level folders whose package.json in `tip` has a real test script. */
export function modulesInCommit(tip, git) {
  const out = [];
  const dirs = git(['ls-tree', '-d', '--name-only', '-z', tip]).split('\0').filter(Boolean);
  for (const d of dirs) {
    if (skipDir(d)) continue;
    let text;
    try { text = git(['show', `${tip}:${d}/package.json`]); } catch { continue; }
    if (hasRealTest(text)) out.push(d);
  }
  return out.sort();
}

/**
 * Turns git's pre-push stdin lines ("<local ref> <local sha> <remote ref>
 * <remote sha>") into what the hook needs. `git(args)` returns stdout.
 *   paths      repo-relative paths touched by the commits being pushed
 *              (merges included; deleted and renamed files count)
 *   firstPush  true only when the repo has no remote-tracking ref at all
 *   tips       the pushed commit ids
 *   ranges     one { revs, logOpts } per pushed ref, for scanning
 */
export function changedForPush(lines, git) {
  const paths = new Set();
  const tips = [];
  const ranges = [];
  const noRemotes = git(['for-each-ref', '--count=1', 'refs/remotes']).trim() === '';
  let firstPush = false;
  for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
    const [, tip, , base] = line.split(/\s+/);
    if (!tip || ZERO.test(tip)) continue; // deleting a remote branch
    try { if (git(['cat-file', '-t', `${tip}^{commit}`]).trim() !== 'commit') continue; } catch { continue; /* a tag on a blob or tree: no commits to check */ }
    let haveBase = false;
    if (base && !ZERO.test(base)) { try { git(['cat-file', '-e', `${base}^{commit}`]); haveBase = true; } catch { /* not here */ } }
    if (!haveBase && noRemotes) firstPush = true;
    const range = haveBase
      ? { revs: [`${base}..${tip}`], logOpts: `${base}..${tip}` }
      : { revs: [tip, '--not', '--remotes'], logOpts: `${tip} --not --remotes` };
    tips.push(tip);
    ranges.push(range);
    for (const c of git(['rev-list', ...range.revs]).split('\n').filter(Boolean)) {
      for (const p of git(['diff-tree', '-m', '--no-commit-id', '--name-only', '-r', '--root', '-z', c]).split('\0').filter(Boolean)) paths.add(p);
    }
    if (haveBase) {
      for (const p of git(['diff', '--name-only', '--no-renames', '-z', base, tip]).split('\0').filter(Boolean)) paths.add(p);
    }
  }
  return { paths: [...paths], firstPush, tips, ranges };
}

/** A `git` runner for a repo folder, for changedForPush and modulesInCommit. */
export function gitIn(root) {
  return (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 512 * 1024 * 1024 });
}

/**
 * Plans the suites for a push.
 *   paths      repo-relative paths changed by the pushed commits
 *   modules    module names
 *   firstPush  true when there is nothing to compare with (the first push, or
 *              CI): every suite runs
 * Returns { jobSearch, modules: [...], skipped: [{ suite, reason }] }.
 */
export function planSuites(paths, modules, { firstPush = false } = {}) {
  const touched = (dir) => paths.some((p) => p === dir || p.startsWith(`${dir}/`));
  if (firstPush) return { jobSearch: true, modules: [...modules], skipped: [] };
  const plan = { jobSearch: touched('job-search'), modules: [], skipped: [] };
  if (!plan.jobSearch) plan.skipped.push({ suite: 'job-search', reason: 'no pushed file is under job-search/' });
  for (const m of modules) {
    if (touched(m)) plan.modules.push(m);
    else plan.skipped.push({ suite: m, reason: `no pushed file is under ${m}/` });
  }
  return plan;
}

// Files outside job-search/ that can change how its suite runs or is judged.
const CAREER_SETUP = [/^job-search\//, /^scripts\/checks\//, /^\.githooks\//, /^\.github\//, /^package(-lock)?\.json$/, /^\.gitignore$/];

/** Does a pull request need the long job-search suite (about 12 minutes on GitHub)? null = change unknown: yes. */
export function careerNeeded(paths) {
  return paths === null || paths.some((p) => CAREER_SETUP.some((re) => re.test(p)));
}

/**
 * What a pull request needs, for the push check and for GitHub alike. `paths` is everything the
 * pull request changes (null = unknown: everything). A module's tests also run when job-search or
 * the checks change, because the app uses job-search.
 */
export function planForChange(paths, modules) {
  const career = careerNeeded(paths);
  return { career, modules: modules.filter((m) => career || paths.some((p) => p.startsWith(`${m}/`))) };
}

/** Everything the pull request changes: from where it left main up to `tip`. Null when main is not known here. */
export function changedSinceMain(tip, git, main = 'refs/remotes/origin/main') {
  try { return git(['diff', '--name-only', '--no-renames', '-z', `${main}...${tip}`]).split('\0').filter(Boolean); } catch { return null; }
}
