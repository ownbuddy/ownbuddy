// "Check everything works" for the app: the lines for the parts that are on, read when a check starts. Kept out of app.mjs.
//   options (tests only): wait, now, run, fs, node, lines.
import { createHealth } from './data/health.mjs';
import { healthLines } from './data/health-lines.mjs';
import { REGISTRY } from './run/providers/index.mjs';

export function createHealthWiring({ rootDir, dataDir, modules, jobs, care, registry = REGISTRY, claudePath, options = {} }) {
  const { wait, now, lines, ...more } = options;
  return createHealth({ dataDir, wait, now, lines: lines ?? (() => healthLines({ rootDir, dataDir, modules: modules(), registry, jobs, care, claudePath, ...(now && { now }), ...more })) });
}
