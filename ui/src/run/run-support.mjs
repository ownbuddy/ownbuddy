// Small pieces of the runs manager: ids, killing a process group, argument checks, proposal checks.
import { keptRun } from '../data/asks.mjs';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { isValidName, KEEP_RUNS, newId, RUN_ID_RE } from '../state.mjs';
import { WRITE_KINDS } from './kinds.mjs';
import { packPrompt } from './pack.mjs';
import { NEXT_STEP } from './ai-choice.mjs';

export const LIMITS = Object.freeze({
  maxEventBytes: 5 * 1024 * 1024,
  maxOutput: 2 * 1024 * 1024,
  maxPrompt: 100000,
  killGraceMs: 5000,
  maxParamText: 20000,
  maxRead: 400000,
});

export const newRunId = newId;

export function realOrNull(p) { try { return realpathSync(p); } catch { return null; } }

// The program of an AI run, as its adapter finds and plans it: { error }, or { program, argv, cwd, cleanup, env?, stdin? }.
export function planAiRun(agent, task, opts, runId) {
  let b = task;
  const found = agent.find(opts);
  if (!found.path) return { error: agent.missing };
  if (process.env.NODE_TEST_CONTEXT) {
    const tmp = realOrNull(tmpdir());
    const real = realOrNull(found.path);
    if (!tmp || !real || !(real + sep).startsWith(tmp + sep)) return { error: 'Refusing to run a program outside the temp folder while tests run' };
  }
  // An AI that cannot open files gets their text added to the prompt. Never one that can: Claude is not packed for.
  let sent; // what was packed: names, sizes and fingerprints, kept with the run
  if (b.pack && !agent.can.includes('files') && b.pack.files.length + b.pack.modes.length > 0) {
    const packed = packPrompt({ prompt: b.prompt, pack: b.pack, careerDir: join(opts.dataDir, 'career'), codeDir: opts.jobSearchDir, limit: agent.maxPrompt ?? LIMITS.maxPrompt });
    if (packed.error) return { error: packed.error };
    b = { ...b, prompt: packed.prompt };
    ({ sent } = packed);
  }
  let plan;
  try { plan = { ...agent.plan(b, opts, runId) }; } catch (e) { return { error: e.message }; }
  // node: the adapter's path is a script of Ownbuddy itself, so node is the program and that script its first argument.
  return agent.node ? { ...plan, sent, program: process.execPath, argv: [found.path, ...plan.argv] } : { ...plan, sent, program: found.path };
}

// Every child is killed when the server stops.
export const LIVE = new Set();
let hooked = false;
export function killTree(child, sig) {
  try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* already gone */ } }
}
export function killAll() { for (const c of LIVE) killTree(c, 'SIGKILL'); }
export function hookExit() {
  if (hooked) return;
  hooked = true;
  process.on('exit', killAll);
  for (const sig of ['SIGINT', 'SIGTERM']) {
    if (process.listenerCount(sig) === 0) process.on(sig, () => { killAll(); process.exit(sig === 'SIGINT' ? 130 : 143); });
  }
}

// Plain text arguments only: a string, or { value, prefix }.
export function flattenArgs(args) {
  if (!Array.isArray(args)) return { error: 'The arguments must be a list' };
  const argv = [];
  for (const a of args) {
    if (typeof a === 'string') { argv.push(a); continue; }
    if (!a || typeof a.value !== 'string' || a.value.length === 0 || a.value.length > 4000) return { error: 'An argument is not text' };
    if (a.value.startsWith('-') && !a.prefix) return { error: 'An argument may not start with a dash' };
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(a.value)) return { error: 'An argument has control characters' };
    argv.push(`${a.prefix || ''}${a.value}`);
  }
  return { argv };
}

// A proposal is { title, sentence, steps: [{ kind, params }] } with only listed write kinds. Returns it clean, or null.
export function checkProposal(p) {
  if (!p || typeof p !== 'object' || typeof p.title !== 'string' || typeof p.sentence !== 'string' || !Array.isArray(p.steps)) return null;
  if (p.steps.length === 0 || p.steps.length > 10) return null;
  const steps = [];
  for (const s of p.steps) {
    if (!s || typeof s.kind !== 'string' || !Object.hasOwn(WRITE_KINDS, s.kind)) return null;
    steps.push({ kind: s.kind, params: s.params && typeof s.params === 'object' && !Array.isArray(s.params) ? s.params : {} });
  }
  return { title: p.title.slice(0, 200), sentence: p.sentence.slice(0, 1000), steps };
}

// The lines of a run's event log as objects, the newest `limit`; a damaged line is skipped.
export function parseEvents(text, limit) {
  if (!text) return [];
  const out = [];
  for (const l of text.split('\n')) { if (l) try { out.push(JSON.parse(l)); } catch { /* skip */ } }
  return out.slice(-limit);
}

export function capParams(params) {
  const out = {};
  for (const [k, v] of Object.entries(params || {})) out[k] = typeof v === 'string' ? v.slice(0, LIMITS.maxParamText) : v;
  return out;
}


export const STATUSES = Object.freeze(['queued', 'running', 'done', 'failed', 'cancelled', 'interrupted']);
export const PUBLIC = ['id', 'kind', 'lane', 'label', 'status', 'createdAt', 'startedAt', 'lastActivityAt', 'endedAt', 'exitCode', 'cost', 'error', 'application', 'appliedLogId', 'hasProposal', 'cli', 'ai', 'message', 'warnings', 'sent'];

// Reads the old runs from the state folder: the newest 300, and every older one that holds a conversation with the person. Anything left queued or running is now Interrupted
// and comes back with restored: true so the caller saves it.
export function loadRuns(stateDir, kinds, now) {
  const base = join(stateDir, 'runs');
  let names = [];
  try { if (!lstatSync(base).isSymbolicLink()) names = readdirSync(base).filter((n) => RUN_ID_RE.test(n)).sort(); } catch { return []; }
  const out = [];
  for (const [at, id] of names.entries()) {
    try {
      const m = JSON.parse(readFileSync(join(base, id, 'meta.json'), 'utf8'));
      if (!m || m.id !== id || !STATUSES.includes(m.status) || !Object.hasOwn(kinds, m.kind)) continue;
      if (at < names.length - KEEP_RUNS && !keptRun(m)) continue;
      const r = { ...Object.fromEntries(PUBLIC.map((k) => [k, m[k] ?? null])), ...(m.unsent === true && { unsent: true }), ...(m.inherited === true && { inherited: true }), params: m.params && typeof m.params === 'object' ? m.params : {} };
      // saved before there was a choice of AI: it was Claude, and a follow-up or "Try again" stays with Claude
      if (!Object.hasOwn(m, 'ai') && (kinds[m.kind].lane === 'claude' || Object.hasOwn(NEXT_STEP, m.kind))) r.ai = 'claude';
      if (r.status === 'queued' || r.status === 'running') { r.status = 'interrupted'; r.endedAt = now().toISOString(); r.error = 'The server stopped while this run was active.'; r.restored = true; }
      out.push(r);
    } catch { /* damaged folder: skipped */ }
  }
  return out;
}

// One file of a run folder: a plain file name, never a symlink, capped. Text or null.
export function readRunText(dir, name, max = LIMITS.maxRead) {
  if (!dir || !isValidName(name)) return null;
  try {
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    const text = readFileSync(p, 'utf8');
    return text.length > max ? text.slice(0, max) : text;
  } catch { return null; }
}
export function listRunFiles(dir) {
  try { return readdirSync(dir).filter(isValidName).sort(); } catch { return []; }
}
