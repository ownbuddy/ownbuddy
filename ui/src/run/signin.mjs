// The one Claude sign in the app can have open. It starts `claude auth login --claudeai` without a shell, and the program opens
// the person's own browser. Ownbuddy never keeps what the program prints: it only looks for one fixed sentence (the program
// asking for a code). No password, code, token or sign in address is stored, shown or logged.
// createSignIn({ stateDir, dataDir, getRuns, claudePath?, timeoutMs? }) -> { get, start(runId), cancel, forget }
// get() -> { phase, runId, checkId }. phase: idle | waiting | confirming | done | failed | needs-code | timeout | cancelled | missing
// codexFacts() -> { installed, lockable, signedIn }, for the Settings page.
//
// startCodex(runId) does the same for Codex, only when its adapter is given (codex: it is in the registry). get() then also
// has ai: 'codex', and phase may be api-key or unsigned. It starts `codex login` in an empty folder, reads nothing it prints, and writes
// nothing to it. `codex login status` decides: its words are looked at once and dropped. Both commands get a new empty Codex
// folder, so they load nothing that a run could have written. Only a good sign in is then moved to Ownbuddy's own folder.
//
// startCopilot(runId, ownPort) does the same for Copilot (copilot: its adapter). The block keeps Copilot from opening a
// browser, so it prints GitHub's address; that one address is checked (copilot-address.mjs), held in memory only, and
// given to the page by copilotAddress(). get() then has ai: 'copilot', and phase may be unsigned, old, new, no-lock,
// space or backup. When Copilot ends well, only its sign in file is kept, without being opened.
// One sign in at a time across all AIs.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { buildEnv } from './exec.mjs';
import { resolveClaude } from './claude.mjs';
import { accountOf } from './providers/codex.mjs';
import { hasSignIn } from './codex-home.mjs';
import { forgetCodexCheck } from '../data/codex-state.mjs';
import { forgetCopilotCheck, noteSignedOut } from '../data/copilot-state.mjs';
import { addressesIn, goodAddress } from './copilot-address.mjs';
import * as COPILOT from './providers/copilot-words.mjs';
import { hookExit, killTree, LIVE, realOrNull } from './run-support.mjs';

export const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
export const BUSY = ['waiting', 'confirming'];
const NEEDS_CODE = /can.?t return the sign-?in to claude code automatically|paste the code shown/i;
const COPILOT_PHASE = { [COPILOT.UNSIGNED]: 'unsigned', [COPILOT.TOO_OLD]: 'old', [COPILOT.TOO_NEW]: 'new', [COPILOT.CANNOT_LOCK]: 'no-lock', [COPILOT.NO_SPACE]: 'space', [COPILOT.NOT_EXCLUDED]: 'backup' };
const DESKTOP = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']; // Linux needs these to open a browser

