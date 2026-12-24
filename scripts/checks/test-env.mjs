// Environment for the test suites a hook starts.
//
// Git exports repository variables (GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE...)
// to its hooks, most visibly when the push runs from a linked worktree. The
// test suites create throwaway repositories and run git in them; with these
// variables inherited, those git calls hit the REAL repository instead: on
// 2026-12-10 a pre-push from a worktree committed fixtures onto main, created
// branches and a tag, and set core.bare=true. So every test run a hook starts
// gets an environment without them. The hook's own git calls keep the
// original environment (pre-commit needs GIT_INDEX_FILE for partial commits).

const REPO_VARS = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE',
  'GIT_QUARANTINE_PATH',
];

// Data folder variables. A test suite must never inherit the founder's real data
// folder (scripts/push.sh exports OWNBUDDY_DATA_DIR for the hook); each suite
// sets its own made-up folders. DATA_PREFIX is the module's data variable prefix.
const DATA_VARS = ['LIFE_OPS_DATA_DIR', 'OWNBUDDY_DATA_DIR', 'OWNBUDDY_ROOT'];
const DATA_PREFIX = 'JOB_SEARCH_';

/** A copy of `env` without the variables that point git at a repository or at personal data. */
export function testEnv(env = process.env) {
  const out = { ...env };
  for (const k of REPO_VARS) delete out[k];
  for (const k of DATA_VARS) delete out[k];
  for (const k of Object.keys(out)) if (k.startsWith(DATA_PREFIX)) delete out[k];
  return out;
}

export { REPO_VARS, DATA_VARS, DATA_PREFIX };
