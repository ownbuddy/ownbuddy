// The two gates shared by the local pre-push hook and GitHub Actions:
//   scanCommits   paths, added lines and gitleaks over a list of commits
//   careerTests   job-search test-all.mjs compared with a known-failures list
//   careerSelectedTests  the same, for chosen test files only, in one run
// Each returns { ok, lines } and prints nothing, so callers decide the wording.
import { canImitate, imitateGithub } from './github-like.mjs';
import { testEnv } from './test-env.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpus } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { report, runGitleaks, scanDiff, scanPaths } from './scan.mjs';
import { selectCareerTests } from './select-tests.mjs';
import { newFailures, parseFailureSummary, parseKnownFailures, parseResults, scanLine } from './rules.mjs';

/**
 * Scans commits. `revs` are rev-list arguments (e.g. ["a..b"] or [tip, "--not",
 * "--remotes"]); `logOpts` is the same range as one string for gitleaks.
 */
export function scanCommits(ctx, { revs, logOpts, label }) {
  const git = (args) => execFileSync('git', args, { cwd: ctx.root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const lines = [];
  let ok = true;
  const commits = git(['rev-list', ...revs]).split('\n').filter(Boolean);
  const changed = new Set();
  for (const c of commits) {
    const paths = git(['diff-tree', '-m', '--no-commit-id', '--name-only', '-r', '--root', '-z', c]).split('\0').filter(Boolean);
    for (const p of paths) changed.add(p);
    const diff = git(['show', '--format=', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=ACMR', c]);
    const pathHits = scanPaths(paths);
    const findings = scanDiff(diff, ctx);
    // The message and the author line are public too.
    const [who, ...message] = git(['show', '-s', '--format=%an <%ae> %cn <%ce>%n%B', c]).split('\n');
    findings.push(...scanLine(who, ctx).filter((f) => f.kind === 'private' || f.kind === 'name').map((f) => ({ file: 'commit author', line: 1, ...f })));
    // A sign-off line names its author on purpose, so an address there is fine unless it is a private one.
    message.forEach((text, i) => findings.push(...scanLine(text, ctx).filter((f) => f.kind !== 'pii' || !/^\s*signed-off-by:/i.test(text)).map((f) => ({ file: 'commit message', line: i + 1, ...f }))));
    if (pathHits.length || findings.length) {
      lines.push(report(`${label} (commit ${c.slice(0, 8)})`, pathHits, findings));
      ok = false;
    }
  }
  if (commits.length) {
    const leaks = runGitleaks(['git', `--log-opts=${logOpts}`], ctx.root);
    if (!leaks.ok) {
      lines.push(`\n${label}: gitleaks ${leaks.ran ? 'found possible secrets' : 'could not run'}:\n${leaks.output}`);
      ok = false;
    }
  }
  lines.push(ok ? `${label}: ${commits.length} commit(s) scanned, no personal data or secrets found.`
    : `${label}: personal data or a secret found in the commits above.`);
  return { ok, lines, commits: commits.length, paths: [...changed] };
}

/** Private details, secrets or the earlier name in the words of a pull request. Addresses are left out: bots write some. */
export const scanWords = (text, ctx) => String(text ?? '').split('\n').flatMap((l) => scanLine(l, ctx)).filter((f) => f.kind !== 'pii');

const CAREER_TIMEOUT_MS = 20 * 60 * 1000;

/**
 * Runs job-search test-all.mjs and compares the failure summary with
 * `knownFile` (count<TAB>place lines). `args` are extra test-all flags.
 * A missing knownFile fails loudly, unless `allowMissingKnown` (CI recording).
 * The run stops after 20 minutes.
 * Returns { ok, lines, summary, log }.
 */
export function careerTests(ctx, { knownFile, args = [], label, allowMissingKnown = false, wrap = (c, a) => [c, a], env = testEnv() }) {
  if (!existsSync(knownFile) && !allowMissingKnown) {
    return { ok: false, lines: [`${label}: the known-failures list ${knownFile} is missing, so the job-search tests were not run. Restore it (git checkout) or record it again.`] };
  }
  const careerDir = join(ctx.root, 'job-search');
  const [cmd, all] = wrap(process.execPath, ['test-all.mjs', ...args]);
  const t = spawnSync(cmd, all, { cwd: careerDir, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, timeout: CAREER_TIMEOUT_MS, env });
  const log = `${t.stdout || ''}${t.stderr || ''}`;
  const lines = [];
  if (t.error?.code === 'ETIMEDOUT') {
    return { ok: false, lines: [`${label}: the job-search tests timed out after ${CAREER_TIMEOUT_MS / 60000} minutes and were stopped.`], log };
  }
  const results = parseResults(log);
  if (!results) {
    lines.push(log.slice(-4000), `${label}: the test suite printed no Results line (it crashed or was stopped).`);
    return { ok: false, lines, log };
  }
  lines.push(`${label}: job-search tests: ${results.passed} passed, ${results.failed} failed.`);
  const summary = parseFailureSummary(log);
  if ((results.failed > 0 || results.suiteFailed || t.status !== 0) && !summary) {
    lines.push(`${label}: tests failed but the failure summary could not be read.`);
    return { ok: false, lines, log };
  }
  if (summary && !summary.complete) {
    lines.push(`${label}: the failure summary is incomplete (${summary.places.size} places listed, ${summary.total} failures).`);
    return { ok: false, lines, summary, log };
  }
  const known = existsSync(knownFile) ? parseKnownFailures(readFileSync(knownFile, 'utf8')) : new Map();
  const fresh = summary ? newFailures(summary.places, known) : [];
  if (fresh.length) {
    lines.push(`\n${label}: ${fresh.length} place(s) with new test failures:`);
    for (const f of fresh) lines.push(`  ${f.place}: ${f.count} failing (known: ${f.was})`);
    lines.push('Run a file alone with: node test-all.mjs --only <file>, and fix it.');
    return { ok: false, lines, summary, log, fresh };
  }
  lines.push(`${label}: no new test failures compared with ${knownFile.split('/').slice(-1)[0]}.`);
  return { ok: true, lines, summary, log };
}

/**
 * Runs chosen job-search test files (paths relative to job-search, e.g.
 * "tests/followup-log.test.mjs") in ONE `test-all.mjs --only-list <file>` run,
 * `jobs` suites at a time, so the start-up cost is paid once and not per file.
 * The failure summary is compared with `knownFile` exactly as careerTests does.
 * Returns { ok, lines }.
 */
export async function careerSelectedTests(ctx, { knownFile, files, label, jobs = Math.max(2, Math.min(6, cpus().length - 2)) }) {
  if (!existsSync(knownFile)) {
    return { ok: false, lines: [`${label}: the known-failures list ${knownFile} is missing, so the job-search tests were not run. Restore it (git checkout) or record it again.`] };
  }
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-list-'));
  try {
    const list = join(dir, 'tests.txt');
    writeFileSync(list, `${files.map((f) => f.replace(/^tests\//, '')).join('\n')}\n`);
    const r = careerTests(ctx, { knownFile, label, args: ['--only-list', list, '--jobs', String(jobs)] });
    return { ok: r.ok, lines: [`${label}: ${files.length} job-search test file(s) in one run.`, ...r.lines] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const jobsHere = () => Math.max(2, process.env.CI ? cpus().length : Math.min(6, cpus().length - 2));

/**
 * The job-search tests for a change. The push check and GitHub both call this with the same
 * paths (the whole pull request), so they always choose the same tests:
 *   - the tests related to the change and the repo-wide guards (select-tests.mjs)
 *   - the checks built into test-all.mjs itself (--with-inline)
 * `everything` (or a change to the packages, or a selection that failed) runs the whole suite.
 * A test file that fails runs once more alone, because a busy computer can stop a slow one after
 * 120 seconds; it counts as passed only when it passes then. A failure in test-all.mjs itself
 * always counts. On a Mac the related tests also run the way GitHub's computer sees them.
 * `run`, `runSome` and `select` are for tests only.
 */
export async function careerForChange(ctx, {
  paths, knownFile, label, everything = false, run = careerTests, runSome = careerSelectedTests, select = selectCareerTests,
}) {
  const careerDir = join(ctx.root, 'job-search');
  // A setup file outside job-search still needs the guards: any path in there selects them.
  const inside = (paths || []).filter((p) => p.startsWith('job-search/'));
  const pick = select(careerDir, inside.length ? inside : ['job-search/.setup']);
  const packages = inside.some((p) => /^job-search\/package(-lock)?\.json$/.test(p));
  const full = everything || !paths || packages || pick.failed || !pick.files.length;
  const lines = [full
    ? `${label}: job-search: the whole suite${packages ? ' (its packages changed)' : pick.failed ? ` (${pick.reason})` : ''}.`
    : `${label}: job-search: ${pick.reason}, plus the checks built into test-all.mjs.`];
  const dir = mkdtempSync(join(tmpdir(), 'career-list-'));
  const listOf = (files, name) => {
    const f = join(dir, name);
    writeFileSync(f, `${files.map((t) => t.replace(/^tests\//, '')).join('\n')}\n`);
    return f;
  };
  try {
    const first = run(ctx, { knownFile, label, args: full ? [] : ['--only-list', listOf(pick.files, 'all.txt'), '--with-inline', '--jobs', String(jobsHere())] });
    lines.push(...first.lines);
    if (!first.ok) {
      const places = (first.fresh || []).map((f) => f.place);
      const files = places.filter((p) => /^tests\/.*\.test\.mjs$/.test(p));
      if (!files.length || files.length !== places.length || files.length > 10) return { ok: false, lines };
      lines.push(`${label}: running ${files.length} failed file(s) once more, alone...`);
      const again = await runSome(ctx, { knownFile, files, label, jobs: 1 });
      lines.push(...again.lines);
      if (!again.ok) return { ok: false, lines };
    }
    const related = pick.files.filter((f) => pick.why.get(f) !== 'guard test');
    if (!related.length || !canImitate()) return { ok: true, lines };
    // Today's date here: many of these tests compare the clock with real file times, which a pretend date would break.
    const asGithub = (files, name, jobs) => imitateGithub((wrap, env) => run(ctx, { knownFile, label: `${label} (as on GitHub)`, args: ['--only-list', listOf(files, name), '--jobs', String(jobs)], wrap, env }), { later: false });
    let g = asGithub(related, 'related.txt', jobsHere());
    lines.push(...g.lines);
    const failedFiles = (g.fresh || []).map((f) => f.place);
    if (!g.ok && failedFiles.length && failedFiles.length <= 10 && failedFiles.every((p) => /^tests\/.*\.test\.mjs$/.test(p))) {
      lines.push(`${label}: running ${failedFiles.length} failed file(s) once more as on GitHub, alone...`);
      g = asGithub(failedFiles, 'again.txt', 1);
      lines.push(...g.lines);
    }
    if (!g.ok) lines.push(`${label}: these tests pass here but would fail on GitHub, which has no Claude, no browser and a fresh home folder.`);
    return { ok: g.ok, lines };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Formats a summary as a known-failures file body. */
export function knownFailuresText(summary, header) {
  const rows = summary ? [...summary.places].map(([p, c]) => `${c}\t${p}`) : [];
  return [...header.map((h) => `# ${h}`), '', ...rows, ''].join('\n');
}

const MODULE_TIMEOUT_MS = 10 * 60 * 1000;

/** npm next to the running node, else `npm` on PATH. */
export function npmCommand() {
  const win = process.platform === 'win32';
  const beside = join(dirname(process.execPath), win ? 'npm.cmd' : 'npm');
  return existsSync(beside) ? beside : 'npm';
}

function runNpm(args, cwd, { wrap = (c, a) => [c, a], env = testEnv() } = {}) {
  const [cmd, all] = wrap(npmCommand(), args);
  const r = spawnSync(cmd, all, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: MODULE_TIMEOUT_MS, env });
  const notFound = r.error?.code === 'ENOENT';
  const why = notFound ? 'npm not found (looked next to node and on PATH)'
    : r.error?.code === 'ETIMEDOUT' ? `timed out after ${MODULE_TIMEOUT_MS / 60000} minutes`
    : r.error?.message || '';
  return { ok: r.status === 0 && !r.error, out: `${r.stdout || ''}${r.stderr || ''}`, why };
}

/**
 * Decides whether a module needs its dependencies installed, and how.
 * Returns null (nothing to do) or the npm arguments. Installs when there are
 * dependencies and node_modules is missing or older than package.json or the
 * lock file. With a lock file (package-lock.json or npm-shrinkwrap.json) it
 * uses `npm ci`; without one `npm install --no-package-lock`, so a push never
 * writes a lock file into the module.
 */
export function installPlan(dir) {
  let pkg = {};
  try { pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); } catch { return null; /* npm test reports it */ }
  if (!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length) return null;
  const lock = ['package-lock.json', 'npm-shrinkwrap.json'].map((f) => join(dir, f)).find((f) => existsSync(f));
  const marker = join(dir, 'node_modules', '.package-lock.json');
  const mtime = (f) => statSync(f).mtimeMs;
  const stale = !existsSync(join(dir, 'node_modules'))
    || !existsSync(marker)
    || mtime(join(dir, 'package.json')) > mtime(marker)
    || (lock && mtime(lock) > mtime(marker));
  if (!stale) return null;
  return lock ? ['ci', '--ignore-scripts'] : ['install', '--ignore-scripts', '--no-package-lock'];
}

/**
 * Runs `npm test` in a module folder. When the module lists dependencies and
 * has no node_modules yet, installs them first (npm ci with a lock file, else
 * npm install; install scripts off). Returns { ok, lines }.
 */
export function moduleTests(ctx, name, label, { githubLike = false } = {}) {
  const dir = join(ctx.root, name);
  const plan = installPlan(dir);
  if (plan) {
    const i = runNpm(plan, dir);
    if (!i.ok) {
      return { ok: false, lines: [`${i.out.slice(-4000)}`, `${label}: ${name} dependencies could not be installed (npm ${plan[0]})${i.why ? `: ${i.why}` : ''}.`] };
    }
  }
  const r = runNpm(['test', '--silent'], dir);
  const lines = [`${label}: ${name} tests ${r.ok ? 'passed' : 'FAILED'}${!r.ok && r.why ? ` (${r.why})` : ''}.`];
  if (!r.ok && r.out) lines.unshift(failedPart(r.out));
  if (!r.ok || !githubLike || !canImitate()) return { ok: r.ok, lines };
  const g = imitateGithub((wrap, env) => runNpm(['test', '--silent'], dir, { wrap, env }), { linux: true });
  if (!g.ok && g.out) lines.push(failedPart(g.out));
  lines.push(g.ok ? `${label}: ${name} tests passed as GitHub runs them too (no Claude, no browser, fresh home folder, Linux, 40 days later).`
    : `${label}: ${name} tests pass here but would fail on GitHub, which has no Claude, no browser, a fresh home folder and Linux, or on a later day (a date typed into a test)${g.why ? ` (${g.why})` : ''}.`);
  return { ok: g.ok, lines };
}

/** The list of failing tests when the runner printed one (a long page in an error can push the names out), else the end of the output. */
export function failedPart(out) {
  const at = out.lastIndexOf('failing tests:');
  const names = [...new Set(out.split('\n').filter((l) => /^\s*✖ (?!failing tests)/.test(l)).map((l) => l.trim()))];
  return [...(names.length ? ['Failing tests:', ...names.slice(0, 40).map((n) => `  ${n}`)] : []), at >= 0 ? out.slice(at, at + 4000) : out.slice(-4000)].join('\n');
}
