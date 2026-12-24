/**
 * ui-dispatch.mjs — shared plumbing for the two dispatchers the web UI calls (ui-read.mjs, ui-write.mjs).
 *
 * One command per file in lib/ui-read/ or lib/ui-write/, so tasks never share a file. A command module
 * exports `run(ctx)` and returns an object `{ ok, ... }`. ctx: { args, json, dryRun, inFile, dataDir }.
 * `inFile` is the --in path, already checked to sit inside $OWNBUDDY_DATA_DIR/ui-state/.
 */

import { existsSync, realpathSync } from 'fs';
import { dirname, join, resolve, sep } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { flagValue, hasFlag, validateFlags } from './cli-flags.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Resolves --in; it must be a real path under $OWNBUDDY_DATA_DIR/ui-state/. Returns { path } or { error }. */
export function checkInFile(value, env = process.env) {
  const data = env.OWNBUDDY_DATA_DIR;
  if (!data) return { error: '--in needs OWNBUDDY_DATA_DIR to be set' };
  let stateDir;
  try { stateDir = realpathSync(join(data, 'ui-state')); } catch { return { error: 'The state folder does not exist' }; }
  let real;
  try { real = realpathSync(resolve(value)); } catch { return { error: 'The --in file does not exist' }; }
  if (!real.startsWith(stateDir + sep)) return { error: '--in must be inside the UI state folder' };
  return { path: real };
}

// True when `p` is `folder` or inside it. Compares resolved paths, and real paths when they exist (a stat, no reads).
function insideFolder(p, folder) {
  const real = (x) => { const r = resolve(x); try { return realpathSync(r); } catch { return r; } };
  const forms = (x) => new Set([resolve(x), real(x)]);
  const dirs = forms(folder);
  for (const c of forms(p)) for (const d of dirs) if (c === d || c.startsWith(d + sep)) return true;
  return false;
}

/**
 * Privacy guard. Under `node --test` (NODE_TEST_CONTEXT is set) a command may run only when a data folder was set on purpose:
 * JOB_SEARCH_DATA_DIR or OWNBUDDY_DATA_DIR. Without one the folder would come from the .job-search-data marker, which is the
 * founder's real data. When only OWNBUDDY_DATA_DIR is set, the career folder is pinned to <OWNBUDDY_DATA_DIR>/career for this
 * process (the layout the web UI itself uses), so the marker is never followed in a test.
 * Returns an error text, or null when the command may run. Changes env only in that pinned case.
 */
export function testContextGuard(env = process.env, repoRoot = resolve(HERE, '..', '..')) {
  if (!env.NODE_TEST_CONTEXT) return null;
  const career = (env.JOB_SEARCH_DATA_DIR || '').trim();
  const life = (env.OWNBUDDY_DATA_DIR || '').trim();
  if (!career && !life) return 'Refusing to run under node --test without JOB_SEARCH_DATA_DIR or OWNBUDDY_DATA_DIR set to a made-up folder';
  const realData = join(resolve(repoRoot), 'data');
  for (const chosen of [career, life, (!career && life) ? join(life, 'career') : '']) {
    if (chosen && insideFolder(chosen, realData)) return 'Refusing to run under node --test on the repo data folder; use a made-up folder';
  }
  if (!career && !(env.JOB_SEARCH_ROOT || '').trim()) env.JOB_SEARCH_DATA_DIR = join(resolve(life), 'career');
  return null;
}

/**
 * @param {{ script: string, dir: 'ui-read'|'ui-write', commands: string[], usage: string, takesIn: boolean }} spec
 * @param {string[]} argv arguments after the script name
 * @returns {Promise<number>} exit code
 */
export async function dispatch(spec, argv) {
  const known = ['--json', '--help', '-h', ...(spec.takesIn ? ['--in', '--dry-run', '--check', '--confirmed'] : [])];
  const valueFlags = spec.takesIn ? ['--in'] : [];
  const flagArgs = argv.slice(1);
  validateFlags(argv[0] && !argv[0].startsWith('-') ? flagArgs : argv, [...known, '--report', '--name', '--to'], spec.usage, { valueFlags: [...valueFlags, '--report', '--name', '--to'], requireOperand: true });
  const cmd = argv[0];
  const json = hasFlag(argv, '--json');
  const say = (obj, text) => console.log(json ? JSON.stringify(obj) : text);
  const refused = testContextGuard();
  if (refused) {
    say({ ok: false, error: refused }, refused);
    return 1;
  }
  if (!cmd || cmd.startsWith('-') || !spec.commands.includes(cmd)) {
    say({ ok: false, error: 'Unknown command' }, `Unknown command.\n${spec.usage}`);
    return 1;
  }
  let inFile = null;
  if (spec.takesIn && hasFlag(argv, '--in')) {
    const r = checkInFile(flagValue(argv, '--in') ?? '');
    if (r.error) {
      say({ ok: false, error: r.error }, r.error);
      return 1;
    }
    inFile = r.path;
  }
  const file = join(HERE, spec.dir, `${cmd}.mjs`);
  if (!existsSync(file)) {
    say({ ok: false, error: 'not built yet' }, 'not built yet');
    return 1;
  }
  const mod = await import(pathToFileURL(file).href);
  const result = await mod.run({ args: argv.slice(1), json, dryRun: hasFlag(argv, '--dry-run'), inFile, dataDir: process.env.OWNBUDDY_DATA_DIR || null });
  say(result, result.ok ? JSON.stringify(result) : String(result.error || 'failed'));
  return result.ok ? 0 : 1;
}
