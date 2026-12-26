// The Codex adapter and its tripwire, run through the real runs manager with a fake codex program in the temp folder.
// The lines it writes are written by hand after the documented shape of `codex exec --json`; none is from a real account.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { createCodex, accountOf, checkSignature, parseCodexLine, OFF, SEEN_ON } from '../src/run/providers/codex.mjs';
import { REGISTRY } from '../src/run/providers/index.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { AREAS } from '../src/run/ai-choice.mjs';
import { addFillForm } from '../src/data/fill-forms.mjs';
import { cleanUp } from './clean-up.mjs';

const codexAllows = (kind, params) => createCodex({ candidates: [] }).allows(kind, params);
addFillForm('made-up-job-form', { module: 'career', thing: 'a made-up job form', href: () => '/', fields: {} });
const cleanups = [];
after(() => cleanUp(cleanups.reverse()));

const PROMPT = 'Made-up letter: please pay nothing to Example Office.';
const started = { type: 'thread.started', thread_id: 't1' };
const turn = { type: 'turn.started' };
const item = (type, more = {}, at = 'completed') => ({ type: `item.${at}`, item: { id: 'item_0', type, ...more } });
const answer = (text = 'MADE-UP-ANSWER') => item('agent_message', { text });
const done = { type: 'turn.completed', usage: { input_tokens: 40, cached_input_tokens: 30, output_tokens: 9 } };
const GOOD = [started, turn, item('reasoning', { text: 'SECRET-THOUGHT' }), item('error', { message: 'slow', severity: 'warning' }), answer('first'), answer(), done];

