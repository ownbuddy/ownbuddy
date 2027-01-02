// The choice of AI and the gate, with a made-up second AI passed in through createRuns. Both AIs start the fake Claude
// program in the temp folder; the made-up one marks its argv with --fake. Never a real AI, never the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { AREAS, ALWAYS_CLAUDE, ALWAYS_CODEX, ALWAYS_OLLAMA, BY_FORM, areaOf, needOf } from '../src/run/ai-choice.mjs';
import { REGISTRY, registryFor } from '../src/run/providers/index.mjs';
import { parseStreamLine } from '../src/run/stream.mjs';
import { estimateRunCost, estimateUsd } from '../src/run/cost.mjs';
import { MODULE_KEYS } from '../src/modules.mjs';
const CLAUDE_ALONE = { claude: registryFor('linux').claude };

const kind = (name, scope = 'noTools', extra = {}) => ({
  name, lane: 'claude', timeoutMs: 20000,
  build: () => ({ program: 'claude', prompt: 'Made-up prompt', scope, label: name }),
  finalize: () => ({}),
  ...extra,
});
const KINDS = {
  'letter-ask': kind('letter-ask'),
  'people-ask': { ...kind('people-ask'), build: () => ({ program: 'claude', prompt: 'Made-up prompt', scope: 'localReadOnly', label: 'people-ask', pack: { files: ['cv.md'], modes: [] } }) },
  assistant: kind('assistant', 'localReadOnly'),
  'claude-check': kind('claude-check'),
  'pitch-research': kind('pitch-research', 'networkReadOnly'),
  'pitch-write': kind('pitch-write', 'localReadOnly'),
  pdf: kind('pdf', 'localReadOnly'),
  cover: kind('cover', 'localReadOnly'),
  'notes-transcribe': { name: 'notes-transcribe', lane: 'audio', timeoutMs: 20000, build: () => ({ program: 'node', key: 'scanAtsFull', args: [] }), finalize: () => ({ next: { kind: 'notes-summary', params: {} } }) },
  'notes-summary': kind('notes-summary'),
};

