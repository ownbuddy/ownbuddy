// Claude argv: no scope can write, every argv is checked, the program path never comes from a request. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp } from './helpers.mjs';
import { CAPS, TOOL_SCOPES, WRITE_CAPABLE_TOOLS, claudeCliArgs, grantsWriteCapability, scopeFrom, scopeName, toolNames, verifyClaudeArgs } from '../src/run/claude-args.mjs';
import { detectClaude, lanesFrom, readSettings, resolveClaude, usableBinary, writeSettings } from '../src/run/claude.mjs';
import { estimateRunCost, formatRunCostEstimate } from '../src/run/cost.mjs';
import { parseStreamLine, pendingOpenerLen, runErrorHint } from '../src/run/stream.mjs';

test('every scope denies Write, Edit, MultiEdit, NotebookEdit, Bash and Task, and no scope can write', () => {
  for (const name of Object.keys(TOOL_SCOPES)) {
    const argv = claudeCliArgs({ scope: name, prompt: 'Say hi', addDir: '/tmp/x/career' });
    assert.ok(argv.includes('--strict-mcp-config'), name);
    assert.equal(argv.some((a) => a.startsWith('--mcp-config')), false);
    const denied = toolNames(argv[argv.indexOf('--disallowedTools') + 1]);
    for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'Task']) assert.ok(denied.includes(t), `${name} denies ${t}`);
    assert.equal(grantsWriteCapability(TOOL_SCOPES[name]), false);
    assert.doesNotThrow(() => verifyClaudeArgs(argv, CAPS[name]));
    for (const t of ['Agent', 'Skill']) assert.ok(denied.includes(t), `${name} denies ${t}`);
    // H1: files and the web never go together
    if (name === 'localReadOnly') assert.equal(argv[argv.indexOf('--add-dir') + 1], '/tmp/x/career');
    else assert.equal(argv.includes('--add-dir'), false);
  }
  assert.deepEqual(toolNames(TOOL_SCOPES.localReadOnly.allowed), ['Read', 'Glob', 'Grep']);
  assert.ok(toolNames(TOOL_SCOPES.localReadOnly.disallowed).includes('WebFetch'));
  assert.ok(toolNames(TOOL_SCOPES.networkReadOnly.allowed).includes('WebFetch'));
  assert.equal(CAPS.writeScope, undefined);
});

test('an unknown scope name gets the narrowest scope', () => {
  for (const n of ['persisting', 'constructor', '', undefined, 'toString']) assert.equal(scopeName(n), 'localReadOnly');
});

test('verifyClaudeArgs refuses a write tool, a missing deny, a missing strict flag and an mcp config', () => {
  const good = claudeCliArgs({ scope: 'networkReadOnly', prompt: 'p' });
  const swap = (flag, value) => { const a = [...good]; a[a.indexOf(flag) + 1] = value; return a; };
  for (const t of WRITE_CAPABLE_TOOLS) assert.throws(() => verifyClaudeArgs(swap('--allowedTools', `Read,${t}`), CAPS.networkReadOnly), /allows/, t);
  assert.throws(() => verifyClaudeArgs(swap('--allowedTools', 'Bash(node x.mjs:*)'), CAPS.networkReadOnly), /Bash/);
  assert.throws(() => verifyClaudeArgs(swap('--disallowedTools', 'Task'), CAPS.networkReadOnly), /does not deny/);
  assert.throws(() => verifyClaudeArgs(swap('--disallowedTools', 'Write,Edit,NotebookEdit,Bash,Task'), CAPS.networkReadOnly), /MultiEdit/);
  assert.throws(() => verifyClaudeArgs(good.filter((a) => a !== '--strict-mcp-config'), CAPS.networkReadOnly), /strict-mcp-config/);
  assert.throws(() => verifyClaudeArgs([...good, '--mcp-config', 'x.json'], CAPS.networkReadOnly), /mcp/);
  assert.throws(() => verifyClaudeArgs([...good, '--dangerously-skip-permissions'], CAPS.networkReadOnly), /skip/);
  assert.throws(() => verifyClaudeArgs([...good, '--permission-mode', 'acceptEdits'], CAPS.networkReadOnly), /permission-mode/);
  assert.throws(() => verifyClaudeArgs(swap('--permission-mode', 'default'), CAPS.networkReadOnly), /dontAsk/);
  assert.throws(() => verifyClaudeArgs(good.filter((a, i) => a !== '--permission-mode' && good[i - 1] !== '--permission-mode'), CAPS.networkReadOnly), /dontAsk/);
  assert.throws(() => verifyClaudeArgs(swap('--disallowedTools', 'Write,Edit,MultiEdit,NotebookEdit,Bash,Task,Skill'), CAPS.networkReadOnly), /Agent/);
  assert.throws(() => verifyClaudeArgs(swap('--disallowedTools', 'Write,Edit,MultiEdit,NotebookEdit,Bash,Task,Agent'), CAPS.networkReadOnly), /Skill/);
  assert.throws(() => verifyClaudeArgs(swap('--setting-sources', 'user'), CAPS.networkReadOnly), /setting-sources/);
  assert.throws(() => verifyClaudeArgs(good.filter((a, i) => a !== '--settings' && good[i - 1] !== '--settings'), CAPS.networkReadOnly), /hooks disabled/);
  // H1: web access and personal files never go together, and a folder of files never gets a web tool
  assert.throws(() => verifyClaudeArgs([...good, '--add-dir', '/tmp/x/career'], CAPS.networkReadOnly), /personal files/);
  assert.throws(() => verifyClaudeArgs(claudeCliArgs({ scope: 'localReadOnly', prompt: 'p', addDir: '/x' }).map((a) => (a.startsWith('Read(') ? 'Read,WebSearch' : a)), CAPS.localReadOnly), /allows WebSearch/);
  assert.equal(claudeCliArgs({ scope: 'networkReadOnly', prompt: 'p', addDir: '/x' }).includes('--add-dir'), false);
  assert.throws(() => verifyClaudeArgs(good, { writes: true, network: 'fetch' }), /write capability/);
  assert.throws(() => verifyClaudeArgs(claudeCliArgs({ scope: 'localReadOnly', prompt: 'p' }).map((a) => (a.startsWith('Read(') ? 'Read,WebFetch' : a)), CAPS.localReadOnly), /allows WebFetch/);
  assert.deepEqual(toolNames(scopeFrom('Read,Write').allowed), ['Read', 'Write']); // scopeFrom only builds; verify is the gate
  assert.throws(() => verifyClaudeArgs('x'), /list/);
});