// The fake: reads what to do from plan.json beside it, and writes down every call.
const FAKE = (root) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const root = ${JSON.stringify(root)};
const plan = JSON.parse(fs.readFileSync(path.join(root, 'plan.json'), 'utf8'));
const args = process.argv.slice(2);
const note = (more) => fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ args, env: process.env, cwd: process.cwd(), ...more }) + '\\n');
if (args[0] === '--version') { note({}); process.stdout.write(plan.version); }
else if (args[0] === 'features') { note({}); const off = args.filter((a, i) => args[i - 1] === '--disable'); process.stdout.write(plan.features.map((n) => n.padEnd(40) + 'under development  ' + !(off.includes(n) && !plan.stuck.includes(n))).join('\\n') + '\\n'); }
else if (args.includes('login')) { note({}); process.stderr.write(plan.said); process.exit(plan.login); }
else {
  const stdin = fs.readFileSync(0, 'utf8');
  note({ stdin, work: fs.readdirSync(process.cwd()), home: fs.readdirSync(process.env.CODEX_HOME) });
  if (plan.child) { const c = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: plan.child === 'own group' }); c.unref(); fs.writeFileSync(path.join(root, 'child.pid'), String(c.pid)); }
  if (plan.stderr) process.stderr.write(plan.stderr);
  process.stdout.write(plan.lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\\n') + (plan.cut ? '' : '\\n'));
  if (plan.hang) setInterval(() => {}, 1000); else process.exitCode = plan.code;
}
`;

const calls = (root) => (existsSync(join(root, 'calls.ndjson')) ? readFileSync(join(root, 'calls.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const everyFile = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'));

function setup(plan = {}, { block, kinds, noBlock, sign } = {}) {
  const f = makeFakeRoot();
  cleanups.push(() => rmSync(f.root, { recursive: true, force: true }));
  const stateDir = join(f.dataDir, 'ui-state');
  const theirs = join(f.root, 'codex-home'); // the person's own CODEX_HOME: never used
  const codexHome = join(realpathSync(f.root), 'Library', 'Application Support', 'Ownbuddy', 'codex');
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(theirs);
  writeFileSync(join(theirs, 'config.toml'), 'THEIR-SETTINGS');
  writeFileSync(join(stateDir, 'settings.json'), JSON.stringify({ ai: { default: 'codex' } }));
  const say = (more) => writeFileSync(join(f.root, 'plan.json'), JSON.stringify({ version: 'codex-cli 0.178.0\n', features: [...new Set([...OFF, ...SEEN_ON])], stuck: ['unified_exec', 'daemon_updates'], login: 0, said: 'Logged in using ChatGPT\n', lines: GOOD, code: 0, ...more }));
  say(plan);
  const program = join(f.root, 'codex');
  writeFileSync(program, FAKE(f.root));
  chmodSync(program, 0o755);
  const locks = [];
  const lock = block ?? ((o) => { locks.push(o); return { wrap: ['/usr/bin/env', 'MADE_UP_LOCK=on'], offline: ['/usr/bin/env', 'MADE_UP_LOCK=offline'] }; });
  const env = { HOME: f.root, USER: 'made-up', CODEX_HOME: theirs, OPENAI_API_KEY: 'placeholder', CODEX_API_KEY: 'placeholder', OWNBUDDY_DATA_DIR: f.dataDir, LIFE_OPS_DATA_DIR: f.dataDir, JOB_SEARCH_DATA_DIR: f.dataDir };
  const signs = [];
  const codex = createCodex({ candidates: [program], env, sign: sign ?? ((p) => signs.push(p)), ...(noBlock ? {} : { block: lock }) });
  const all = kinds ?? { 'letter-ask': kind() };
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: all, providers: { codex }, killGraceMs: 200 });
  return { f, runs, codex, program, codexHome, theirs, locks, signs, say, runDir: (id) => join(stateDir, 'runs', id) };
}

const PROPOSAL = { title: 'Made-up reminder', sentence: 'Add it.', steps: [{ kind: 'setStatus', params: {} }] };
const seen = [];
function kind(more = {}) {
  return { name: 'letter-ask', lane: 'claude', timeoutMs: 20000, build: () => ({ program: 'claude', prompt: PROMPT, scope: 'noTools' }), finalize: (out) => { seen.push(out); return { proposal: PROPOSAL }; }, ...more };
}

const wait = async (cond) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > 8000) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); } };
const end = async (runs, id) => { await wait(() => !['queued', 'running'].includes(runs.get(id).status)); return runs.get(id); };
const go = async (s, name = 'letter-ask', params = {}) => { const r = s.runs.start(name, params); assert.equal(r.ok, true, r.error); return end(s.runs, r.run.id); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('Codex is in the registry on macOS only', () => {
  assert.deepEqual(Object.keys(REGISTRY), process.platform === 'darwin' ? ['claude', 'codex'] : ['claude']);
});

test('the exact command, inside the block, with the prompt on stdin only and a clean environment', async () => {
  const s = setup();
  const r = await go(s);
  assert.deepEqual([r.status, r.ai, r.cli, r.output, r.cost, r.hasProposal], ['done', 'codex', 'codex', 'MADE-UP-ANSWER', { tokens: 49, usd: null }, true]);
  const all = calls(s.f.root);
  const run = all.at(-1);
  const off = OFF.flatMap((n) => ['--disable', n]);
  assert.deepEqual(run.args, ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never',
    '-c', 'web_search="disabled"', '-c', 'approval_policy="never"', '-c', 'cli_auth_credentials_store="file"', ...off, '-C', run.cwd, '-']);
  assert.equal(run.stdin, `You have no tools. Answer only from the text below.\n\n${PROMPT}`);
  assert.deepEqual([run.work, run.home, run.env.MADE_UP_LOCK], [[], [], 'on']);
  const mine = Object.keys(run.env).filter((k) => !['MADE_UP_LOCK', '__CF_USER_TEXT_ENCODING', 'PWD', 'SHLVL', '_'].includes(k)).sort();
  assert.deepEqual(mine, ['CODEX_HOME', 'HOME', 'LANG', 'NO_COLOR', 'PATH', 'TMPDIR', 'USER']);
  for (const c of all) {
    assert.ok(!JSON.stringify([c.args, c.env]).includes('Made-up letter'));
    for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OWNBUDDY_DATA_DIR', 'LIFE_OPS_DATA_DIR', 'JOB_SEARCH_DATA_DIR']) assert.ok(!(name in c.env), name);
  }
  assert.deepEqual(everyFile(s.codexHome), []);
  // Ownbuddy's own folder, for this user only; the person's own is never named or written
  assert.deepEqual([run.env.CODEX_HOME, statSync(s.codexHome).mode & 0o777], [s.codexHome, 0o700]);
  assert.ok(all.every((c) => c.env.CODEX_HOME !== s.theirs && !c.args.join(' ').includes(s.theirs)));
  assert.deepEqual([readdirSync(s.theirs), existsSync(join(s.f.root, '.codex'))], [['config.toml'], false]);
  // the block gets what it has to shut away, and the run's folder is gone afterwards
  const [l] = s.locks;
  assert.deepEqual([l.codexHome, l.dataDir, l.jobSearchDir, run.cwd], [s.codexHome, s.f.dataDir, s.f.jobSearchDir, run.cwd]);
  assert.ok(run.cwd.startsWith(join(l.runDir, 'work-')), run.cwd);
  assert.ok(run.env.TMPDIR.startsWith(join(l.runDir, 'tmp-')), run.env.TMPDIR);
  assert.equal(existsSync(l.runDir), false);
  // version and features are asked with an empty Codex folder, once
  assert.deepEqual(all.slice(0, 3).map((c) => [c.args.slice(0, 2), c.env.CODEX_HOME === s.codexHome]), [[['--version'], false], [['features', 'list'], false], [['features', 'list'], false]]);
  await go(s);
  assert.equal(calls(s.f.root).filter((c) => c.args[0] === '--version').length, 1);
});

test('an answer is nowhere in the log of the run, only in its output', async () => {
  const s = setup();
  const r = await go(s);
  const log = readFileSync(join(s.runDir(r.id), 'events.ndjson'), 'utf8');
  assert.ok(!/MADE-UP-ANSWER|SECRET-THOUGHT|first/.test(log), log);
});

test('no block, or a block that fails: Codex is never started with a prompt', async () => {
  const sentence = 'Ownbuddy cannot lock Codex in on this computer, so it stays off. Claude works as before.';
  for (const how of [{ noBlock: true }, { block: () => ({ error: 'no' }) }, { block: () => ({ wrap: [] }) }, { block: () => { throw new Error('broken'); } }]) {
    const s = setup({}, how);
    const r = await go(s);
    assert.deepEqual([r.status, r.error], ['failed', sentence]);
    assert.equal(calls(s.f.root).filter((c) => c.args[0] === 'exec').length, 0);
    if (how.noBlock) assert.deepEqual([calls(s.f.root), s.codex.notReady({})], [[], sentence]);
  }
});

const TOOL = item('command_execution', { command: 'cat /made/up' }, 'started');
const TRIPS = {
  'a tool line': [started, turn, TOOL],
  'a tool line hidden after an answer': [started, turn, answer(), TOOL, done],
  'a tool line after the finished turn': [started, turn, answer(), done, TOOL],
  'an unknown line': [started, turn, { type: 'something.new' }, answer(), done],
  'an unknown item': [started, turn, item('web_search'), answer(), done],
  'an error item that is no warning': [started, turn, item('error', { message: 'x' }), answer(), done],
  'a file change': [started, answer(), item('file_change'), done],
  'broken JSON': [started, turn, answer(), '{"type":"turn.comp', done],
  'plain text': [started, 'Running a command', answer(), done],
  'JSON that is no object': [started, 'null', answer(), done],
  'a message without text': [started, item('agent_message'), done],
};

test('the tripwire: the whole process tree stops, and nothing is kept, proposed or saved', async () => {
  for (const [name, lines] of Object.entries(TRIPS)) {
    const s = setup({ lines, child: true, hang: true, stderr: 'MADE-UP-ANSWER on stderr' });
    seen.length = 0;
    const r = await go(s);
    assert.deepEqual([r.status, r.error, r.output, r.hasProposal, r.cost, seen.length], ['failed', 'Codex tried to use a tool, so Ownbuddy stopped it. Nothing was changed. Try again, or use Claude.', undefined, false, null, 0], name);
    assert.deepEqual(s.runs.files(r.id).filter((n) => /output|proposal/.test(n)), [], name);
    assert.ok(!everyFile(s.runDir(r.id)).join().includes('MADE-UP-ANSWER'), name);
    const pid = Number(readFileSync(join(s.f.root, 'child.pid'), 'utf8'));
    await wait(() => !alive(pid));
    assert.equal(s.runs.list().length, 1, `${name}: no second try`);
  }
});

test('a tripwire on a last line without a line end also throws the answer away', async () => {
  const s = setup({ lines: [started, answer(), done, '{"type":"item.'], cut: true });
  const r = await go(s);
  assert.deepEqual([r.status, r.output, r.hasProposal], ['failed', undefined, false]);
});

test('a kind the app writes itself is not saved after a tripwire', async () => {
  let saved = 0;
  const s = setup({ lines: [answer(), TOOL, done] }, { kinds: { 'letter-ask': kind({ finalize: undefined, save: () => { saved += 1; return {}; } }) } });
  assert.deepEqual([(await go(s)).status, saved], ['failed', 0]);
});

const FIXED = 'Codex could not finish. If this Mac uses a proxy, Codex does not work through it in Ownbuddy.';
test('failures in plain words: a failed turn, an error event, no answer, no finished turn, a bad exit', async () => {
  const long = 'x'.repeat(400);
  const table = [
    [{ lines: [started, turn, { type: 'turn.failed', error: { message: `made-up limit\nmore` } }] }, 'Codex could not finish: made-up limit'],
    [{ lines: [started, { type: 'error', message: long }, answer(), done] }, `Codex could not finish: ${'x'.repeat(300)}`],
    [{ lines: [started, turn, done] }, FIXED],
    [{ lines: [started, turn, answer()] }, FIXED],
    [{ lines: [started, answer(), done], code: 1, stderr: 'made-up crash\n' }, FIXED],
    [{ lines: [started], code: 1 }, FIXED],
  ];
  for (const [plan, error] of table) {
    const r = await go(setup(plan));
    assert.deepEqual([r.status, r.error, r.output, r.hasProposal], ['failed', error, undefined, false], JSON.stringify(plan).slice(0, 80));
  }
});

test('signed out, too old, unreadable, or an unknown feature that is on: refused, and no prompt is sent', async () => {
  const known = [...new Set([...OFF, ...SEEN_ON])];
  const table = [
    [{ login: 1 }, /^Sign in to Codex/],
    [{ said: 'Not logged in\n' }, /^Sign in to Codex/],
    [{ said: 'Logged in using an API key - sk-made-up\n' }, /API key, so each answer would cost money/],
    [{ version: 'codex-cli 0.177.9\n' }, /too old/],
    [{ version: 'codex-cli 0.9.0\n' }, /too old/],
    [{ version: 'codex-cli 0.178.0-alpha.1\n' }, /could not read/],
    [{ version: 'something else\n' }, /could not read/],
    [{ features: [] }, /could not read/],
    [{ features: [...known, 'brand_new_tool'] }, /newer than Ownbuddy has tested/],
    [{ features: known, stuck: ['shell_tool'] }, /newer than Ownbuddy has tested/], // a switch that no longer works
  ];
  for (const [plan, words] of table) {
    const s = setup(plan);
    const r = await go(s);
    assert.match(r.error, words, JSON.stringify(plan).slice(0, 80));
    assert.equal(calls(s.f.root).filter((c) => c.args[0] === 'exec').length, 0);
  }
  const newer = setup({ version: 'codex-cli 1.0.0\n' });
  assert.equal((await go(newer)).status, 'done');
});

test('a changed program file is asked again; only feature names it knows are switched off', async () => {
  const s = setup({ features: ['shell_tool', 'unified_exec'] });
  await go(s);
  writeFileSync(s.program, `${readFileSync(s.program, 'utf8')}\n// changed\n`);
  await go(s);
  const all = calls(s.f.root);
  assert.equal(all.filter((c) => c.args[0] === '--version').length, 2);
  assert.deepEqual(all.at(-1).args.filter((a, i, l) => l[i - 1] === '--disable'), ['shell_tool', 'unified_exec']);
});

