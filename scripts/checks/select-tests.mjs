// Picks the job-search test files a change needs. The push check and GitHub both use it (through
// careerForChange in gates.mjs), so they run the same tests. All tests run once before a merge
// (npm run test:full). Pure file reading, no git.
//
// A test file is selected when:
//   1. it is itself a changed file;
//   2. it imports a changed source file, directly or through other files that
//      import it (static imports, IMPORT_DEPTH levels), or its text mentions a
//      changed file's path or base name (many tests start scripts by name);
//   3. it is a guard test (see GUARD_TESTS and GUARD_NAME): guards grade the
//      whole tree, so they run whenever anything in job-search changed.
// If the selection itself fails, `failed` is set and careerForChange runs the whole suite.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, posix } from 'node:path';

// Repo-wide guard tests that always run when anything in job-search changed.
export const GUARD_TESTS = [
  'yaml-empty-document', 'nonzero-exit-guard', 'help-flag-handled', 'mjs-files',
  'profile-path-override', 'required-tools-declared', 'rename-contention-family',
  'audit-portals-exit', 'ui-dispatch',
  // These read every file too. walk-tree was missing once, and GitHub found the failure instead of the Mac.
  'walk-tree', 'core-test-layout', 'headless-permission-flags', 'hermetic-git-env', 'js-yaml-import-form',
  'source-no-nul-bytes', 'syntax-check', 'tracked-path-portability', 'user-layer-untracked', 'yaml-syntax',
];
// ...plus any test whose file name starts with "no-" or holds one of these words.
export const GUARD_NAME = /^no-|guard|contract|policy/;

export const IMPORT_DEPTH = 3; // importer levels followed from a changed file

// Base names too common to mean "this file" when a test mentions them.
const GENERIC_NAMES = new Set(['README.md', 'index.mjs', 'index.js', 'package.json', 'cli.mjs']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'reports', 'output', 'jds', 'documents',
  'interview-prep', 'writing-samples', '.job-search-data', '.job-search-web']);
const CODE = /\.(mjs|js|cjs)$/;
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function walk(dir, rel = '', out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, out);
    } else if (CODE.test(e.name)) out.push(rel ? `${rel}/${e.name}` : e.name);
  }
  return out;
}

// test-all.mjs never runs these (they need their own image), so --only cannot find them.
export const NOT_IN_TEST_ALL = new Set(['tests/cv-visual/cv-visual.test.mjs']);
const isTest = (rel) => /^tests\/.*\.test\.mjs$/.test(rel) && !NOT_IN_TEST_ALL.has(rel);
const isGuard = (rel) => {
  const base = basename(rel).replace(/\.test\.mjs$/, '');
  return GUARD_TESTS.includes(base) || GUARD_NAME.test(base);
};

/**
 * @param {string} careerDir  the job-search folder
 * @param {string[]} paths    repo-relative changed paths (job-search/... and others)
 * @returns {{ mode: 'selected'|'none', reason: string, files: string[], why: Map<string,string> }}
 *   files are paths relative to job-search, why says why each was picked.
 */
export function selectCareerTests(careerDir, paths) {
  try {
    const changed = paths.filter((p) => p.startsWith('job-search/')).map((p) => p.slice('job-search/'.length));
    if (!changed.length) return { mode: 'none', reason: 'nothing under job-search/ changed', files: [], why: new Map() };

    const files = walk(careerDir);
    const text = new Map();
    const read = (f) => { if (!text.has(f)) text.set(f, readFileSync(join(careerDir, f), 'utf8')); return text.get(f); };

    // who imports whom
    const importers = new Map();
    for (const f of files) {
      for (const m of read(f).matchAll(IMPORT_RE)) {
        const target = resolveImport(careerDir, f, m[1]);
        if (!target) continue;
        if (!importers.has(target)) importers.set(target, new Set());
        importers.get(target).add(f);
      }
    }

    const why = new Map();
    const pick = (f, reason) => { if (isTest(f) && !why.has(f)) why.set(f, reason); };
    const tests = files.filter(isTest);
    const existing = changed.filter((c) => existsSync(join(careerDir, c)));

    // 1. changed tests
    for (const c of existing) pick(c, 'changed itself');

    // 2a. importers, a few levels up
    let level = new Set(changed.filter((c) => CODE.test(c)));
    const seen = new Set(level);
    for (let d = 1; d <= IMPORT_DEPTH && level.size; d++) {
      const next = new Set();
      for (const f of level) {
        for (const imp of importers.get(f) || []) {
          if (isTest(imp)) pick(imp, `imports ${f}${d > 1 ? ` (${d} levels)` : ''}`);
          else if (!seen.has(imp)) { seen.add(imp); next.add(imp); }
        }
      }
      level = next;
    }

    // 2b. tests that mention a changed file by path or base name
    const names = [];
    for (const c of changed) {
      if (isTest(c)) continue;
      names.push([c, c]);
      const b = basename(c);
      if (!GENERIC_NAMES.has(b)) names.push([b, c]);
    }
    for (const t of tests) {
      if (why.has(t)) continue;
      const body = read(t);
      const hit = names.find(([needle]) => body.includes(needle));
      if (hit) pick(t, `mentions ${hit[0]}`);
    }

    const related = [...why.keys()];
    // 3. guards
    for (const t of tests) if (isGuard(t)) pick(t, 'guard test');
    return {
      mode: 'selected',
      reason: `${related.length} related + ${why.size - related.length} guard test files`,
      files: [...why.keys()].sort(),
      why,
    };
  } catch (e) {
    const why = new Map(GUARD_TESTS.map((g) => [`tests/${g}.test.mjs`, 'guard test']));
    return { mode: 'selected', failed: true, reason: `selection failed (${e.message}), guard tests only`, files: [...why.keys()].sort(), why };
  }
}

/** Resolves a relative import to a file path relative to job-search, or null. */
function resolveImport(careerDir, from, spec) {
  const base = posix.normalize(posix.join(dirname(from), spec.replace(/[?#].*$/, '')));
  if (base.startsWith('..')) return null;
  for (const cand of [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, `${base}/index.mjs`, `${base}/index.js`]) {
    if (CODE.test(cand) && existsSync(join(careerDir, cand))) return cand;
  }
  return null;
}
