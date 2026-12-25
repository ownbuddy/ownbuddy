// How well Codex does each task it may do, run by hand on a Mac with Codex and Ollama:
//   node ui/test/tools/codex-samples.mjs [--out DIR] [--only kind,kind] [--model name]
// Every sample goes through the real runs manager, the real run kind with its parser and the real adapter inside the macOS
// block. Everything stays on this computer, as in codex-locks.mjs: a local model, a recorder on 127.0.0.1 between Codex and
// Ollama, network refused otherwise, HOME in the temp folder, made-up data (codex-samples-data.mjs), no sign in.
// It prints a table and keeps each answer in the out folder. A sample that fails is a result, not a crash.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBlock } from '../../src/run/ai-block.mjs';
import { createCodex } from '../../src/run/providers/codex.mjs';
import { createRuns } from '../../src/run/runs.mjs';
import { RUN_KINDS } from '../../src/run/run-kinds/index.mjs';
import { askProgram } from '../../src/run/exec.mjs';
import '../../src/people-wiring.mjs'; // these three add their forms to form-fill when loaded
import '../../src/study-wiring.mjs';
import '../../src/expenses-wiring.mjs';
import { SAMPLES, TODAY } from './codex-samples-data.mjs';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const MODEL = arg('model', 'qwen3.6:35b-a3b');
const ONLY = arg('only', Object.keys(SAMPLES).join(',')).split(',');
const OUT = arg('out', mkdtempSync(join(tmpdir(), 'codex-samples-')));
const UPSTREAM = Number(arg('ollama-port', '11434'));
const LIMIT = 600000;

// The recorder passes each request on to Ollama: the only address a run can reach.
const recorder = createServer((req, res) => {
  const parts = [];
  req.on('data', (d) => parts.push(d));
  req.on('end', () => {
    const body = Buffer.concat(parts);
    const up = request({ host: '127.0.0.1', port: UPSTREAM, agent: false, path: req.url, method: req.method, headers: { 'content-type': req.headers['content-type'] ?? 'application/json', 'content-length': body.length } }, (a) => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
    up.on('error', () => res.destroy());
    res.on('close', () => up.destroy());
    up.end(body);
  });
});
await new Promise((ok) => recorder.listen(0, '127.0.0.1', ok));
const PORT = recorder.address().port;

// The real adapter. Added to its command: the local model. Added to the block: no network but the recorder.
function localCodex(home, said) {
  // sign in is not tried (no account); version and features are asked inside the block, as in Ownbuddy
  const ask = (program, args, env, both) => (args.includes('login') ? 'Logged in using ChatGPT' : askProgram(program, args, env, both));
  const codex = createCodex({ block: createBlock(), ask, env: { HOME: home, USER: process.env.USER } });
  const local = ['-c', 'model_provider="rec"', '-c', 'model_providers.rec.name="rec"', '-c', `model_providers.rec.base_url="http://127.0.0.1:${PORT}/v1"`, '-c', 'model_providers.rec.wire_api="responses"', '-m', MODEL];
  return {
    ...codex,
    plan(b, opts) {
      const plan = codex.plan(b, opts);
      const wrap = [...plan.wrap];
      wrap[wrap.length - 1] = `${wrap.at(-1)}\n(deny network*)\n(allow network-outbound (remote ip "localhost:${PORT}"))`;
      return { ...plan, wrap, argv: [plan.argv[0], ...local, ...plan.argv.slice(1)] };
    },
    parseLine(line) {
      const events = codex.parseLine(line);
      for (const e of events) if (e.type === 'text') said.push(e.text);
      return events;
    },
  };
}

async function sample(kind, s, n) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'codex-sample-')));
  const dataDir = join(root, 'data');
  const jobSearchDir = join(root, 'job-search');
  const stateDir = join(dataDir, 'ui-state');
  for (const d of [stateDir, jobSearchDir]) mkdirSync(d, { recursive: true });
  const said = [];
  const started = Date.now();
  const row = { task: kind, sample: s.name, answered: 'no', 'read by parser': 'no', 'key facts': '-', seconds: 0, problem: '' };
  try {
    writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: 'codex' } }));
    s.setup?.(dataDir);
    const runs = createRuns({ stateDir, jobSearchDir, dataDir, kinds: RUN_KINDS, providers: { codex: localCodex(root, said) }, today: TODAY, timeoutMs: LIMIT });
    const made = runs.start(kind, s.params);
    if (!made.ok) { row.problem = `not started: ${made.error}`; return row; }
    let run = made.run;
    while (['queued', 'running'].includes(run.status)) {
      await new Promise((ok) => setTimeout(ok, 500));
      run = runs.get(run.id);
    }
    if (run.ai !== 'codex') { row.problem = `went to ${run.ai}`; return row; }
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
    const row = await sample(kind, s, n + 1);
    rows.push(row);
    console.log(JSON.stringify(row));
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(rows, null, 2));
  }
}
console.table(rows);
recorder.close();
recorder.closeAllConnections();
spawnSync('ollama', ['stop', MODEL], { stdio: 'ignore', timeout: 60000 });