test('the program is found only in fixed places, a saved choice must be one of them, lanes are 1 to 3', () => {
  const t = makeTemp();
  const bin = join(t.base, 'bin');
  mkdirSync(bin);
  const good = join(bin, 'claude');
  const other = join(bin, 'other');
  writeFileSync(good, '#!/bin/sh\n'); chmodSync(good, 0o755);
  writeFileSync(other, '#!/bin/sh\n'); chmodSync(other, 0o755);
  const plain = join(bin, 'plain'); writeFileSync(plain, 'x'); chmodSync(plain, 0o644);
  symlinkSync(good, join(bin, 'link'));
  assert.equal(usableBinary(good), true);
  assert.equal(usableBinary(plain), false);
  assert.equal(usableBinary('relative/claude'), false);
  assert.equal(usableBinary(bin), false);
  assert.equal(usableBinary(null), false);
  assert.deepEqual(detectClaude({ candidates: [plain, good, '/nope/claude'] }), [good]);
  const stateDir = join(t.dataDir, 'ui-state');
  writeSettings(stateDir, { claudePath: other, other: 1 });
  assert.equal(resolveClaude({ stateDir, candidates: [good] }).path, good); // saved path is not a fixed place: ignored
  assert.equal(resolveClaude({ stateDir, candidates: [good, other] }).source, 'chosen');
  writeSettings(stateDir, { claudeLanes: 3 });
  assert.equal(readSettings(stateDir).other, 1); // other keys kept
  assert.equal(lanesFrom(readSettings(stateDir)), 3);
  for (const [v, want] of [[0, 1], [9, 3], ['x', 1], [2.7, 2], [undefined, 1]]) assert.equal(lanesFrom({ claudeLanes: v }), want);
  assert.equal(resolveClaude({ candidates: [] }).path, null);
  t.cleanup();
});

test('stream parsing, cost estimate and error hints', () => {
  assert.deepEqual(parseStreamLine('not json')[0].type, 'raw');
  assert.deepEqual(parseStreamLine(''), []);
  const ev = parseStreamLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', name: 'Read', input: { file_path: 'cv.md' } }] } }));
  assert.deepEqual(ev, [{ type: 'text', text: 'Hi' }, { type: 'step', label: 'Using Read: cv.md' }]);
  const res = parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', result: 'Done', total_cost_usd: 0.5, usage: { input_tokens: 10, output_tokens: 5 } }))[0];
  assert.deepEqual([res.ok, res.text, res.usd, res.tokens], [true, 'Done', 0.5, 15]);
  const part = (event) => parseStreamLine(JSON.stringify({ type: 'stream_event', event }));
  assert.equal(part(undefined).length, 0);
  assert.deepEqual(part({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }), [{ type: 'writing' }]);
  for (const t of ['thinking', 'tool_use']) assert.deepEqual(part({ type: 'content_block_start', index: 0, content_block: { type: t } }), []);
  assert.deepEqual(part({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'private words' } }), []);
  assert.equal(pendingOpenerLen('abc <<of', '<<offer:'), 4);
  const runs = [1, 2, 3].map((i) => ({ kind: 'evaluate', status: 'done', startedAt: `2026-12-0${i}`, cost: { tokens: 1000 * i, usd: i } }));
  assert.deepEqual(estimateRunCost(runs, 'evaluate', 2), { tokens: 4000, usd: 4, samples: 3 });
  assert.deepEqual(estimateRunCost(runs, 'pdf'), {});
  assert.equal(formatRunCostEstimate({}), 'uses your Claude plan');
  assert.equal(runErrorHint({ status: 'failed', error: 'Not logged in' }).kind, 'auth');
  assert.equal(runErrorHint({ status: 'failed', error: 'The author field is bad' }), null);
  assert.equal(runErrorHint({ status: 'interrupted' }).kind, 'interrupted');
  for (const e of ['Not logged in \u00b7 Please run /login', 'Invalid API key', 'OAuth token has expired', 'The token expired']) assert.equal(runErrorHint({ status: 'failed', error: e }).kind, 'auth', e);
  assert.match(runErrorHint({ status: 'failed', error: 'Not logged in' }).text, /Press Sign in to Claude, then try again/);
  const missing = runErrorHint({ status: 'failed', error: 'Claude Code is not installed on this Mac. Open Getting ready to see how to install it.' });
  assert.equal(missing.kind, 'missing');
  assert.match(missing.text, /Getting ready/);
  assert.equal(runErrorHint({ status: 'failed', error: 'The run took too long and was stopped.' }).kind, 'timeout');
  assert.equal(runErrorHint({ status: 'done' }), null);
});