test('a task that is not on the list is refused before the start, also with a short CV', async () => {
  const packed = (name) => ({ name, lane: 'claude', pack: true, build: () => ({ program: 'claude', scope: 'localReadOnly', prompt: PROMPT, pack: { files: ['cv.md'], modes: [] } }), finalize: () => ({}) });
  const kinds = Object.fromEntries(['evaluate', 'pdf', 'cover', 'interview-prep', 'outreach-draft', 'offer-help'].map((n) => [n, packed(n)]));
  const s = setup({}, { kinds });
  mkdirSync(join(s.f.dataDir, 'career'), { recursive: true });
  writeFileSync(join(s.f.dataDir, 'career', 'cv.md'), 'Short made-up CV\n');
  const words = 'Codex helps with some tasks. This one needs Claude for now.';
  for (const [name, params] of [['evaluate', {}], ['pdf', {}], ['cover', {}], ['interview-prep', {}], ['outreach-draft', { where: 'proposal' }]]) {
    assert.equal(s.runs.check(name, params).error, words, name);
    const r = await go(s, name, params);
    assert.deepEqual([r.status, r.error, r.sent ?? null], ['failed', words, null], name);
  }
  assert.deepEqual(calls(s.f.root), []);
  for (const [name, params] of [['outreach-draft', { where: 'email' }], ['offer-help', {}]]) assert.equal(s.runs.check(name, params).error, words, name);
});

