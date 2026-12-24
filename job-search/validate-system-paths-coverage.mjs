#!/usr/bin/env node

/**
 * validate-system-paths-coverage.mjs — user layer guard.
 *
 * The user layer (lib/user-layer-paths.mjs) holds the founder's own files.
 * The only tracked files allowed inside it are the empty placeholders and
 * READMEs listed in USER_PATH_SCAFFOLDS. Any other tracked file under a user
 * path is a leak: it would put personal content under version control.
 *
 * Run: node validate-system-paths-coverage.mjs [--self-test]
 * Exit 0 = clean. Exit 1 = leaked files listed.
 */

import { execFileSync } from 'child_process';
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { USER_PATHS, USER_PATH_SCAFFOLDS, localUserPaths, LOCAL_PATHS_FILE } from './lib/user-layer-paths.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));

// A fork's own declarations count as user layer too. A malformed declaration
// fails loudly: this guard must never fall back to a partial view.
let LOCAL_PATHS;
try {
  LOCAL_PATHS = localUserPaths(ROOT);
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
}

const ALL_USER_PATHS = [...USER_PATHS, ...LOCAL_PATHS];

function inUserLayer(file) {
  return ALL_USER_PATHS.some((path) => (path.endsWith('/') ? file.startsWith(path) : file === path));
}

/** A tracked file is a leak when it sits in the user layer and is not a listed scaffold. */
function leaks(file) {
  if (file === LOCAL_PATHS_FILE) return false;
  return inUserLayer(file) && !USER_PATH_SCAFFOLDS.includes(file);
}

if (process.argv.includes('--self-test')) {
  console.log('Running validate-system-paths-coverage.mjs self-tests...');

  const assert = (condition, message) => {
    if (!condition) {
      console.error(`FAIL: ${message}`);
      process.exit(1);
    }
  };

  assert(leaks('cv.md') === true, 'cv.md is user layer and not a scaffold');
  assert(leaks('data/applications.md') === true, 'a file under data/ is a leak');
  assert(leaks('.claude/hooks/pre-push-backup.sh') === true, 'a file under .claude/hooks/ is a leak');
  assert(leaks('data/.gitkeep') === false, 'a listed placeholder is allowed');
  assert(leaks('documents/README.md') === false, 'a listed README is allowed');
  assert(leaks('data/new-subdir/.gitkeep') === true, 'an unlisted placeholder is a leak');
  assert(leaks('providers/justjoin.mjs') === false, 'system files are not user layer');
  assert(leaks('data-sibling/a.md') === false, 'a sibling name does not ride a user folder prefix');
  assert(leaks(LOCAL_PATHS_FILE) === false, 'the declaration file itself is never a leak');

  console.log('ALL SELF-TESTS PASSED');
  process.exit(0);
}

let tracked;
try {
  tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf-8' })
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
} catch (err) {
  console.error('FAIL: git ls-files failed:', err.message);
  process.exit(1);
}

// An empty file list means this run could not inspect anything (for example it
// was started from an untracked directory). A check that cannot look must fail.
if (tracked.length === 0) {
  console.error('FAIL: git ls-files returned no paths — this run could not inspect anything.');
  console.error('Run this from the module folder inside the repository.');
  process.exit(1);
}

const leaked = tracked.filter(leaks);
if (leaked.length > 0) {
  console.error('User layer leak — tracked files inside user-owned paths:');
  for (const file of leaked) console.error(`  ${file}`);
  console.error('');
  console.error('Untrack each file, or add an empty placeholder or README to USER_PATH_SCAFFOLDS in lib/user-layer-paths.mjs.');
  process.exit(1);
}

console.log(`OK: ${tracked.length} tracked files, none leaked into the user layer`);
process.exit(0);
