// Codex in the real registry, as the app is built: on macOS it can be chosen, elsewhere it cannot. With nothing chosen
// every task is Claude's. Without Codex installed only the card on Settings is new, and drawing a page starts no program.
// While tests run the adapter finds no program outside the temp folder, so the real Codex is never started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REGISTRY, registryFor } from '../src/run/providers/index.mjs';
import { createCodex } from '../src/run/providers/codex.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { get, makeTemp, startApp, writeFiles } from './helpers.mjs';
import { cleanUp } from './clean-up.mjs';

const MAC = process.platform === 'darwin';
const cleanups = [];
after(() => cleanUp(cleanups));
const PAGES = ['/', '/tasks', '/learn', '/learn/new', '/learn/new-topic', '/notes', '/letters', '/reminders', '/expenses', '/expenses/bills', '/people', '/career', '/career/runs'];

async function serve({ settings } = {}) {
  const temp = makeTemp();
  if (settings !== undefined) writeFiles(temp.dataDir, { 'ui-state/settings.json': settings });
  const app = await startApp({ csrfToken: 'a'.repeat(64), dataDir: temp.dataDir, rootDir: temp.rootDir });
  cleanups.push(async () => { await app.close(); temp.cleanup(); });
  return { page: async (path) => { const r = await get(app.port, path); assert.equal(r.status, 200, path); return r.body; }, app, temp };
}

test('the adapter finds no program outside the temp folder while tests run', () => {
  assert.equal(createCodex({ candidates: ['/bin/sh'] }).find().path, null);
  assert.equal(createCodex({ candidates: ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'] }).find().path, null);
  const dir = mkdtempSync(join(tmpdir(), 'ownbuddy-made-up-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const made = join(dir, 'codex');
  writeFileSync(made, '#!/bin/sh\n');
  chmodSync(made, 0o755);
  assert.ok(createCodex({ candidates: [made] }).find().path);
  if (MAC) assert.equal(REGISTRY.codex.find().path, null);
});

test('the registry holds Codex on macOS only, with the block', () => {
  assert.deepEqual(Object.keys(registryFor('darwin')).sort(), ['claude', 'codex', 'copilot', 'ollama']);
  for (const platform of ['linux', 'win32']) assert.deepEqual(Object.keys(registryFor(platform)), ['claude', 'ollama'], platform);
  assert.deepEqual(Object.keys(REGISTRY).sort(), MAC ? ['claude', 'codex', 'copilot', 'ollama'] : ['claude', 'ollama']);
  assert.doesNotMatch(registryFor('darwin').codex.notReady({}), /cannot lock/);
});

test('nothing chosen means Claude for every task', () => {
  const temp = makeTemp();
  cleanups.push(() => temp.cleanup());
  const runs = createRuns({ stateDir: join(temp.dataDir, 'ui-state'), dataDir: temp.dataDir, jobSearchDir: temp.rootDir });
  const ai = Object.values(RUN_KINDS).filter((k) => k.lane === 'claude' && !['codex-check', 'ollama-look', 'ollama-check'].includes(k.name)).map((k) => k.name);
  assert.ok(ai.length > 10);
  for (const kind of ai) assert.ok([undefined, 'claude'].includes(runs.check(kind, { form: 'learn-add' }).ai?.id), kind);
  assert.equal(runs.check('learn-ask', {}).ai.id, 'claude');
});

test('an unreadable settings file stops the task only with a Codex sign in', () => {
  const temp = makeTemp();
  cleanups.push(() => temp.cleanup());
  mkdirSync(join(temp.dataDir, 'ui-state', 'settings.json'), { recursive: true }); // a folder where the file should be
  const providers = MAC ? { codex: createCodex({ candidates: [], env: { HOME: temp.rootDir } }) } : {};
  const check = () => createRuns({ stateDir: join(temp.dataDir, 'ui-state'), dataDir: temp.dataDir, jobSearchDir: temp.rootDir, providers }).check('learn-ask', {});
  assert.equal(check().ai.id, 'claude'); // never chose Codex
  writeFiles(temp.rootDir, { 'Library/Application Support/Ownbuddy/codex/auth.json': '{}' });
  if (MAC) assert.match(check().error, /Your settings file could not be read, so Ownbuddy does not know which AI you chose and sent nothing\. Open Settings, AI, to fix it\./);
  else assert.equal(check().ai.id, 'claude');
});

test('without Codex installed only the card on Settings is new, and drawing starts no program', async () => {
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'];
  const real = names.map((n) => childProcess[n]);
  const started = [];
  names.forEach((n, i) => { childProcess[n] = (...args) => { started.push(String(args[0])); return real[i](...args); }; });
  syncBuiltinESMExports();
  try {
    const s = await serve();
    for (const path of PAGES) assert.doesNotMatch((await s.page(path)).replace(/<p class="note">No paid plan\?.*?<\/p>/, ''), /Codex|Ollama|OpenAI|named-ai|the AI you chose/, path);
    // on a Mac Codex is in Settings, installed or not, so this page does not call it under development either
    assert.match(await s.page('/career/settings'), MAC ? /Other AIs are under development: Gemini\./ : /Other AIs are under development: Codex, Gemini\./);
    const settings = await s.page('/settings');
    if (MAC) {
      for (const want of ['Claude does every task unless you choose another AI here.', '>Beta</span> <span class="badge badge-neutral">Not installed</span>']) assert.ok(settings.includes(want), want);
      assert.doesNotMatch(settings, /ai-set|Which AI does the work/);
    } else {
      assert.match(settings, /<strong>Codex<\/strong> <span class="badge badge-warn">Under development<\/span>/);
      assert.equal((await get(s.app.port, '/sign-in/codex/set-up')).status, 404);
    }
    assert.ok(!existsSync(join(s.temp.dataDir, 'ui-state', 'settings.json')));
  } finally {
    names.forEach((n, i) => { childProcess[n] = real[i]; });
    syncBuiltinESMExports();
  }
  assert.deepEqual(started.filter((p) => /codex|sandbox-exec|codesign|claude/i.test(p)), []);
});
