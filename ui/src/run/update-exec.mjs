// The app's only way to run the Ownbuddy updater and to restart itself after an update (allowed next to exec.mjs and runs.mjs
// to start programs). The updater lives in the repository root, scripts/update/update.mjs.
import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';

// The Ownbuddy updater (scripts/update/update.mjs in the repository root): check, update, undo, connect, with --json. Never rejects:
// resolves the parsed answer, or { ok: false, reason }. cmd is one of a fixed list; tasks is a count of running Claude tasks.
const UPDATE_CMDS = ['check', 'update', 'undo', 'status', 'connect'];
export function runUpdater(rootDir, cmd, { tasks = 0, timeoutMs = 15 * 60 * 1000 } = {}) {
  if (!UPDATE_CMDS.includes(cmd) || typeof rootDir !== 'string') return Promise.resolve({ ok: false, reason: 'Unknown update step.' });
  const args = [join(rootDir, 'scripts', 'update', 'update.mjs'), cmd, '--json', ...(cmd === 'update' || cmd === 'undo' ? ['--tasks', String(Math.max(0, Math.floor(Number(tasks) || 0)))] : [])];
  return new Promise((done) => {
    execFile(process.execPath, args, { cwd: rootDir, timeout: timeoutMs, maxBuffer: 1024 * 1024, env: process.env }, (err, stdout) => {
      try { done(JSON.parse(String(stdout).trim().split('\n').pop() || 'null') ?? { ok: false, reason: 'No answer from the updater.' }); }
      catch { done({ ok: false, reason: `The updater stopped: ${String(err?.message ?? 'no answer').split('\n')[0].slice(0, 200)}` }); }
    });
  });
}

// After an update: start a fresh copy of this server (same program, arguments, folder and settings), then this one exits.
// OWNBUDDY_RESTARTED tells the new copy to wait for the port instead of giving up.
export function relaunchServer({ exit = (c) => process.exit(c), delayMs = 800 } = {}) {
  setTimeout(() => {
    const child = spawn(process.execPath, process.argv.slice(1), { cwd: process.cwd(), env: { ...process.env, OWNBUDDY_RESTARTED: '1' }, detached: true, stdio: 'ignore' });
    child.unref();
    exit(0);
  }, delayMs);
}
