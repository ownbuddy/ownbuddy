// What Settings knows about Ollama, from files and the runs list only: drawing a page asks Ollama nothing.
// The "ollama" key of {DATA}/ui-state/settings.json: { look: { state, models: [{ name, size }], at }, test: { model, state,
// detail, at }, model }. model is the last one that passed the test, and the only one that can be chosen. It holds no word a
// model wrote.
import { join } from 'node:path';
import { readSettings, writeSettings } from '../run/claude.mjs';
import { MODEL_NAME } from '../run/providers/ollama.mjs';

const KEY = 'ollama';
const stateDirOf = (dataDir) => join(dataDir, 'ui-state');
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const nameOf = (v) => (typeof v === 'string' && MODEL_NAME.test(v) ? v : '');

// The models a look found, whatever the file or Ollama said: only plain names and sizes, the smallest first.
export function modelsOf(list) {
  return (Array.isArray(list) ? list : []).filter((m) => nameOf(m?.name) && Number.isSafeInteger(m.size) && m.size > 0)
    .slice(0, 100).map((m) => ({ name: m.name, size: m.size })).sort((a, b) => a.size - b.size);
}

function saved(dataDir) {
  const v = readSettings(stateDirOf(dataDir))[KEY];
  const o = isMap(v) ? v : {};
  return { look: isMap(o.look) ? o.look : {}, test: isMap(o.test) ? o.test : {}, model: nameOf(o.model) };
}

const CLOSED = /^Ollama is not open/;
const OLD = /^Ollama needs an update/;

// Called when a run settles. readFile(runId, name): what the run saved. Never throws: a damaged settings file stays as it is.
export function recordOllamaRun(dataDir, run, readFile, now = new Date()) {
  if (run?.ai !== 'ollama' || !['done', 'failed'].includes(run.status)) return;
  try {
    const stateDir = stateDirOf(dataDir);
    const error = String(run.error ?? '').slice(0, 300);
    const at = now.toISOString();
    const was = saved(dataDir);
    if (run.kind === 'ollama-look') {
      let models = [];
      try { models = modelsOf(JSON.parse(readFile(run.id, 'models.json') ?? '[]')); } catch { models = []; }
      const state = run.status === 'done' ? (models.length ? 'found' : 'empty') : CLOSED.test(error) ? 'closed' : OLD.test(error) ? 'old' : 'failed';
      writeSettings(stateDir, { [KEY]: { ...was, look: { state, models, at } } });
    } else if (run.kind === 'ollama-check') {
      const model = nameOf(run.params?.model);
      if (!model) return;
      const passed = run.status === 'done';
      const { ai } = readSettings(stateDir);
      const inUse = isMap(ai) && Object.hasOwn(ai, 'ollamaModel'); // Ollama does a part already: from now on with this model
      writeSettings(stateDir, { [KEY]: { ...was, test: { model, state: passed ? 'passed' : 'failed', detail: passed ? '' : error, at }, model: passed ? model : was.model }, ...(passed && inUse && { ai: { ...ai, ollamaModel: model } }) });
    }
  } catch { /* bookkeeping only */ }
}

const active = (ctx, kind) => ctx.runs?.list().find((r) => r.kind === kind && (r.status === 'queued' || r.status === 'running'))?.id ?? '';
export const looking = (ctx) => active(ctx, 'ollama-look');
export const testing = (ctx) => active(ctx, 'ollama-check');

// -> { busy: 'looking' | 'testing' | '', look: '' | found | empty | closed | old | failed, models, test: { model, state, detail },
// model, usable, gone, runId: of the test that is under way }. usable: a model passed the test and was still there at the last look, so Ollama may be chosen.
export function ollamaState(ctx) {
  const { look, test, model } = saved(ctx.dataDir);
  const models = modelsOf(look.models);
  // The last look answered and the model is not there any more: Ollama would refuse every task.
  const gone = !!model && ['found', 'empty'].includes(look.state) && !models.some((m) => m.name === model);
  return {
    busy: testing(ctx) ? 'testing' : looking(ctx) ? 'looking' : '',
    look: ['found', 'empty', 'closed', 'old', 'failed'].includes(look.state) ? look.state : '',
    models,
    test: { model: nameOf(test.model), state: ['passed', 'failed'].includes(test.state) ? test.state : '', detail: typeof test.detail === 'string' ? test.detail : '' },
    model,
    usable: !!model && !gone,
    gone,
    runId: testing(ctx),
  };
}

// The model to start with, by the memory of this computer. Sizes as on Ollama's own page, 28 December 2026.
const GB = 1024 ** 3;
export function suggestion(memory) {
  if (memory >= 30 * GB) return { name: 'qwen3.6:35b-a3b', size: '23 GB' };
  if (memory >= 15 * GB) return { name: 'qwen3.5:9b', size: '7 GB' };
  return { name: 'qwen3.5:4b', size: '4 GB' };
}
// A model needs its own size in memory, and room for the text and everything else that is open.
export const tooBig = (size, memory) => size * 1.2 > memory * 0.75;
