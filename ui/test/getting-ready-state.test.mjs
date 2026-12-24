// What the Getting ready checklist remembers in settings.json. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readGettingReady, recordClaudeRun, markReadyShown, showAgain } from '../src/data/getting-ready-state.mjs';
import { readSettings, writeSettings } from '../src/run/claude.mjs';

const fresh = () => { const d = join(mkdtempSync(join(tmpdir(), 'gr-state-')), 'ui-state'); mkdirSync(d); return d; };
const NOW = new Date('2026-12-13T10:00:00.000Z');

test('a fresh folder reads as nothing remembered', () => {
  assert.deepEqual(readGettingReady(fresh()), { claude: null, readyShownAt: '', hidden: false });
});

test('each run outcome', () => {
  const d = fresh();
  const check = (status, error) => ({ kind: 'claude-check', cli: 'claude', status, error });
  assert.equal(recordClaudeRun(d, check('done', null), null, NOW).state, 'ok');
  assert.equal(readGettingReady(d).claude.at, NOW.toISOString());
  assert.equal(recordClaudeRun(d, check('failed', 'Not logged in · Please run /login\nmore')).state, 'signed-out');
  assert.equal(recordClaudeRun(d, check('failed', 'No network\nsecond line')).state, 'failed');
  assert.equal(readGettingReady(d).claude.detail, 'No network');
  // a missing program is not stored
  assert.equal(recordClaudeRun(d, check('failed', 'Claude Code is not installed on this Mac. Open Getting ready to see how to install it.')), null);
  assert.equal(readGettingReady(d).claude.state, 'failed');
  // any other Claude run: done sets ok, an auth failure sets signed-out, other failures and cancels write nothing
  const other = (status, error) => ({ kind: 'evaluate', cli: 'claude', status, error });
  assert.equal(recordClaudeRun(d, other('done', null)).state, 'ok');
  assert.equal(recordClaudeRun(d, other('failed', 'Invalid API key')).state, 'signed-out');
  assert.equal(recordClaudeRun(d, other('failed', 'The author field is bad')), null);
  assert.equal(recordClaudeRun(d, other('cancelled', null)), null);
  assert.equal(readGettingReady(d).claude.state, 'signed-out');
  // a script run (not Claude) writes nothing
  assert.equal(recordClaudeRun(d, { kind: 'scan-free', cli: 'node', status: 'done' }), null);
  const long = 'x'.repeat(500);
  recordClaudeRun(d, check('failed', long));
  assert.equal(readGettingReady(d).claude.detail.length, 200);
});

test('the ready message is first shown once; show again clears it', () => {
  const d = fresh();
  assert.equal(markReadyShown(d, NOW), true);
  assert.equal(readGettingReady(d).readyShownAt, NOW.toISOString());
  assert.equal(markReadyShown(d, new Date()), false);
  assert.equal(readGettingReady(d).readyShownAt, NOW.toISOString());
  assert.equal(showAgain(d), true);
  assert.equal(readGettingReady(d).readyShownAt, '');
  assert.equal(markReadyShown(d, NOW), true);
});

test('other keys such as modules survive every write', () => {
  const d = fresh();
  writeSettings(d, { modules: { career: true }, claudeLanes: 2 });
  recordClaudeRun(d, { kind: 'claude-check', cli: 'claude', status: 'done' }, null, NOW);
  markReadyShown(d, NOW);
  showAgain(d);
  const s = readSettings(d);
  assert.deepEqual(s.modules, { career: true });
  assert.equal(s.claudeLanes, 2);
  assert.equal(s.gettingReady.claude.state, 'ok');
});

test('an unreadable settings file is left untouched', () => {
  const d = fresh();
  const file = join(d, 'settings.json');
  writeFileSync(file, '{ not json');
  assert.equal(recordClaudeRun(d, { kind: 'claude-check', cli: 'claude', status: 'done' }), null);
  assert.equal(markReadyShown(d, NOW), false);
  assert.equal(showAgain(d), false);
  assert.equal(readFileSync(file, 'utf8'), '{ not json');
});

test('odd stored values are dropped', () => {
  const d = fresh();
  writeSettings(d, { gettingReady: { claude: { state: 'maybe' }, readyShownAt: 5, hidden: 'yes' } });
  assert.deepEqual(readGettingReady(d), { claude: null, readyShownAt: '', hidden: false });
});