export function createSignIn({ stateDir, dataDir, jobSearchDir, getRuns, claudePath, codex, copilot, timeoutMs = SIGN_IN_TIMEOUT_MS }) {
  let now = { phase: 'idle', runId: '', checkId: '' };
  let child = null;
  let timer = null;
  let address = ''; // GitHub's page for the open Copilot sign in: in memory only
  let asking = null; // the Copilot sign in that is being made ready
  codex?.signIn.clear();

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
    address = '';
    asking = null;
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

  // While tests run, only a made-up program in the temp folder.
  function forbidden(path) {
    if (!process.env.NODE_TEST_CONTEXT) return false;
    const tmp = realOrNull(tmpdir());
    const real = realOrNull(path);
    return !tmp || !real || !(real + sep).startsWith(tmp + sep);
  }

  function start(runId = '') {
    if (BUSY.includes(now.phase)) { if (runId && !now.ai) now = { ...now, runId }; return; } // only one at a time
    now = { phase: 'idle', runId: runId || (now.ai ? '' : now.runId), checkId: '' };
    const found = resolveClaude({ stateDir, claudePath });
    if (!found.path) { now.phase = 'missing'; return; }
    if (forbidden(found.path)) { now.phase = 'failed'; return; }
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

  // Runs one codex command in a new empty folder, with a time limit. then(code) only if nothing else ended it; over() if
  // something else did.
  function codexStep(path, args, stage, stdio, limit, late, then, over) {
    let c;
    try {
      const folder = mkdtempSync(join(tmpdir(), 'ownbuddy-codex-signin-'));
      c = spawn(path, args, { cwd: folder, env: codex.signIn.environment(folder, stage), shell: false, stdio, detached: true, windowsHide: true });
      c.once('close', () => { LIVE.delete(c); rmSync(folder, { recursive: true, force: true }); });
    } catch { end('failed'); over(); return null; }
    hookExit();
    LIVE.add(c);
    c.once('exit', () => killTree(c, 'SIGKILL')); // nothing it started stays behind
    child = c;
    timer = setTimeout(() => end(late), limit);
    timer.unref?.();
    c.on('error', () => { if (child === c) end('failed'); });
    c.once('close', (code) => {
      if (child !== c) { over(); return; }
      child = null;
      clearTimeout(timer);
      then(code);
    });
    return c;
  }

  function startCodex(runId = '') {
    if (!codex) return;
    if (BUSY.includes(now.phase)) { if (runId && now.ai === 'codex') now = { ...now, runId }; return; }
    now = { phase: 'idle', runId: runId || (now.ai === 'codex' ? now.runId : ''), checkId: '', ai: 'codex' };
    const { path } = codex.find({ stateDir });
    if (!path) { now.phase = 'missing'; return; }
    if (forbidden(path)) { now.phase = 'failed'; return; }
    let stage;
    try { stage = codex.signIn.folder(path); } catch (e) { now.phase = /not signed by OpenAI/.test(e.message) ? 'unsigned' : 'failed'; return; }
    const over = () => rmSync(stage, { recursive: true, force: true });
    const ended = (phase) => { now = { ...now, phase }; over(); };
    now.phase = 'waiting';
    codexStep(path, codex.signIn.login, stage, 'ignore', timeoutMs, 'timeout', (code) => {
      if (code !== 0) { ended('failed'); return; }
      now = { ...now, phase: 'confirming' };
      let said = '';
      const c = codexStep(path, codex.signIn.status, stage, ['ignore', 'pipe', 'pipe'], 30000, 'failed', (status) => {
        let account = status === 0 ? accountOf(said) : '';
        said = '';
        if (account === 'chatgpt') { try { codex.signIn.keep(stage); } catch { account = ''; } }
        ended(account === 'chatgpt' ? 'done' : account === 'api-key' ? 'api-key' : 'failed');
        if (account !== 'chatgpt') return;
        forgetCodexCheck(stateDir); // then the one small test of the new sign in
        const r = getRuns()?.start('codex-check', {});
        now = { ...now, checkId: r?.ok ? r.run.id : '' };
      }, over);
      for (const out of [c?.stdout, c?.stderr]) out?.on('data', (d) => { if (said.length < 20000) said += d; });
    }, over);
  }

  // Starts `copilot login` in the block and looks for GitHub's address in what it writes. Nothing else of it is kept.
  function copilotLogin(job, ownPort) {
    let c;
    try { c = spawn(job.program, job.argv, { cwd: job.cwd, env: job.env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], detached: true, windowsHide: true }); } catch { job.over(); end('failed'); return; }
    hookExit(c, job.over);
    LIVE.add(c);
    c.once('exit', () => killTree(c, 'SIGKILL'));
    child = c;
    for (const out of [c.stdout, c.stderr]) {
      let tail = '';
      out.setEncoding('utf8');
      out.on('data', (d) => {
        if (child !== c) return;
        tail = (tail + d).slice(-4000);
        for (const found of addressesIn(tail)) {
          if (!goodAddress(found, ownPort) || (address && address !== found)) { tail = ''; end('failed'); return; }
          address = found;
        }
      });
    }
    c.on('error', () => { if (child === c) end('failed'); });
    c.once('close', (code) => {
      LIVE.delete(c);
      if (child !== c) { job.over(); return; }
      child = null;
      clearTimeout(timer);
      address = '';
      let phase = code === 0 ? 'done' : 'failed';
      if (phase === 'done') { try { job.keep(); } catch (e) { phase = COPILOT_PHASE[e.message] ?? 'failed'; } }
      job.over();
      now = { ...now, phase };
      if (phase !== 'done') return;
      forgetCopilotCheck(stateDir); // then the one small test of the new sign in
      const r = getRuns()?.start('copilot-check', {});
      now = { ...now, checkId: r?.ok ? r.run.id : '' };
    });
  }

  function startCopilot(runId = '', ownPort = 0) {
    if (!copilot) return;
    if (BUSY.includes(now.phase)) { if (runId && now.ai === 'copilot') now = { ...now, runId }; return; }
    now = { phase: 'idle', runId: runId || (now.ai === 'copilot' ? now.runId : ''), checkId: '', ai: 'copilot' };
    const opts = { stateDir, dataDir, jobSearchDir };
    const { path, state } = copilot.find(opts);
    if (!path) { now.phase = 'missing'; return; }
    if (state !== 'ok') { now.phase = state; return; }
    if (forbidden(path)) { now.phase = 'failed'; return; }
    now.phase = 'waiting';
    timer = setTimeout(() => end('timeout'), timeoutMs);
    timer.unref?.();
    const mine = asking = {};
    const go = () => {
      if (asking !== mine) return; // cancelled, or out of time, while Copilot was asked its version
      asking = null;
      let job;
      try { job = copilot.signIn.start(opts); } catch (e) { clearTimeout(timer); end(COPILOT_PHASE[e.message] ?? 'failed'); return; }
      copilotLogin(job, ownPort);
    };
    let wait = null;
    try { wait = copilot.prepare(opts); } catch { /* start() says why */ }
    if (wait) wait.then(go); else go();
  }

  return {
    get: () => ({ ...now }),
    startCopilot,
    hasCopilot: !!copilot,
    copilotAddress: () => address,
    copilotFacts: () => copilot.facts({ stateDir }), // files only; only when hasCopilot
    copilotProgram: () => copilot?.used({ stateDir }) ?? '',
    // Removes Ownbuddy's stored sign in, after every Copilot task was cancelled. The permission at GitHub stays.
    async copilotSignOut() {
      if (BUSY.includes(now.phase) && now.ai === 'copilot') end('cancelled');
      const runs = getRuns();
      for (const r of runs?.list() ?? []) if (r.ai === 'copilot' && r.lane === 'claude' && ['queued', 'running'].includes(r.status)) runs.cancel(r.id);
      await copilot.signIn.out();
      if (now.ai === 'copilot') now = { phase: 'idle', runId: '', checkId: '' };
      noteSignedOut(stateDir, copilot.facts({ stateDir }).program);
    },
    start,
    startCodex,
    hasCodex: !!codex,
    // Files only: starts nothing. Only when hasCodex.
    codexFacts: () => {
      const installed = !!codex.find({ stateDir }).path;
      return { installed, lockable: installed && !codex.notReady({ stateDir }), signedIn: hasSignIn(codex.signIn.environment('', '').HOME) };
    },
    cancel() { if (BUSY.includes(now.phase)) end('cancelled'); },
    forget() { now = { ...now, runId: '' }; }, // after Try again, so one failed run is not started twice
  };
}
