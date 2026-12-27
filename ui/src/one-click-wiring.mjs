// Wires the one click apply orchestrator into the app: one instance per app, the settle hook, the start up recovery,
// the 3 second tick, and the progress page wrapper (unknown job = 404). A throw in any of these never reaches the server.
import { join } from 'node:path';
import { createOneClick } from './run/one-click.mjs';
import { createState, RUN_ID_RE } from './state.mjs';
import { runWriteSequence } from './run/exec.mjs';
import { held } from './run/hold-state.mjs';
import { jobSearchDirOf } from './run/scripts.mjs';
import { render as careerOneClick } from './pages/career-one-click.mjs';
import { html } from './html.mjs';
import { createPasteRun } from './run/paste-run.mjs';
import { createPasteApply } from './run/paste-apply.mjs';
import { localToday } from './dates.mjs';
import { stage } from './actions/stage.mjs';
import { route as pasteRoute } from './pages/paste.mjs';

export const ONE_CLICK_ROUTE = /^\/career\/one-click\/(\d{8}-\d{6}-[0-9a-f]{8})$/;
const TICK_MS = 3000;

const quiet = (fn) => { try { const r = fn(); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* bookkeeping must not stop the server */ } };

// getRuns is a function because the runs manager is made first and its onSettled calls this instance.
export function createOneClickWiring({ dataDir, rootDir, getRuns, appendLog, notify = () => {} }) {
  const stateDir = join(dataDir, 'ui-state');
  let oneClick = null;
  let timer = null;
  try {
    oneClick = createOneClick({
      stateDir, dataDir, runs: getRuns(), runWriteSequence, jobSearchDir: jobSearchDirOf(rootDir),
      appendLog: appendLog || ((e) => createState(stateDir).appendLog(e)),
    });
  } catch { oneClick = null; }
  let paste = null;
  try {
    const pasteRun = createPasteRun({ stateDir, dataDir, runs: getRuns(), notify, today: localToday });
    const deps = { runs: getRuns(), runWriteSequence, dataDir, jobSearchDir: jobSearchDirOf(rootDir), wait: (ms) => new Promise((r) => { setTimeout(r, ms); }), busyMs: 2000, busyTries: 10,
      appendLog: appendLog || ((e) => createState(stateDir).appendLog(e)) };
    // Confirmed gap answers go to the profile notes through the memory-add write, one fact a step, like Settings does.
    const writeFacts = async (facts) => {
      const st = { state: createState(stateDir) };
      const seq = await runWriteSequence(facts.map((fact) => ({ kind: 'memoryAdd', params: { input: stage(st, 'memory-add.json', JSON.stringify({ fact })) } })), { jobSearchDir: deps.jobSearchDir, dataDir });
      return seq.ok ? { ok: true } : { ok: false, error: seq.busy ? 'Another change is running. Try again in a moment.' : seq.failed?.message || 'The profile could not be written.' };
    };
    paste = { run: pasteRun, apply: createPasteApply({ pasteRun, oneClick: () => oneClick, deps }), answerGaps: (id, i, answers, o = {}) => pasteRun.answerGaps(id, i, answers, { ...o, writeFacts }) };
  } catch { paste = null; }
  const onSettled = (run) => { if (oneClick) quiet(() => oneClick.onSettled(run)); if (paste) quiet(() => paste.run.onSettled(run)); };
  function begin() {
    if (!oneClick || timer) return;
    quiet(() => oneClick.recover());
    timer = setInterval(() => { if (held(dataDir)) return; quiet(() => oneClick.tick()); if (paste) { quiet(() => paste.run.tick()); quiet(() => paste.apply.tick()); } }, TICK_MS);
    timer.unref?.();
  }
  function close() { if (timer) clearInterval(timer); timer = null; }
  // The progress page: a known job renders; a job that does not exist answers a 404 page.
  async function page(ctx) {
    let job = null;
    try { job = oneClick?.get(ctx.params.id) ?? null; } catch { job = null; }
    if (!job) return { status: 404, title: 'Not found', body: html`<h1>Page not found</h1><p class="empty">This job is not known. It may have been removed.</p>` };
    return careerOneClick({ ...ctx, oneClick });
  }
  return { get oneClick() { return oneClick; }, get paste() { return paste; }, onSettled, begin, close, page, route: pasteRoute, isId: (s) => RUN_ID_RE.test(s) };
}