function setup({ settings, can = ['text'], kinds = KINDS, solo = false } = {}) {
  const f = makeFakeRoot();
  const stateDir = join(f.dataDir, 'ui-state');
  const settingsPath = join(stateDir, 'settings.json');
  if (settings !== undefined) { mkdirSync(stateDir, { recursive: true }); writeFileSync(settingsPath, typeof settings === 'string' ? settings : JSON.stringify(settings)); }
  const fc = makeFakeClaude(f.root);
  const fake = { id: 'fake', label: 'Fake AI', can, missing: 'Fake AI is not installed.', find: () => ({ path: fc.path }),
    plan: (b, opts) => ({ argv: ['--fake'], cwd: opts.jobSearchDir, cleanup: () => {} }), parseLine: parseStreamLine, hint: () => ({ kind: 'fake', text: 'Fake hint' }) };
  const make = () => createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, kinds, providers: solo ? undefined : { fake }, registry: solo ? CLAUDE_ALONE : undefined, killGraceMs: 200 });
  const use = (ai) => writeFileSync(settingsPath, JSON.stringify({ ai }));
  return { f, fc, runs: make(), make, use, stateDir, settingsPath };
}
const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const end = async (runs, id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
const go = async (runs, name, params = {}) => { const s = runs.start(name, params); assert.equal(s.ok, true, s.error); return end(runs, s.run.id); };
const wentTo = (fc) => fc.calls().map((c) => (c.argv[0] === '--fake' ? 'fake' : 'claude'));
const fakeAll = { ai: { default: 'fake' } };
const of = (runs, name) => runs.list().find((r) => r.kind === name);

test('no "ai" key: Claude does everything and nothing is written to the settings', async () => {
  const none = setup();
  assert.deepEqual([(await go(none.runs, 'letter-ask')).ai, wentTo(none.fc)], ['claude', ['claude']]);
  assert.equal(existsSync(none.settingsPath), false);
  const text = '{"claudeLanes":1}';
  const other = setup({ settings: text });
  const r = await go(other.runs, 'letter-ask');
  assert.deepEqual([r.ai, r.cli], ['claude', 'claude']);
  assert.equal(readFileSync(other.settingsPath, 'utf8'), text);
  const broken = setup({ settings: '{ not json', solo: true });
  assert.equal((await go(broken.runs, 'letter-ask')).ai, 'claude');
});

test('the choice: the default, an area of its own, and a form filled for its part', async () => {
  const { runs, fc } = setup({ settings: { ai: { default: 'claude', areas: { letters: 'fake' }, ollamaModel: 'name:tag' } } });
  assert.deepEqual([(await go(runs, 'letter-ask')).cli, (await go(runs, 'assistant')).cli], ['fake', 'claude']);
  assert.deepEqual(wentTo(fc), ['fake', 'claude']);
  assert.equal(areaOf('form-fill', { form: 'letter-add' }), 'letters');
  assert.equal(areaOf('form-fill', { form: 'note-add' }), 'notes');
});

test('an odd "ai" value refuses with a plain sentence and never falls back to Claude', () => {
  const odd = [null, 'fake', [], { default: 'nobody' }, { default: '__proto__' }, { default: 'constructor' }, { default: 5 },
    { areas: 'fake' }, { areas: { leters: 'fake' } }, { areas: { people: 'nobody' } }, { defualt: 'fake' }, { ollamaModel: 3 }];
  for (const ai of odd) {
    const { runs, fc } = setup({ settings: { ai } });
    const s = runs.start('letter-ask', {});
    assert.equal(s.ok, false, JSON.stringify(ai));
    assert.match(s.error, /^Your choice of AI in settings\.json could not be understood, so nothing was sent to any AI\./);
    assert.deepEqual([fc.calls().length, runs.list().length], [0, 0]);
  }
});

test('a damaged settings file refuses when it names Codex or Ollama, or with Claude alone "ai"; else Claude runs', async () => {
  for (const text of ['{"ai": {"default": "codex"', '["Codex"]', '["Ollama"]', '{"ai": {"default": "ollama"']) {
    const { runs, fc } = setup({ settings: text });
    assert.match(runs.start('letter-ask', {}).error, /could not be understood/, text);
    assert.equal(fc.calls().length, 0);
  }
  assert.match(setup({ settings: '{"ai": {"default": "fake"', solo: true }).runs.start('letter-ask', {}).error, /could not be understood/);
  const x = setup({ settings: '{"ai": {"default": "fake"' });
  assert.equal((await go(x.runs, 'letter-ask')).cli, 'claude'); // nobody here ever chose Codex or Ollama
});

test('with Claude as the only AI, a settings file that cannot be read changes nothing: Claude runs', async () => {
  const x = setup({ solo: true });
  mkdirSync(x.settingsPath, { recursive: true });
  const r = await go(x.runs, 'letter-ask');
  assert.deepEqual([r.status, r.ai, wentTo(x.fc)], ['done', 'claude', ['claude']]);
});

test('a request cannot bring in or pick an AI', async () => {
  const { runs, fc } = setup();
  const r = await go(runs, 'letter-ask', { ai: 'fake', provider: 'fake', providers: { evil: {} }, cli: 'fake' });
  const codex = await go(runs, 'letter-ask', { ai: 'codex', provider: 'codex', registry: { evil: {} } });
  assert.deepEqual([r.ai, codex.ai, wentTo(fc)], ['claude', 'claude', ['claude', 'claude']]);
  assert.deepEqual(Object.keys(REGISTRY), process.platform === 'darwin' ? ['claude', 'codex', 'copilot', 'ollama'] : ['claude', 'ollama']);
});

test('an AI that cannot do a task is never started, and the message names one that can', async () => {
  const { runs, fc } = setup({ settings: fakeAll });
  const files = await go(runs, 'assistant');
  assert.deepEqual([files.status, files.error], ['failed', 'Fake AI cannot do this task, because the task needs to open files on this computer. Claude can.']);
  const web = await go(runs, 'pitch-research');
  assert.equal(web.error, 'Fake AI cannot do this task, because the task needs to search the web. Claude can.');
  assert.equal(fc.calls().length, 0);
  assert.equal((await go(runs, 'people-ask')).status, 'done'); // localReadOnly with a pack list is text only
  assert.equal(needOf({ scope: 'something' }), 'files'); // an unknown scope is the narrowest Claude scope
  assert.equal(needOf({ scope: 'localReadOnly' }, { pack: { files: ['cv.md'] } }), 'files'); // a list counts only when build returns it
});

test('claude-check always goes to Claude: it checks the Claude sign in', async () => {
  for (const settings of [fakeAll, { ai: 'odd' }]) {
    const { runs, fc } = setup({ settings });
    assert.equal((await go(runs, 'claude-check')).ai, 'claude');
    assert.deepEqual(wentTo(fc), ['claude']);
  }
});

test('a queued run and a retry keep their AI, also after a restart; the hint is that AI\'s', async () => {
  const x = setup({ settings: { ...fakeAll, claudeLanes: 1 } });
  const a = x.runs.start('letter-ask', {}).run;
  const b = x.runs.start('letter-ask', {}).run;
  assert.equal(x.runs.get(b.id).status, 'queued');
  x.use({ default: 'claude' });
  await end(x.runs, a.id);
  assert.equal((await end(x.runs, b.id)).cli, 'fake');
  assert.equal(x.runs.hint(b.id).kind, 'fake');
  const again = x.make();
  const old = again.get(b.id);
  assert.equal(old.ai, 'fake');
  const retry = again.start(old.kind, old.params, { after: old.id }).run; // retry names the old run
  assert.equal((await end(again, retry.id)).cli, 'fake');
  assert.equal((await go(again, 'letter-ask', { ...old.params })).cli, 'claude'); // without it, a new task
});

test('pitch-write and the pdf and cover corrections keep the AI of the run they go on from', async () => {
  const x = setup({ settings: fakeAll, can: ['text', 'files', 'web'] });
  const research = await go(x.runs, 'pitch-research');
  const cv = await go(x.runs, 'pdf');
  const letter = await go(x.runs, 'cover');
  x.use({ default: 'claude' });
  assert.equal((await go(x.runs, 'pitch-write', { research: research.id })).cli, 'fake');
  assert.equal((await go(x.runs, 'pdf', { fixKind: 'pages', fixRun: cv.id })).cli, 'fake');
  assert.equal((await go(x.runs, 'cover', { fixKind: 'content', fixRun: letter.id })).cli, 'fake');
  assert.equal((await go(x.runs, 'pdf', { fixRun: cv.id })).cli, 'claude'); // not a correction
  assert.equal((await go(x.runs, 'pdf', { fixKind: 'pages', fixRun: letter.id })).cli, 'claude'); // not a CV run
});

test('a chained step keeps the AI fixed at the first step, and says so when that AI cannot do it', async () => {
  const x = setup({ settings: fakeAll });
  const first = x.runs.start('notes-transcribe', {}).run;
  assert.equal(first.ai, 'fake');
  x.use({ default: 'claude' });
  await wait(() => x.runs.list().some((r) => r.kind === 'notes-summary' && r.status === 'done'));
  assert.equal(of(x.runs, 'notes-summary').cli, 'fake');
  const kinds = { ...KINDS, 'notes-summary': kind('notes-summary', 'localReadOnly') };
  const y = setup({ settings: fakeAll, kinds });
  y.runs.start('notes-transcribe', {});
  await wait(() => of(y.runs, 'notes-summary')?.status === 'failed');
  assert.match(of(y.runs, 'notes-summary').error, /^Fake AI cannot do this task/);
  assert.equal(of(y.runs, 'notes-transcribe').status, 'done'); // the first step's result stays
});

test('an odd choice does not stop a recording being turned into text; the summary then shows why it did not run', async () => {
  const x = setup({ settings: { ai: 'odd' } });
  assert.equal(x.runs.start('notes-transcribe', {}).ok, true);
  await wait(() => of(x.runs, 'notes-summary')?.status === 'failed');
  assert.match(of(x.runs, 'notes-summary').error, /could not be understood/);
  assert.equal(x.fc.calls().length, 0);
});

test('saved runs from before this change load as before, as runs of Claude', () => {
  const x = setup();
  const id = '20260101-000000-aaaaaaaa';
  mkdirSync(join(x.stateDir, 'runs', id), { recursive: true });
  writeFileSync(join(x.stateDir, 'runs', id, 'meta.json'), JSON.stringify({ id, kind: 'letter-ask', lane: 'claude', status: 'done', cli: 'claude', params: { question: 'Made up?' } }));
  const r = x.make().get(id);
  assert.deepEqual([r.status, r.cli, r.ai, r.params], ['done', 'claude', 'claude', { question: 'Made up?' }]);
});

test('cost estimates of two AIs do not mix; a run without a saved AI was Claude', () => {
  const run = (ai, tokens, usd) => ({ kind: 'pdf', status: 'done', ...(ai ? { ai } : {}), cost: { tokens, usd } });
  const runs = [run(null, 100, 1), run('claude', 100, 1), run('fake', 9000, 9)];
  assert.deepEqual(estimateRunCost(runs, 'pdf'), { tokens: 100, usd: 1, samples: 2 });
  assert.deepEqual(estimateRunCost(runs, 'pdf', 1, 'fake'), { tokens: 9000, usd: 9, samples: 1 });
  assert.equal(estimateUsd(runs, 'pdf', 2), 2);
  assert.equal(estimateUsd(runs, 'pdf', 1, 0.5, 'fake'), 9);
});

test('every AI run kind has one area, and every area name is a part of Ownbuddy', () => {
  const ai = Object.values(RUN_KINDS).filter((k) => k.lane === 'claude').map((k) => k.name).sort();
  const mapped = [...Object.values(AREAS).flat(), ...ALWAYS_CLAUDE, ...ALWAYS_CODEX, ...ALWAYS_OLLAMA, ...BY_FORM];
  assert.deepEqual([...mapped].sort(), ai, 'a new AI kind needs an area in ai-choice.mjs');
  assert.deepEqual(Object.keys(AREAS).sort(), [...MODULE_KEYS].sort());
  assert.deepEqual(AREAS.letters, ['letter-read', 'letter-ask']);
  assert.deepEqual(AREAS.notes, ['notes-summary', 'notes-ask', 'notes-sum']);
  assert.deepEqual([AREAS.reminders, AREAS.expenses, AREAS.people, AREAS.learn], [['reminder-draft'], ['expense-ask'], ['people-ask'], ['learn-ask']]);
});
