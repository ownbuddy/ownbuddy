// The one question the pages ask before they start a task: can the AI chosen for it take it on now? It reads files on
// this Mac only (the choice, where the AI's program or part is): it starts no program and uses no network. Whether Claude
// is signed in, or Ollama is open, is found out when the run starts, and the run then says so.
import { join } from 'node:path';
import { resolveClaude } from './claude.mjs';
import { HttpError } from '../http.mjs';

// createAiReady({ dataDir, getRuns, claudePath, claudeReady? }) -> ready(kind, params, from?) with from: { after: runId }.
// true: start it. false: Claude is the one chosen and it is not set up (the page says so, as before). Throws the plain
// sentence when the chosen AI cannot do the task or is not set up. ready.quietly is the same as a yes or no, and
// ready.orDrop(drop, ...) calls drop (which removes an uploaded file) whenever nothing will be started.
// claudeReady is for tests.
export function createAiReady({ dataDir, getRuns, claudePath, claudeReady }) {
  const stateDir = join(dataDir, 'ui-state');
  const claude = claudeReady ?? (() => !!resolveClaude({ stateDir, claudePath }).path);
  function ready(kind, params, from) {
    const { ai, error } = getRuns().check?.(kind, params, from) ?? {};
    if (error) throw new HttpError(400, error);
    if (!ai || ai.id === 'claude') return claude();
    const why = ai.notReady?.({ stateDir }) ?? (ai.find({ stateDir }).path ? '' : ai.missing);
    if (why) throw new HttpError(400, why);
    return true;
  }
  ready.quietly = (kind, params, from) => { try { return ready(kind, params, from); } catch { return false; } };
  ready.orDrop = (drop, kind, params, from) => {
    let ok = false;
    try { ok = ready(kind, params, from); return ok; } finally { if (!ok) drop(); }
  };
  return ready;
}

// For a page with a file button that starts a run at once: the sentence when the chosen AI could not do that run, else ''.
export const cannotNow = (ctx, kind, params) => ctx.runs?.check?.(kind, params)?.error ?? '';
