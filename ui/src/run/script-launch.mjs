// How the runs manager starts a script: a job search script of kind 'run' with node, or one of ownbuddy' own shell jobs.
// The shell jobs live in ownbuddy' own scripts/ folder (not the job search one), on a fixed list:
// a key maps to a file name and an exact number of arguments. Nothing from a request is used as a path:
// every argument is checked, and one that is a path must sit inside the data folder.
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEnv } from './exec.mjs';
import { planSetupRun } from './setup-commands.mjs';
import { checkEntryArgs } from './exec-checks.mjs';
import { flattenArgs } from './run-support.mjs';
import { scriptEntry, scriptPath } from './scripts.mjs';

// b: { key, args } for a job search script of kind 'run'. Returns { program, argv } or { error }.
// ownbuddy' own node jobs in ui/tools, on a fixed list. Their only arguments are words and dates.
export const UI_SCRIPTS = Object.freeze({ morningBrief: 'morning-brief.mjs', careBackup: 'care-backup.mjs', careRestore: 'care-restore.mjs' });
const UI_TOOLS = fileURLToPath(new URL('../../tools/', import.meta.url));
export function planNodeRun(b, { jobSearchDir }) {
  if (typeof b?.key === 'string' && Object.hasOwn(UI_SCRIPTS, b.key)) {
    const args = b.args ?? [];
    if (!Array.isArray(args) || args.length > 4 || args.some((a) => typeof a !== 'string' || !/^(?:--[a-z]+|\d{4}-\d{2}-\d{2})$/.test(a))) return { error: 'The script was given arguments it does not take' };
    return { program: process.execPath, argv: [join(UI_TOOLS, UI_SCRIPTS[b.key]), ...args] };
  }
  const entry = scriptEntry(b.key);
  if (!entry || entry.kind !== 'run') return { error: 'That script is not on the list of long jobs' };
  const flat = flattenArgs(b.args ?? []);
  if (flat.error) return { error: flat.error };
  const missing = checkEntryArgs(entry, flat.argv);
  if (missing) return { error: missing };
  return { program: process.execPath, argv: [scriptPath(jobSearchDir, b.key), ...flat.argv] };
}

export const SHELL_SCRIPTS = Object.freeze({
  // notes-recording.sh <recording> <output folder> <language>: keeps only the sound of a video, then runs transcribe.sh (Whisper on this Mac).
  notesRecording: Object.freeze({ file: 'notes-recording.sh', args: 3 }),
});
const SHELL = '/bin/zsh'; // createRuns({ shell }) may name another one: tests only, since the GitHub check runs on Linux without zsh

// b: { key, args }. Returns { program, argv, cwd, env } or { error }.
export function planShellRun(b, opts) {
  if (b.program === 'setup') return planSetupRun(b, opts);
  const { jobSearchDir, dataDir, shell } = opts;
  const entry = typeof b?.key === 'string' && Object.hasOwn(SHELL_SCRIPTS, b.key) ? SHELL_SCRIPTS[b.key] : null;
  if (!entry) return { error: 'That script is not on the list of long jobs' };
  const args = b.args;
  const data = resolve(dataDir) + sep;
  // eslint-disable-next-line no-control-regex
  const badArg = (a) => typeof a !== 'string' || !a || a.length > 1000 || a.startsWith('-') || /[\u0000-\u001f\u007f]/.test(a) || (a.startsWith('/') && !(resolve(a) + sep).startsWith(data));
  if (!Array.isArray(args) || args.length !== entry.args || args.some(badArg)) return { error: 'The script was given arguments it does not take' };
  const rootDir = dirname(resolve(jobSearchDir));
  const env = buildEnv(dataDir);
  env.PATH = `/opt/homebrew/bin:/usr/local/bin:${env.PATH}`; // ffmpeg and python from Homebrew, used when they are there
  if (process.env.OWNBUDDY_WHISPER_VENV) env.OWNBUDDY_WHISPER_VENV = process.env.OWNBUDDY_WHISPER_VENV; // tests only
  return { program: shell || SHELL, argv: [join(rootDir, 'scripts', entry.file), ...args], cwd: rootDir, env };
}
