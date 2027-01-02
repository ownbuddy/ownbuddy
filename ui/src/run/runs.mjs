// The runs manager for long jobs (Claude Code runs and long scripts), one queue with lanes.
// It is the second and last file allowed to start a process (the first is exec.mjs). Three programs only:
// process.execPath with a script on the allow-list of kind 'run', the AI program (or Ownbuddy's own script) of an adapter in providers/, or zsh with a
// script on the short list of shell-launch.mjs (ownbuddy' own scripts/ folder).
// Claude runs never get a write tool (claude-args.mjs). Results become proposals that only listed write kinds can apply, once, after a confirm page.
import { titleOf, keptRun } from '../data/asks.mjs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { kindsFor } from './run-kinds/index.mjs'; import { REGISTRY } from './providers/index.mjs';
import { buildEnv, guardFolder, guardDataFolder } from './exec.mjs';
import { held, HELD } from './hold-state.mjs';
import { listRunFiles, readRunText, PUBLIC, LIMITS, LIVE, loadRuns, planAiRun, capParams, checkProposal, hookExit, hearAiError, nextInLane, killAll, killTree, newRunId, parseEvents, readAiLine, holdTight } from './run-support.mjs';
import { localToday } from '../dates.mjs';
import { settleRun } from './run-settle.mjs';
import { createAiChoice } from './ai-choice.mjs';
import { planNodeRun, planShellRun } from './script-launch.mjs';
import { lanesFrom, readSettings, resolveClaude } from './claude.mjs'; import { screenEnv } from './linux.mjs';
import { lineSplitter } from './stream.mjs';
import { createState, KEEP_RUNS, RUN_ID_RE } from '../state.mjs';

const ACTIVE = new Set(['queued', 'running']);
const LANE_NAMES = ['claude', 'scan', 'browser', 'render', 'audio', 'care'];

