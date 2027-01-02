// Runs one allow-listed script (the only file that imports node:child_process): execFile with process.execPath, no shell, a built-from-nothing environment.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { scriptEntry, scriptPath } from './scripts.mjs';
import { checkEntryArgs, readRunFile } from './exec-checks.mjs';
import { leaveShortlist } from '../data/shortlist.mjs';
import { HELD, holdWrites as setHold, holdsAll, writesHeld } from './hold-state.mjs';
import { isWindows, windowsEnv } from './windows.mjs'; import { linuxEnv } from './linux.mjs';
// The kinds live in kinds.mjs (to keep this file short); both are re-exported for the callers, as is the hold's holdWrites.
import { val as kindVal, WRITE_KINDS as KINDS, MAX_VALUE } from './kinds.mjs';

export const val = kindVal;
export const WRITE_KINDS = KINDS;
export const holdWrites = setHold;

export const LIMITS = Object.freeze({
  readTimeoutMs: 20000,
  writeTimeoutMs: 60000,
  killGraceMs: 5000,
  maxStdout: 2 * 1024 * 1024,
  maxStderr: 256 * 1024,
});

function fail(message, extra = {}) {
  return { ok: false, code: null, stdout: '', stderr: '', timedOut: false, durationMs: 0, error: message, ...extra };
}

// Turn the args into a plain string array, or return an error message.
function buildArgv(args) {
  if (!Array.isArray(args)) return { error: 'Arguments must be a list' };
  const argv = [];
  for (const a of args) {
    if (typeof a === 'string') {
      argv.push(a);
      continue;
    }
    if (!a || typeof a !== 'object' || typeof a.value !== 'string') return { error: 'Argument is not text' };
    const v = a.value;
    if (v.length === 0 || v.length > MAX_VALUE) return { error: 'Argument has a bad length' };
    if (v.startsWith('-') && !a.prefix) return { error: 'Argument may not start with a dash' };
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(v)) return { error: 'Argument has control characters' };
    argv.push(`${a.prefix || ''}${v}`);
  }
  return { argv };
}

function realOrNull(p) {
  try { return realpathSync(p); } catch { return null; }
}

// While tests run, only a folder under the real temp folder may be used.
export function guardFolder(jobSearchDir, env) {
  if (!env.NODE_TEST_CONTEXT) return null;
  const tmp = realOrNull(tmpdir());
  const dir = realOrNull(resolve(jobSearchDir));
  if (!tmp || !dir || !(dir + sep).startsWith(tmp + sep)) {
    return 'Refusing to run scripts outside the temp folder while tests run';
  }
  return null;
}

// The same rule for the data folder: while tests run it must sit under the real temp folder,
// so a test can never point a run at the founder's data.
export function guardDataFolder(dataDir, env) {
  if (!env.NODE_TEST_CONTEXT) return null;
  const tmp = realOrNull(tmpdir());
  const dir = realOrNull(resolve(dataDir)); if (!tmp || !dir || !(dir + sep).startsWith(tmp + sep)) {
    return 'Refusing to use a data folder outside the temp folder while tests run';
  }
  return null;
}