test('no Job hunt task goes to Codex, also from a hand-written settings file', async () => {
  const s = setup({}, { kinds: RUN_KINDS });
  writeFileSync(join(s.f.dataDir, 'ui-state', 'settings.json'), JSON.stringify({ ai: { areas: { career: 'codex' } } }));
  const words = 'Codex helps with some tasks. This one needs Claude for now.';
  const tasks = [...AREAS.career.map((name) => [name, {}]), ['form-fill', { form: 'no-such-form' }]];
  for (const [name, params] of tasks) assert.ok(s.runs.check(name, params).error, name);
  const started = s.runs.start('cv-ingest', { input: { text: 'Made-up CV' } });
  if (started.ok) assert.equal((await end(s.runs, started.run.id)).status, 'failed');
  assert.deepEqual(calls(s.f.root), []);
  assert.equal(codexAllows('form-fill', { form: 'note-add' }), true);
  assert.equal(codexAllows('form-fill', { form: 'made-up-job-form' }), false);
});

// Real kinds: what a page is told must allow the group whose files go into the prompt.
test('every task on the list is ready for Codex before the start', () => {
  const s = setup({}, { kinds: RUN_KINDS });
  for (const name of ['notes-ask', 'notes-sum', 'notes-summary', 'learn-ask', 'reminder-draft', 'people-ask', 'form-fill', 'letter-ask', 'letter-read', 'expense-ask']) {
    assert.equal(s.runs.check(name, name === 'form-fill' ? { form: 'note-add' } : {}).error, undefined, name);
  }
});

