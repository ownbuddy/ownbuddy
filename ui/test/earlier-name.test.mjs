// A copy that was installed as LifeOps keeps its data folder, its choices, its voice tool and its schedule under the new name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { defaultPaths } from '../src/config.mjs';
import { venvIn } from '../src/data/voice.mjs';

const CONFIG = new URL('../src/config.mjs', import.meta.url).href;
const temp = () => mkdtempSync(join(tmpdir(), 'ob-earlier-'));

test('the earlier name of the data folder setting still counts, but never while tests run', () => {
  const ask = (extra) => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...extra };
    return spawnSync(process.execPath, ['--input-type=module', '-e', `import { defaultPaths } from ${JSON.stringify(CONFIG)}; process.stdout.write(defaultPaths().dataDir)`], { env, encoding: 'utf8' }).stdout;
  };
  assert.equal(ask({ LIFE_OPS_DATA_DIR: '/tmp/earlier' }), '/tmp/earlier');
  assert.equal(ask({ LIFE_OPS_DATA_DIR: '/tmp/earlier', OWNBUDDY_DATA_DIR: '/tmp/now' }), '/tmp/now');
  assert.ok(process.env.NODE_TEST_CONTEXT);
  assert.notEqual(defaultPaths({ LIFE_OPS_DATA_DIR: '/tmp/earlier' }).dataDir, '/tmp/earlier');
});

test('light or dark and Hide private are taken over once', () => {
  for (const name of ['theme', 'mask']) {
    const code = readFileSync(fileURLToPath(new URL(`../static/${name}.js`, import.meta.url)), 'utf8');
    const run = (start) => {
      const box = new Map(Object.entries(start));
      const store = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)), removeItem: (k) => box.delete(k) };
      const el = { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, style: {} };
      const document = { documentElement: el, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, readyState: 'loading' };
      const window = { localStorage: store, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), document };
      try { runInNewContext(code, { window, document, localStorage: store, matchMedia: window.matchMedia }); } catch { /* the page parts are not here */ }
      return box;
    };
    const taken = run({ [`life-ops-ui-${name}`]: 'on' });
    assert.equal(taken.get(`ownbuddy-ui-${name}`), 'on', name);
    assert.equal(taken.get(`life-ops-ui-${name}`), 'on', 'it stays for Undo update');
    assert.equal(run({ [`life-ops-ui-${name}`]: 'on', [`ownbuddy-ui-${name}`]: 'off' }).get(`ownbuddy-ui-${name}`), 'off', 'the newer choice wins');
  }
});

test('a voice tool downloaded under the earlier name is used where it is', () => {
  const share = temp();
  assert.equal(venvIn(share), join(share, 'ownbuddy-whisper'));
  mkdirSync(join(share, 'life-ops-whisper'));
  assert.equal(venvIn(share), join(share, 'life-ops-whisper'));
  mkdirSync(join(share, 'ownbuddy-whisper'));
  assert.equal(venvIn(share), join(share, 'ownbuddy-whisper'));
});

test('a job search schedule turned on under the earlier name is still seen as on', () => {
  const agents = temp();
  const ask = () => {
    const env = { PATH: process.env.PATH, HOME: agents, JOB_SEARCH_DATA_DIR: agents, OWNBUDDY_LAUNCH_AGENTS_DIR: agents };
    const url = new URL('../../job-search/lib/ui-read/scheduled.mjs', import.meta.url).href;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log(JSON.stringify(await m.run()))`], { env, encoding: 'utf8' });
    return JSON.parse(r.stdout).scheduler;
  };
  assert.equal(ask().installed, false);
  writeFileSync(join(agents, 'io.life-ops.scheduled-scan.plist'), '<plist/>');
  assert.deepEqual([ask().installed, ask().label], [true, 'io.life-ops.scheduled-scan']);
  writeFileSync(join(agents, 'io.ownbuddy.scheduled-scan.plist'), '<plist/>');
  assert.equal(ask().label, 'io.ownbuddy.scheduled-scan');
});
