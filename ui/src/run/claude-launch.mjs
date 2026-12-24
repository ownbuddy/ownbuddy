// Plans one Claude run for the runs manager: the checked argv, the working folder and what to clean up afterwards.
// A kind may say files: false (no data folder note, no --add-dir, and not the job search code folder either: only its own run folder) and tempCwd: true (a fresh empty working folder
// made in the system temp folder and removed when the run ends, so the repo and the data folder never become its context).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CAPS, claudeCliArgs, scopeName, verifyClaudeArgs } from './claude-args.mjs';

// b: what the kind's build returned. opts: { dataDir, jobSearchDir, stateDir }. Throws a plain Error when the argv is refused.
export function planClaudeRun(b, opts, runId) {
  const scope = scopeName(b.scope);
  const files = !CAPS[scope].network && CAPS[scope].files !== false && b.files !== false; // a run with web access gets no personal files
  const dataNote = files ? `The data folder is ${join(opts.dataDir, 'career')}. Read personal files from there. You cannot change any file.\n\n` : '';
  const argv = verifyClaudeArgs(claudeCliArgs({
    scope, prompt: dataNote + b.prompt, addDir: files ? join(opts.dataDir, 'career') : null,
    jobSearchDir: b.files === false ? null : opts.jobSearchDir, runDir: join(opts.stateDir, 'runs', runId), model: b.model, maxTurns: b.maxTurns,
  }), CAPS[scope]);
  if (b.tempCwd !== true) return { argv, cwd: opts.jobSearchDir, cleanup: () => {} };
  const cwd = mkdtempSync(join(tmpdir(), 'ownbuddy-claude-'));
  return { argv, cwd, cleanup: () => { try { rmSync(cwd, { recursive: true, force: true }); } catch { /* a temp folder */ } } };
}
