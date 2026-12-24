// Ollama, a program on this Mac that runs AI models, as the AI behind a run. Ownbuddy starts no AI agent and no tools: its own
// script (../ollama-chat.mjs) sends the prompt as text to the Ollama address on this Mac. It is not in the registry yet, so nobody can choose it.
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createState } from '../../state.mjs';

const SCRIPT = fileURLToPath(new URL('../ollama-chat.mjs', import.meta.url));
const NO_MODEL = 'No Ollama model is chosen, so nothing was sent. Choose a model that is downloaded on this Mac, then try again.';
const MODEL_NAME = /^[A-Za-z0-9][\w.:/-]{0,199}$/;
const TYPES = ['init', 'step', 'text', 'result', 'raw'];

// ai.ollamaModel of the settings, or ''. Read at the start of each run.
function modelFrom(stateDir) {
  try {
    const name = JSON.parse(createState(stateDir).readText('settings.json'))?.ai?.ollamaModel;
    return typeof name === 'string' && MODEL_NAME.test(name) ? name : '';
  } catch { return ''; }
}

function parseLine(line) {
  if (!line.trim()) return [];
  try {
    const ev = JSON.parse(line);
    return TYPES.includes(ev?.type) ? [ev] : []; // 'beat' only shows the run is alive
  } catch { return [{ type: 'raw', text: line.slice(0, 500) }]; }
}

// script: tests only, a copy in the temp folder that talks to a fake server.
export function createOllama({ script = SCRIPT } = {}) {
  return Object.freeze({
    id: 'ollama',
    label: 'Ollama',
    can: Object.freeze(['text']),
    node: true, // the path find() gives is a script, started with node
    // Why a task cannot be started, from files only: '' when nothing is in the way. Whether Ollama is open, has the model
    // and runs it here is checked by the script at each run, before the text is sent. A check on a button press can ask the
    // same earlier; the pages never ask Ollama.
    notReady({ stateDir }) {
      if (!existsSync(script)) return this.missing;
      return modelFrom(stateDir) ? '' : NO_MODEL;
    },
    find: () => ({ path: existsSync(script) ? script : null, source: 'shipped' }),
    missing: 'The part of Ownbuddy that talks to Ollama is missing, so nothing was sent. Update Ownbuddy, then try again.',
    plan(b, opts) {
      const model = modelFrom(opts.stateDir);
      if (!model) throw new Error(NO_MODEL);
      // An empty environment: no data folder, no proxy, no setting of Node or Ollama reaches the script.
      return { argv: [model], cwd: tmpdir(), cleanup: () => {}, env: {}, stdin: b.prompt };
    },
    parseLine,
    hint: (run) => (run?.status === 'interrupted' ? { kind: 'interrupted', text: 'The run was interrupted when the server stopped. Start it again.' } : null),
  });
}

export const provider = createOllama();
