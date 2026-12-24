// Port and folder settings. No request data reaches here.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const UIDIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_PORT = 3100;

// Default for undefined or empty, the number for 1 to 65535, otherwise null.
export function parsePort(value) {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

// LIFE_OPS_DATA_DIR is the name this had before Ownbuddy; it still counts, but never while tests run.
const dataVar = (env) => env.OWNBUDDY_DATA_DIR || (process.env.NODE_TEST_CONTEXT ? '' : env.LIFE_OPS_DATA_DIR);

export function defaultPaths(env = process.env) {
  const rootDir = resolve(env.OWNBUDDY_ROOT || UIDIR + '/..');
  const dataDir = resolve(dataVar(env) || join(rootDir, 'data'));
  // The founder's private notes repo. A friend's copy has no such folder.
  const projectDir = resolve(env.OWNBUDDY_PROJECT_DIR || join(rootDir, 'project'));
  return { rootDir, dataDir, projectDir };
}
