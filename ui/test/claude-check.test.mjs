// The claude-check run with the fake claude program: ok, signed out, timeout; the argv, the prompt file and the working folder.
// Never the real claude, never the network. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { CAPS, claudeCliArgs, verifyClaudeArgs } from '../src/run/claude-args.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { readGettingReady, recordClaudeRun } from '../src/data/getting-ready-state.mjs';
import { runErrorHint } from '../src/run/stream.mjs';

function setup({ claude = {}, ...o } = {}) {
  const f = makeFakeRoot();
  const stateDir = join(f.dataDir, 'ui-state');
  const fc = makeFakeClaude(f.root, claude);
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, claudePath: fc.path, killGraceMs: 200, ...o });
  return { f, fc, runs, stateDir };
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!cond()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 25)); } };
const finish = async (runs) => {
  const { run } = runs.start('claude-check', {});
  await wait(() => !['queued', 'running'].includes(runs.get(run.id).status));
  return runs.get(run.id);
};

test('success gives ok', async () => {
  const { runs, stateDir } = setup();
  const r = await finish(runs);
  assert.equal(r.status, 'done');
  assert.equal(recordClaudeRun(stateDir, r, runErrorHint(r)).state, 'ok');
  assert.equal(readGettingReady(stateDir).claude.state, 'ok');
});

test('a Not logged in result gives signed-out', async () => {
  const lines = [{ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }];
  const { runs, stateDir } = setup({ claude: { lines, exit: 1 } });
  const r = await finish(runs);
  assert.equal(r.status, 'failed');
  assert.equal(runErrorHint(r).kind, 'auth');
  assert.equal(recordClaudeRun(stateDir, r, runErrorHint(r)).state, 'signed-out');
});

test('a timeout gives failed, with its first line', async () => {
  const { runs, stateDir } = setup({ claude: { delayMs: 5000 }, timeoutMs: 300 });
  const r = await finish(runs);
  assert.equal(r.status, 'failed');
  const got = recordClaudeRun(stateDir, r, runErrorHint(r));
  assert.equal(got.state, 'failed');
  assert.match(got.detail, /took too long/);
});

test('the argv has no folder and no read tool, the prompt is the fixed sentence, the working folder is a fresh temp folder', async () => {
  const { f, fc, runs, stateDir } = setup();
  const r = await finish(runs);
  const [call] = fc.calls();
  const a = call.argv;
  assert.equal(a.includes('--add-dir'), false);
  assert.equal(a.includes('--allowedTools'), false);
  assert.equal(a[a.indexOf('--model') + 1], 'haiku');
  assert.equal(a[a.indexOf('--max-turns') + 1], '1');
  const denied = a[a.indexOf('--disallowedTools') + 1].split(',');
  for (const t of ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill']) assert.ok(denied.includes(t), t);
  assert.equal(a[a.indexOf('-p') + 1], 'Reply with the single word: ready'); // no data folder note
  assert.equal(readFileSync(join(stateDir, 'runs', r.id, 'prompt.txt'), 'utf8'), 'Reply with the single word: ready');
  assert.ok(call.cwd.startsWith(tmpdir()) || call.cwd.includes('ownbuddy-claude-'));
  for (const bad of [f.jobSearchDir, f.dataDir, f.root]) assert.notEqual(call.cwd, bad);
  assert.equal(existsSync(call.cwd), false, 'the temp folder is removed when the run ends');
  assert.equal(a.some((x) => x.includes(f.dataDir)), false);
});

test('the kind is on the list, in the claude lane, 60 seconds', () => {
  assert.equal(RUN_KINDS['claude-check'].lane, 'claude');
  assert.equal(RUN_KINDS['claude-check'].timeoutMs, 60000);
});

test('verify accepts exactly the noTools argv and nothing looser', () => {
  const good = claudeCliArgs({ scope: 'noTools', prompt: 'p', addDir: '/x/career', jobSearchDir: '/x/js', runDir: '/x/r', model: 'haiku', maxTurns: 1 });
  assert.equal(good.includes('--add-dir'), false);
  assert.doesNotThrow(() => verifyClaudeArgs(good, CAPS.noTools));
  assert.throws(() => verifyClaudeArgs([...good, '--allowedTools', 'Read'], CAPS.noTools), /may not allow any tool/);
  assert.throws(() => verifyClaudeArgs([...good, '--add-dir', '/x'], CAPS.noTools), /may not allow any tool or be given a folder/);
  assert.throws(() => verifyClaudeArgs([...good, '--allowedTools', 'Read(//x/**)'], CAPS.noTools), /may not allow/);
  const noReadDeny = good.map((x) => (x.includes('Read,') ? x.replace('Read,', '') : x));
  assert.throws(() => verifyClaudeArgs(noReadDeny, CAPS.noTools), /does not deny Read/);
  // a normal local run still refuses a bare Read
  const local = claudeCliArgs({ scope: 'localReadOnly', prompt: 'p', addDir: '/x/career' });
  local[local.indexOf('--allowedTools') + 1] = 'Read';
  assert.throws(() => verifyClaudeArgs(local, CAPS.localReadOnly), /name the folders/);
});
