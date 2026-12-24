// The one Claude sign in the app can have open. It starts `claude auth login --claudeai` without a shell, and the program opens
// the person's own browser. Ownbuddy never keeps what the program prints: it only looks for one fixed sentence (the program
// asking for a code). No password, code, token or sign in address is stored, shown or logged.
// createSignIn({ stateDir, dataDir, getRuns, claudePath?, timeoutMs? }) -> { get, start(runId), cancel, forget }
// get() -> { phase, runId, checkId }. phase: idle | waiting | confirming | done | failed | needs-code | timeout | cancelled | missing
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { buildEnv } from './exec.mjs';
import { resolveClaude } from './claude.mjs';
import { hookExit, killTree, LIVE, realOrNull } from './run-support.mjs';

export const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
export const BUSY = ['waiting', 'confirming'];
const NEEDS_CODE = /can.?t return the sign-?in to claude code automatically|paste the code shown/i;
const DESKTOP = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']; // Linux needs these to open a browser

export function createSignIn({ stateDir, dataDir, getRuns, claudePath, timeoutMs = SIGN_IN_TIMEOUT_MS }) {
  let now = { phase: 'idle', runId: '', checkId: '' };
  let child = null;
  let timer = null;

  function launch(path, args) {
    const env = buildEnv(dataDir);
    for (const k of DESKTOP) if (process.env[k]) env[k] = process.env[k];
    // stdin stays open and nothing is ever written to it, so a question from the program waits until Cancel or the time limit.
    const c = spawn(path, args, { cwd: tmpdir(), env, shell: false, stdio: ['pipe', 'pipe', 'pipe'], detached: true, windowsHide: true });
    hookExit();
    LIVE.add(c);
    c.stdin.on('error', () => {});
    c.once('close', () => LIVE.delete(c));
    return c;
  }

  // Ends the program that is running, if any, and says why.
  function end(phase) {
    const c = child;
    child = null;
    clearTimeout(timer);
    now = { ...now, phase };
    if (c) killTree(c, 'SIGKILL');
  }

  // The program says it worked. `claude auth status` confirms it (only loggedIn is read), then the small check runs.
  function confirm(path) {
    now = { ...now, phase: 'confirming' };
    let out = '';
    let c;
    try { c = launch(path, ['auth', 'status']); } catch { end('failed'); return; }
    child = c;
    timer = setTimeout(() => end('failed'), 30000);
    timer.unref?.();
    c.stdout.on('data', (d) => { if (out.length < 20000) out += d; });
    c.stderr.resume();
    c.on('error', () => { if (child === c) end('failed'); });
    c.once('close', () => {
      if (child !== c) return;
      let loggedIn;
      try { loggedIn = JSON.parse(out).loggedIn; } catch { loggedIn = undefined; }
      if (loggedIn === false) { end('failed'); return; }
      end('done');
      const r = getRuns()?.start('claude-check', {});
      now = { ...now, checkId: r?.ok ? r.run.id : '' };
    });
  }

  function start(runId = '') {
    if (BUSY.includes(now.phase)) { if (runId) now = { ...now, runId }; return; } // only one at a time
    now = { phase: 'idle', runId: runId || now.runId, checkId: '' };
    const found = resolveClaude({ stateDir, claudePath });
    if (!found.path) { now.phase = 'missing'; return; }
    if (process.env.NODE_TEST_CONTEXT) { // while tests run, only a made-up program in the temp folder
      const tmp = realOrNull(tmpdir());
      const real = realOrNull(found.path);
      if (!tmp || !real || !(real + sep).startsWith(tmp + sep)) { now.phase = 'failed'; return; }
    }
    let c;
    try { c = launch(found.path, ['auth', 'login', '--claudeai']); } catch { now.phase = 'failed'; return; }
    child = c;
    now.phase = 'waiting';
    timer = setTimeout(() => end('timeout'), timeoutMs);
    timer.unref?.();
    let tail = '';
    const look = (d) => {
      if (child !== c) return;
      tail = (tail + d).slice(-600);
      if (NEEDS_CODE.test(tail)) { tail = ''; end('needs-code'); }
    };
    c.stdout.on('data', look);
    c.stderr.on('data', look);
    c.on('error', () => { if (child === c) end('failed'); });
    c.once('close', (code) => {
      if (child !== c) return;
      child = null;
      clearTimeout(timer);
      tail = '';
      if (code === 0) confirm(found.path);
      else now = { ...now, phase: 'failed' };
    });
  }

  return {
    get: () => ({ ...now }),
    start,
    cancel() { if (BUSY.includes(now.phase)) end('cancelled'); },
    forget() { now = { ...now, runId: '' }; }, // after Try again, so one failed run is not started twice
  };
}