export function buildEnv(dataDir, hostEnv = process.env, platform = process.platform) {
  return {
    PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`,
    HOME: hostEnv.HOME || homedir(), USER: hostEnv.USER || '',
    ...(isWindows(platform) && windowsEnv(hostEnv)), ...(platform === 'linux' && linuxEnv(hostEnv)),
    LANG: 'en_US.UTF-8',
    TMPDIR: hostEnv.TMPDIR || tmpdir(),
    JOB_SEARCH_DATA_DIR: join(dataDir, 'career'),
    OWNBUDDY_DATA_DIR: dataDir,
    NO_COLOR: '1',
  };
}

// An AI program asked about itself (version, features, sign in), never with a prompt. Throws when it does not end with 0.
// both: what it wrote on either stream. The error carries status, out and said, for a check that must know why.
export const askProgram = (program, args, env, both) => { const r = spawnSync(program, args, { env, cwd: env.TMPDIR, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'], shell: false }); if (r.status !== 0) throw Object.assign(new Error('refused'), { status: r.status, out: r.stdout ?? '', said: r.stderr ?? '' }); return both ? r.stdout + r.stderr : r.stdout; }; export const askProgramSoon = (program, args, env, ms) => new Promise((ok, no) => { execFile(program, args, { env, cwd: env.TMPDIR, encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', shell: false }, (error, stdout) => (error ? no(error) : ok(stdout))); }); // Soon: without holding up the server

// Never rejects. Resolves { ok, code, stdout, stderr, timedOut, durationMs, error }. opts: jobSearchDir, dataDir, key, args, timeoutMs, killGraceMs, maxStdout, maxStderr.
// Read scripts only; changes go through runWrite and runWriteSequence below.
export function runScript(opts) {
  return runKey(opts, 'read');
}

// One short read script run to the end, with text on its standard input (posting-guard). Same allow list, folder guard and fixed environment as runScript. Returns { ok, stdout }; never throws.
export function runScriptSync({ jobSearchDir, dataDir, key, args = [], input = '', timeoutMs = LIMITS.readTimeoutMs }) {
  const entry = scriptEntry(key);
  if (!entry || entry.kind !== 'read' || typeof jobSearchDir !== 'string' || guardFolder(jobSearchDir, process.env) || checkEntryArgs(entry, args)) return { ok: false, stdout: '' };
  try {
    const stdout = execFileSync(process.execPath, [scriptPath(jobSearchDir, key), ...args], {
      input: String(input), cwd: jobSearchDir, env: buildEnv(dataDir ?? jobSearchDir), encoding: 'utf8', timeout: timeoutMs, maxBuffer: LIMITS.maxStdout * 2, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], shell: false,
    });
    return { ok: true, stdout };
  } catch { return { ok: false, stdout: '' }; }
}

// Like runScriptSync, but a script that exits 1 with a JSON answer (cv-design build says why on stdout) still gives its text. Returns { ok, stdout }; ok is false when the script could not run at all (not on the list, no output, timeout).
export function runScriptAnswer({ jobSearchDir, dataDir, key, args = [], input = '', timeoutMs = 40000 }) {
  const entry = scriptEntry(key);
  if (!entry || entry.kind !== 'read' || typeof jobSearchDir !== 'string' || guardFolder(jobSearchDir, process.env) || checkEntryArgs(entry, args)) return { ok: false, stdout: '' };
  const opts = { input: String(input), cwd: jobSearchDir, env: buildEnv(dataDir ?? jobSearchDir), encoding: 'utf8', timeout: timeoutMs, maxBuffer: LIMITS.maxStdout * 2, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], shell: false };
  try {
    return { ok: true, stdout: execFileSync(process.execPath, [scriptPath(jobSearchDir, key), ...args], opts) };
  } catch (e) {
    return typeof e?.stdout === 'string' && e.stdout.trim() && !e.killed ? { ok: true, stdout: e.stdout } : { ok: false, stdout: '' };
  }
}

// Shared by reads and writes. wantKind is the kind the allow-list must give for the key.
function runKey(opts, wantKind) {
  const { jobSearchDir, dataDir, key, args = [] } = opts || {};
  const entry = scriptEntry(key);
  if (!entry) return Promise.resolve(fail('Unknown script'));
  if (entry.kind !== wantKind) {
    return Promise.resolve(fail(wantKind === 'read' ? 'Only read scripts can run here' : 'Only write scripts can run here'));
  }
  if (typeof jobSearchDir !== 'string' || typeof dataDir !== 'string') return Promise.resolve(fail('Folders missing'));
  const guard = guardFolder(jobSearchDir, process.env) || guardDataFolder(dataDir, process.env);
  if (guard) return Promise.resolve(fail(guard));
  const built = buildArgv(args);
  if (built.error) return Promise.resolve(fail(built.error));
  const missing = checkEntryArgs(entry, built.argv);
  if (missing) return Promise.resolve(fail(missing));

  const timeoutMs = opts.timeoutMs ?? (wantKind === 'write' ? LIMITS.writeTimeoutMs : LIMITS.readTimeoutMs);
  const killGraceMs = opts.killGraceMs ?? LIMITS.killGraceMs;
  const maxStdout = opts.maxStdout ?? LIMITS.maxStdout;
  const maxStderr = opts.maxStderr ?? LIMITS.maxStderr;
  const started = Date.now();

  return new Promise((done) => {
    let timedOut = false;
    let tooMuch = false;
    let stderrBytes = 0;
    let killTimer = null;
    const child = execFile(
      process.execPath,
      [scriptPath(jobSearchDir, key), ...built.argv],
      { cwd: jobSearchDir, env: buildEnv(dataDir), maxBuffer: maxStdout, encoding: 'utf8', windowsHide: true },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        clearTimeout(killTimer);
        const durationMs = Date.now() - started;
        const base = { stdout: stdout || '', stderr: stderr || '', durationMs, timedOut };
        if (timedOut) return done({ ok: false, code: null, ...base, error: 'The script took too long' });
        if (tooMuch || (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')) {
          return done({ ok: false, code: null, ...base, stdout: '', error: 'The script printed too much' });
        }
        if (err) {
          const code = typeof err.code === 'number' ? err.code : null;
          return done({ ok: false, code, ...base, error: code === null ? 'The script could not start' : 'The script reported a problem' });
        }
        return done({ ok: true, code: 0, ...base, error: null });
      },
    );
    if (typeof opts.stdin === 'string') child.stdin?.on('error', () => {});
    if (typeof opts.stdin === 'string') child.stdin?.end(opts.stdin);
    child.stderr?.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxStderr && !tooMuch) {
        tooMuch = true;
        child.kill('SIGKILL');
      }
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), killGraceMs);
    }, timeoutMs);
  });
}

// ---- write scripts: one write at a time in the whole UI. A second one is refused, not queued.
let writing = false;
export const BUSY_MESSAGE = 'Another change is running, try again in a moment';
export const isWriting = () => writing;
export function isWriteBusy() { return writing || holdsAll(); }
const refusal = (dataDir) => (writesHeld(dataDir) ? HELD : writing ? BUSY_MESSAGE : ''); // why a change cannot start, or ''

function firstLine(text) {
  return (String(text || '').split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 300);
}

function parseJson(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }
}

// One plain sentence for what a ui-write script reported. Changed is true only when something really changed.
function uiWriteSentence(d) {
  if (typeof d.sentence === 'string' && d.sentence) return d.sentence.slice(0, 400);
  if (typeof d.added === 'number') {
    const skipped = typeof d.skipped === 'number' && d.skipped > 0 ? `, ${d.skipped} already there` : '';
    return d.added > 0 ? `Added ${d.added}${skipped}.` : `Nothing was added${skipped}.`;
  }
  if (d.changed === false) return d.deduped ? 'That is already saved. Nothing changed.' : 'Nothing changed.';
  return d.num !== undefined && d.reportFile ? `Saved report ${d.num}.` : d.pdf ? 'Saved the PDF.' : 'Saved.';
}

// Adds what the pages read: data (parsed JSON or null), changed, message.
// key is the script key of the kind; the ui-write answers are JSON and are turned into a plain sentence.
function describe(kind, r, key = '') {
  const viaUiWrite = key === 'uiWrite';
  const data = viaUiWrite || ['setStatus', 'markPdfReady', 'followupLog', 'followupSnooze', 'followupClear', 'followupSeed', 'followupRemove'].includes(kind) ? parseJson(r.stdout) : null;
  let out = { ...r, data, changed: false, message: '' };
  if (r.ok) {
    out.changed = data ? (key === 'followupSeed' ? data.seeded === true : data.changed !== false) : true;
    out.message = viaUiWrite && data ? uiWriteSentence(data) : firstLine(r.stdout);
    return out;
  }
  // inbox-skip exits 3 when the row already has that checkbox: nothing to do, not a failure.
  if (kind === 'inboxSkip' && r.code === 3) {
    return { ...out, ok: true, error: null, changed: false, message: firstLine(r.stdout) };
  }
  out.message = (data && typeof data.error === 'string' ? data.error : '') || firstLine(r.stderr) || firstLine(r.stdout) || r.error || '';
  if (r.timedOut) out.message = 'The script took too long; the change may or may not have been applied';
  return out;
}

// Runs one write without taking the lock. Never rejects.
async function runWriteUnlocked(opts) {
  const { kind, params = {} } = opts || {};
  if (typeof kind !== 'string' || !Object.hasOwn(WRITE_KINDS, kind)) return describe('', fail('Unknown change'));
  const built = WRITE_KINDS[kind](params || {});
  if (built.error) return describe(kind, fail(built.error));
  let stdin;
  if (built.stdinFile) {
    const f = readRunFile(opts.dataDir, built.stdinFile);
    if (f.error) return describe(kind, fail(f.error));
    stdin = f.text;
  }
  const r = await runKey({ ...opts, key: built.key, args: built.args, stdin }, 'write');
  return describe(kind, r, built.key);
}

// opts: jobSearchDir, dataDir, kind (a key of WRITE_KINDS), params, timeoutMs (tests).
// A write asked while another runs is refused: { ok: false, busy: true, error: BUSY_MESSAGE }.
export async function runWrite(opts) {
  const no = refusal(opts?.dataDir);
  if (no) return { ...describe('', fail(no)), busy: true };
  writing = true;
  try {
    return await runWriteUnlocked(opts);
  } finally {
    writing = false;
  }
}

// A dry run changes nothing, so it does not take the write lock and never says "busy". Refused unless params.dryRun is true.
export function runDryRun(opts) {
  if (!opts || !opts.params || opts.params.dryRun !== true) return Promise.resolve(describe('', fail('Only a dry run can run here')));
  return runWriteUnlocked(opts);
}

// Several changes one after another inside one lock. Stops at the first failure.
// steps: [{ kind, params }]. Returns { ok, busy, results, changed, failedAt, failed } where
// changed lists the steps that really changed something (kind and params) and failedAt is the
// index of the failed step (or null). Steps after the failure are not run.
export async function runWriteSequence(steps, opts) {
  const out = { ok: true, busy: false, results: [], changed: [], failedAt: null, failed: null };
  const no = refusal(opts?.dataDir);
  if (no) return { ...out, ok: false, busy: true, failedAt: null, failed: describe('', fail(no)) };
  if (!Array.isArray(steps) || steps.length === 0) return { ...out, ok: false, failed: describe('', fail('Nothing to do')) };
  writing = true;
  try {
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i] || {};
      const r = await runWriteUnlocked({ ...opts, kind: step.kind, params: step.params });
      out.results.push(r);
      if (!r.ok) {
        out.ok = false;
        out.failedAt = i;
        out.failed = r;
        break;
      }
      if (r.changed) out.changed.push({ kind: step.kind, params: step.params });
      if (step.kind === 'saveEvaluation' && opts.dataDir) leaveShortlist(opts.dataDir, r.stdout);
    }
    return out;
  } finally {
    writing = false;
  }
}
