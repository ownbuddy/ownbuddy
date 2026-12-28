// How well a local Ollama model does each task Ollama may do, run by hand on a computer where Ollama is open:
//   node ui/test/tools/ollama-samples.mjs [--out DIR] [--only kind,kind] [--model name] [--times n]
// Every sample goes through the real runs manager, the real run kind with its parser and the real adapter. Everything
// stays on this computer; the data is made up (codex-samples-data.mjs). It downloads nothing: the model must be there.
// It prints a table and keeps each answer in the out folder. A sample that fails is a result, not a crash.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOllama } from '../../src/run/providers/ollama.mjs';
import { createRuns } from '../../src/run/runs.mjs';
import { RUN_KINDS } from '../../src/run/run-kinds/index.mjs';
import '../../src/people-wiring.mjs'; // these three add their forms to form-fill when loaded
import '../../src/study-wiring.mjs';
import '../../src/expenses-wiring.mjs';
import { SAMPLES, TODAY } from './codex-samples-data.mjs';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const MODEL = arg('model', 'qwen3.6:35b-a3b');
const ONLY = arg('only', Object.keys(SAMPLES).join(',')).split(',');
const OUT = arg('out', mkdtempSync(join(tmpdir(), 'ollama-samples-')));
const TIMES = Number(arg('times', '1'));
const LIMIT = 600000;

// The real adapter; what the model said is kept for the out folder.
function listening(said) {
  const ollama = createOllama();
  return {
    ...ollama,
    parseLine(line) {
      const events = ollama.parseLine(line);
      for (const e of events) if (e.type === 'text') said.push(e.text);
      return events;
    },
  };
}

async function sample(kind, s, n) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ollama-sample-')));
  const dataDir = join(root, 'data');
  const jobSearchDir = join(root, 'job-search');
  const stateDir = join(dataDir, 'ui-state');
  for (const d of [stateDir, jobSearchDir]) mkdirSync(d, { recursive: true });
  const said = [];
  const started = Date.now();
  const row = { task: kind, sample: s.name, answered: 'no', 'read by parser': 'no', 'key facts': '-', seconds: 0, problem: '' };
  try {
    writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: 'ollama', ollamaModel: MODEL } }));
    s.setup?.(dataDir);
    const runs = createRuns({ stateDir, jobSearchDir, dataDir, kinds: RUN_KINDS, providers: { ollama: listening(said) }, today: TODAY, timeoutMs: LIMIT });
    const made = runs.start(kind, s.params);
    if (!made.ok) { row.problem = `not started: ${made.error}`; return row; }
    let run = made.run;
    while (['queued', 'running'].includes(run.status)) {
      await new Promise((ok) => setTimeout(ok, 500));
      run = runs.get(run.id);
    }
    if (run.ai !== 'ollama') { row.problem = `went to ${run.ai}`; return row; }
    row.answered = said.join('').trim() ? 'yes' : 'no';
    row['read by parser'] = run.status === 'done' ? 'yes' : 'no';
    if (run.status !== 'done') { row.problem = String(run.error ?? run.status).slice(0, 160); return row; }
    const dir = join(stateDir, 'runs', run.id);
    const out = Object.fromEntries(readdirSync(dir).filter((f) => !['prompt.txt', 'events.ndjson', 'output.md', 'run.json'].includes(f) && /\.(json|md)$/.test(f)).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    const facts = Object.entries(s.facts(out));
    const wrong = facts.filter(([, ok]) => !ok).map(([name]) => name);
    row['key facts'] = `${facts.length - wrong.length}/${facts.length}`;
    if (wrong.length) row.problem = `wrong: ${wrong.join(', ')}`;
    return row;
  } catch (e) {
    row.problem = `tool: ${String(e?.message).slice(0, 160)}`;
    return row;
  } finally {
    row.seconds = Math.round((Date.now() - started) / 1000);
    writeFileSync(join(OUT, `${kind}-${n}.txt`), said.join('\n\n'));
    rmSync(root, { recursive: true, force: true });
  }
}

mkdirSync(OUT, { recursive: true });
console.log(`answers: ${OUT}`);
const rows = [];
for (const kind of ONLY) {
  for (const [n, s] of (SAMPLES[kind] ?? []).entries()) {
    for (let t = 1; t <= TIMES; t += 1) {
      const row = await sample(kind, s, `${n + 1}-${t}`);
      rows.push(row);
      console.log(JSON.stringify(row));
      writeFileSync(join(OUT, 'results.json'), JSON.stringify(rows, null, 2));
    }
  }
}
console.table(rows);