// While blocked() (a backup is being put back) only the kind 'restore' starts; resume() goes on with what waited.
// createRuns({ stateDir, jobSearchDir, dataDir, kinds, blocked?, now?, onChange?, claudePath?, timeoutMs?, killGraceMs?, lanes?, providers?, registry? })
// start(kind, params, from?) -> { ok, run } or { ok: false, error, ai? }. from: { after: runId } or { ai } (see ai-choice.mjs). A run is a plain copy, never the stored object.
// Without stateDir, jobSearchDir and dataDir the manager only keeps a list in memory and starts nothing.
export function createRuns(opts = {}) {
  const kinds = opts.kinds || kindsFor({ ...(opts.registry ?? REGISTRY), ...opts.providers });
  const now = opts.now || (() => new Date());
  const state = opts.stateDir ? createState(opts.stateDir) : null;
  const canRun = !!(state && opts.jobSearchDir && opts.dataDir);
  const runs = new Map();
  const live = new Map(); // id -> { child, timer, killTimer }
  const queues = Object.fromEntries(LANE_NAMES.map((l) => [l, []]));
  const running = Object.fromEntries(LANE_NAMES.map((l) => [l, 0]));
  const grace = opts.killGraceMs ?? LIMITS.killGraceMs;
  const blocked = opts.blocked ?? (() => !!opts.dataDir && held(opts.dataDir));
  const ai = createAiChoice({ stateDir: opts.stateDir, providers: opts.providers, registry: opts.registry, runs: { get: (id) => runs.get(id), all: () => [...runs.values()] } });

  const changed = () => { if (typeof opts.onChange === 'function') opts.onChange({ active: [...runs.values()].filter((r) => ACTIVE.has(r.status) && r.lane !== 'care').length }); };
  const copy = (r) => {
    if (!r) return null;
    const c = { ...r, params: { ...r.params } };
    if (r.status === 'queued') c.position = queues[r.lane].indexOf(r.id) + 1;
    return c;
  };
  const persist = (r) => {
    if (!state) return;
    try {
      const meta = { ...Object.fromEntries(PUBLIC.map((k) => [k, r[k] ?? null])), params: capParams(r.params), ...(r.unsent && { unsent: true }), ...(r.inherited && { inherited: true }) };
      state.writeIn(r.id, 'meta.json', `${JSON.stringify(meta, null, 2)}\n`);
    } catch { /* bookkeeping only */ }
  };
  const saveInRun = (id, name, text) => { try { state?.writeIn(id, name, String(text)); return true; } catch { return false; } };
  const old = state ? loadRuns(opts.stateDir, kinds, now) : [];
  const quiet = blocked(); // made while a hold stands: nothing in the folder is changed
  for (const r of old) { if (r.restored) { delete r.restored; if (!quiet) { persist(r); try { kinds[r.kind].ended?.(r, state); } catch { /* pruned later */ } } } runs.set(r.id, r); }
  if (old.length > 0 && !quiet) { try { state.pruneRuns(KEEP_RUNS, undefined, (id) => keptRun(runs.get(id))); } catch { /* ignore */ } } // never makes the state folder by itself

  function laneLimit(lane) {
    if (lane !== 'claude') return 1;
    if (opts.lanes?.claude) return opts.lanes.claude;
    return lanesFrom(opts.stateDir ? readSettings(opts.stateDir) : {});
  }

  function dispatch() {
    if (!canRun) return;
    for (const lane of LANE_NAMES) {
      for (let at; running[lane] < laneLimit(lane) && (at = nextInLane(queues[lane], runs, live, ai.of, opts, dispatch)) >= 0;) {
        if (runs.get(queues[lane][at])?.kind !== 'restore' && blocked()) break; // it waits, also in the file
        const [id] = queues[lane].splice(at, 1);
        const r = runs.get(id);
        if (r && r.status === 'queued') launch(r);
      }
    }
  }

  function finish(r, status, extra = {}) {
    r.status = status;
    r.endedAt = now().toISOString();
    Object.assign(r, extra);
    persist(r);
    changed();
    if (!ACTIVE.has(status)) { try { kinds[r.kind]?.ended?.(copy(r), state); } catch { /* a leftover file is pruned later */ } }
    if (typeof opts.onSettled === 'function' && !ACTIVE.has(status)) { try { opts.onSettled(copy(r)); } catch { /* bookkeeping only */ } }
  }

  function fail(r, message) {
    r.error = String(message).slice(0, 1000);
    r.unsent = true; // refused before any program ran: nothing was sent to any AI
    finish(r, 'failed');
    dispatch();
  }

  function launch(r) {
    const kind = kinds[r.kind];
    r.status = 'running';
    r.startedAt = now().toISOString();
    persist(r);
    changed();
    const env = { dataDir: opts.dataDir, jobSearchDir: opts.jobSearchDir, stateDir: opts.stateDir, runId: r.id, today: opts.today ?? localToday(), state, textOnly: !ai.of(r).can.includes('files') };
    let b;
    try { b = kind.build(r.params, env); } catch { b = { error: 'This run could not be prepared' }; }
    if (!b || b.error) return fail(r, b?.error || 'This run could not be prepared');
    if (typeof b.label === 'string' && b.label) r.label = b.label.slice(0, 200);
    if (Array.isArray(b.warnings) && b.warnings.length) r.warnings = b.warnings.slice(0, 10).map((w) => String(w).slice(0, 300)); // the kind's own notes (posting check)
    if (opts.jobSearchDir && guardFolder(opts.jobSearchDir, process.env)) return fail(r, guardFolder(opts.jobSearchDir, process.env));
    if (opts.dataDir && guardDataFolder(opts.dataDir, process.env)) return fail(r, guardDataFolder(opts.dataDir, process.env));

    let program, argv, agent, input, sent; // agent: the adapter of this run's AI; input: a prompt on stdin; sent: the files packed
    let cwd = opts.jobSearchDir;
    let cleanup = () => {};
    let spawnEnv = { ...buildEnv(opts.dataDir), ...(b.program === 'node' && screenEnv(b.key)) };
    if (b.program === 'claude') {
      if (typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > LIMITS.maxPrompt) return fail(r, 'The prompt is missing or too long');
      const gate = ai.gate(r, b, kind); // never started when this AI cannot do it
      if (gate.error) return fail(r, gate.error); else agent = gate.ai;
      const ap = planAiRun(agent, b, opts, r.id);
      if (ap.error) return fail(r, ap.error);
      ({ program, argv, cwd, cleanup, stdin: input, sent } = ap);
      spawnEnv = ap.env ?? spawnEnv;
      r.cli = agent.id;
      saveInRun(r.id, 'prompt.txt', b.prompt);
    } else if (['node', 'shell', 'setup'].includes(b.program)) {
      const sc = b.program === 'node' ? planNodeRun(b, opts) : planShellRun(b, opts);
      if (sc.error) return fail(r, sc.error);
      ({ program, argv } = sc);
      if (sc.cwd) ({ cwd, env: spawnEnv } = sc);
      r.cli = b.program;
    } else {
      return fail(r, 'This run kind is not built yet');
    }

    let child;
    try {
      child = spawn(program, argv, { cwd, env: spawnEnv, shell: false, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true, windowsHide: true });
    } catch { cleanup(); return fail(r, 'The program could not start'); }
    if (sent?.length) r.sent = sent;
    child.stdin?.on('error', () => {}).end(input); // a program that ended early is reported by its exit code
    if (agent?.strict) holdTight(child);
    running[r.lane] += 1;
    hookExit(child, agent?.removeAtExit && cleanup);
    LIVE.add(child);
    const lv = { child, timer: null, killTimer: null, timedOut: false };
    live.set(r.id, lv);

    const isAi = b.program === 'claude';
    const split = lineSplitter();
    const got = { texts: [], result: null, blocked: false };
    let plain = '';
    let eventBytes = 0;
    let eventText = '';
    let capped = false;
    const flush = () => { if (state && eventText) saveInRun(r.id, 'events.ndjson', eventText); };
    const flushTimer = setInterval(flush, 1000);
    flushTimer.unref?.();
    let stderrTail = '';
    const logEvent = (ev) => {
      if (capped || !state) return;
      const line = `${JSON.stringify(ev)}\n`;
      if (eventBytes + line.length > (opts.maxEventBytes ?? LIMITS.maxEventBytes)) {
        capped = true;
        eventText += '{"type":"note","text":"The log reached its size limit, the rest was dropped."}\n';
        return;
      }
      eventBytes += line.length;
      eventText += line;
    };
    const takeLine = (line) => {
      if (isAi) {
        readAiLine(agent, line, got, logEvent, () => killTree(child, 'SIGKILL'));
      } else if (line.trim()) {
        logEvent({ type: 'line', text: line.slice(0, 2000) });
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      r.lastActivityAt = now().toISOString(); // any output is a sign of life, also the parts that are not logged
      if (!isAi && plain.length < LIMITS.maxOutput) plain += chunk.slice(0, LIMITS.maxOutput - plain.length);
      for (const line of split.push(chunk)) takeLine(line);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { if (!agent?.strict) stderrTail = (stderrTail + chunk).slice(-4000); else hearAiError(agent, chunk, got); }); // of a strict AI nothing of it is kept
    child.on('error', () => { stderrTail = stderrTail || 'The program could not start'; });

    lv.timer = setTimeout(() => {
      lv.timedOut = true;
      killTree(child, 'SIGTERM');
      lv.killTimer = setTimeout(() => killTree(child, 'SIGKILL'), grace);
      lv.killTimer.unref?.();
    }, opts.timeoutMs ?? agent?.timeLimit?.(r.kind) ?? kind.timeoutMs ?? 900000);
    lv.timer.unref?.();

    child.once('close', (code) => {
      clearTimeout(lv.timer);
      clearTimeout(lv.killTimer);
      clearInterval(flushTimer);
      LIVE.delete(child);
      cleanup();
      live.delete(r.id);
      running[r.lane] -= 1;
      for (const line of split.end()) takeLine(line);
      if (stderrTail && !got.blocked) logEvent({ type: 'stderr', text: stderrTail.slice(-1000) });
      flush();
      r.exitCode = typeof code === 'number' ? code : null;
      settle(r, kind, { isAi, code, agent, ...got, plain, stderrTail, timedOut: lv.timedOut });
      dispatch();
    });
  }
  const settle = (r, kind, o) => settleRun({ r, kind, o: { ...o, today: opts.today ?? localToday() }, finish, saveInRun, copy, dataDir: opts.dataDir, jobSearchDir: opts.jobSearchDir, persist, changed, startNext: (k, p) => start(k, p, r), ai: ai.of(r) });

  function killRun(id) {
    const lv = live.get(id);
    if (!lv) return;
    killTree(lv.child, 'SIGTERM');
    lv.killTimer = setTimeout(() => killTree(lv.child, 'SIGKILL'), grace);
    lv.killTimer.unref?.();
  }

  const runFolder = (id) => (state && RUN_ID_RE.test(id) ? join(opts.stateDir, 'runs', id) : null);

  function start(kind, params = {}, parent = null) { // parent: the run that chains here, or what start was told to keep
    if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) return { ok: false, error: 'Unknown run kind' };
    if (kind !== 'restore' && blocked()) return { ok: false, error: HELD, held: true };
    if (kinds[kind].single && [...runs.values()].some((r) => r.kind === kind && ACTIVE.has(r.status))) return { ok: false, error: kinds[kind].single };
    const appRaw = String(params?.application ?? params?.n ?? '');
    const app = /^\d{1,6}$/.test(appRaw) ? Number(appRaw) : null;
    const run = {
      id: newRunId(now), kind, lane: kinds[kind].lane, label: titleOf({ kind, params }).slice(0, 200), params: { ...params }, status: 'queued', createdAt: now().toISOString(),
      startedAt: null, endedAt: null, exitCode: null, cost: null, error: null, application: app, appliedLogId: null, hasProposal: false, cli: null, ai: null,
    };
    const refusal = ai.fix(run, kinds[kind], params, parent);
    if (refusal) return { ok: false, error: refusal, ai: true }; // ai: refused over the choice of AI
    runs.set(run.id, run);
    queues[run.lane].push(run.id);
    persist(run);
    changed();
    const out = copy(run);
    dispatch();
    return { ok: true, run: out };
  }

  const api = {
    resume: dispatch,
    start: (kind, params, from) => start(kind, params, ai.kept(from)), aiFor: (kind) => ai.current(kind),
    // Is the program of Claude gone? Said before a confirm page names a cost.
    claudeMissing: () => !resolveClaude({ stateDir: opts.stateDir, claudePath: opts.claudePath, home: opts.home }).path,
    check: (kind, params, from) => ai.check(kind, params, from, Object.hasOwn(kinds, kind) ? kinds[kind] : null),
    cancel(runId) {
      const r = runs.get(runId);
      if (!r) return { ok: false, error: 'Unknown run' };
      if (!ACTIVE.has(r.status)) return { ok: false, error: 'This run is not active' };
      const q = queues[r.lane];
      if (q.includes(r.id)) q.splice(q.indexOf(r.id), 1);
      const wasRunning = r.status === 'running';
      finish(r, 'cancelled');
      if (wasRunning) killRun(r.id);
      return { ok: true, run: copy(r) };
    },
    get(runId) {
      const c = copy(runs.get(runId));
      if (c && c.status === 'done') c.output = readRunText(runFolder(runId), 'output.md');
      return c;
    },
    list: ({ status } = {}) => [...runs.values()].sort((a, b) => (a.id < b.id ? 1 : -1)).filter((r) => !status || r.status === status).map(copy),
    readFile: (runId, name, max = LIMITS.maxRead) => readRunText(runFolder(runId), name, max),
    files: (runId) => listRunFiles(runFolder(runId)),
    // The parsed events of a run, newest last, at most `limit`.
    events(runId, limit = 300) {
      return parseEvents(this.readFile(runId, 'events.ndjson', LIMITS.maxEventBytes), limit);
    },
    proposal(runId) {
      const text = this.readFile(runId, 'proposal.json');
      if (!text) return null;
      try { return checkProposal(JSON.parse(text)); } catch { return null; }
    },
    // Marks the proposal as taken before it is applied, so it cannot run twice. Returns '' or a plain sentence.
    claimApply(runId) {
      const r = runs.get(runId);
      if (!r) return 'This run is not known.';
      if (r.status !== 'done' || !r.hasProposal) return 'This run has no proposal to apply.';
      if (r.appliedLogId) return 'This proposal was already applied.';
      r.appliedLogId = 'applying';
      persist(r);
      return '';
    },
    finishApply(runId, seq) {
      const r = runs.get(runId);
      if (!r) return;
      r.appliedLogId = !seq?.ok && (!seq || seq.busy || seq.failedAt === 0) ? null : 'applied';
      persist(r);
    },
    trouble: () => ai.trouble(),
    hint: (runId) => ai.of(runs.get(runId)).hint(runs.get(runId)),
    shutdown() { for (const id of [...live.keys()]) killRun(id); },
  };
  return api;
}