test('an Ownbuddy Codex folder that is a link stops Codex before it is started with a prompt', async () => {
  const s = setup();
  const elsewhere = join(s.f.root, 'elsewhere');
  mkdirSync(elsewhere);
  mkdirSync(join(s.codexHome, '..'), { recursive: true });
  symlinkSync(elsewhere, s.codexHome);
  const r = await go(s);
  assert.equal(r.error, 'The Ownbuddy folder for Codex is a link, or does not belong to you, so Codex was not started.');
  assert.equal(calls(s.f.root).filter((c) => c.args[0] === 'exec').length, 0);
});

test('the block is made first, and version, features and sign in are all asked inside it without network', async () => {
  const s = setup();
  await go(s);
  const all = calls(s.f.root);
  assert.deepEqual(all.map((c) => c.env.MADE_UP_LOCK), ['offline', 'offline', 'offline', 'offline', 'on']);
  assert.equal(s.locks.length, 1);
});

test('the signature is checked before the first start and again when the file changes; a bad one starts nothing', async () => {
  const s = setup();
  await go(s);
  await go(s);
  assert.equal(s.signs.length, 1);
  writeFileSync(s.program, `${readFileSync(s.program, 'utf8')}\n// changed\n`);
  await go(s);
  assert.equal(s.signs.length, 2);
  const bad = setup({}, { sign: () => { throw new Error('not signed'); } });
  const r = await go(bad);
  assert.equal(r.error, 'This Codex is not signed by OpenAI, or was changed, so Ownbuddy did not start it.');
  assert.deepEqual(calls(bad.f.root), []);
});

test('the real signature check refuses a program that OpenAI did not sign', { skip: process.platform !== 'darwin' && 'codesign is a macOS program' }, () => {
  const s = setup();
  for (const program of [s.program, '/bin/ls']) assert.throws(() => checkSignature(program), program);
});

test('a program inside a Codex folder is not used', () => {
  const s = setup();
  for (const dir of [join(s.f.root, '.codex', 'bin'), join(s.codexHome, 'bin'), join(s.theirs, 'bin')]) {
    mkdirSync(dir, { recursive: true });
    const program = join(dir, 'codex');
    writeFileSync(program, 'x');
    chmodSync(program, 0o755);
    assert.equal(createCodex({ candidates: [program], env: { HOME: s.f.root, CODEX_HOME: s.theirs } }).find().path, null, dir);
  }
});

test('a child in its own process group is stopped too, and the run does not wait for it', async () => {
  for (const how of ['tool line', 'cancel']) {
    const s = setup({ child: 'own group', hang: true, lines: how === 'cancel' ? [started] : [started, TOOL] });
    const id = s.runs.start('letter-ask', {}).run.id;
    await wait(() => existsSync(join(s.f.root, 'child.pid')));
    const pid = Number(readFileSync(join(s.f.root, 'child.pid'), 'utf8'));
    if (how === 'cancel') s.runs.cancel(id);
    await end(s.runs, id);
    await wait(() => !alive(pid));
  }
  // it ends by itself and leaves a child that holds the output open: the run is settled shortly after
  const s = setup({ child: 'own group' });
  const at = Date.now();
  const r = await go(s);
  assert.equal(r.status, 'done');
  assert.ok(Date.now() - at < 6000);
  process.kill(Number(readFileSync(join(s.f.root, 'child.pid'), 'utf8')), 'SIGKILL');
});

test('what Codex writes on its error stream is nowhere, and a failure is a fixed sentence', async () => {
  const s = setup({ lines: [started], code: 1, stderr: 'SECRET-ON-STDERR\n' });
  const r = await go(s);
  assert.equal(r.error, 'Codex could not finish. If this Mac uses a proxy, Codex does not work through it in Ownbuddy.');
  assert.ok(!everyFile(s.runDir(r.id)).join().includes('SECRET-ON-STDERR'));
});

test('only known field names are allowed on an allowed line', () => {
  const bad = [
    { ...started, extra: 1 }, { ...turn, tool: 'x' }, { ...answer(), call: {} }, item('agent_message', { text: 'x', tool_calls: [] }), item('reasoning', { text: 'x', command: 'ls' }),
    item('error', { message: 'x', severity: 'warning', exec: 1 }), { ...done, output: 'x' }, { type: 'turn.completed', usage: { input_tokens: 1, shell: 'x' } },
    { type: 'turn.failed', error: { message: 'x', command: 'y' } }, { type: 'error', message: 'x', command: 'y' }, item('agent_message', { text: 'x', id: { nested: 1 } }),
  ];
  for (const line of bad) assert.deepEqual(parseCodexLine(JSON.stringify(line)), [{ type: 'blocked' }], JSON.stringify(line));
  const real = { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 0 } };
  assert.equal(parseCodexLine(JSON.stringify(real))[0].ok, true);
});

test('only "Reconnecting... n/m", with or without one reason after it, is not a failure', async () => {
  const again = { type: 'error', message: 'Reconnecting... 2/5' };
  assert.equal((await go(setup({ lines: [started, again, answer(), done] }))).status, 'done');
  const why = { type: 'error', message: 'Reconnecting... 2/5 (stream disconnected before completion: error sending request for url (https://example.invalid/v1))' };
  assert.equal((await go(setup({ lines: [started, why, answer(), done] }))).status, 'done');
  for (const message of ['Reconnecting... 2/5 stream disconnected', 'Reconnecting... 2/5 (a) b', 'Reconnecting... 2/5\n(a)', 'Reconnecting...', 'reconnecting... 2/5']) {
    assert.equal(parseCodexLine(JSON.stringify({ type: 'error', message }))[0].ok, false, message);
  }
  assert.match(parseCodexLine(JSON.stringify({ type: 'error', message: 'error sending request' }))[0].text, /proxy/);
});

test('the ChatGPT sentence is required, not only a good exit', () => {
  assert.deepEqual(['Logged in using ChatGPT\n', 'WARNING: x\nLogged in using ChatGPT\n', 'Not Logged in using ChatGPT\n', 'Logged in using ChatGPT and an API key\n', ''].map(accountOf), ['chatgpt', 'chatgpt', '', 'api-key', '']);
});

test('a line that waits for the network ends the run at once, and the process with it', async () => {
  const s = setup({ lines: [started, turn, { type: 'error', message: 'Reconnecting... waiting for network (made up)' }], hang: true });
  const r = await go(s);
  assert.deepEqual([r.status, r.error.startsWith('Codex could not reach the internet.')], ['failed', true]);
});
