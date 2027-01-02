// The kept answers of the read scripts: the same answer without a second run until a file, the day or the question changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCachedRead } from '../src/run/read-cache.mjs';

function world(t, answer = () => ({ ok: true, code: 0, stdout: '{}' })) {
  const root = mkdtempSync(join(tmpdir(), 'lo-readcache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, 'data');
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  writeFileSync(join(dataDir, 'career', 'config', 'profile.yml'), 'a: 1\n');
  let runs = 0;
  let day = new Date('2027-01-02T10:00:00');
  const read = createCachedRead({ run: async (o) => { runs += 1; return answer(o, runs); }, now: () => day });
  const ask = (key = 'uiRead', args = ['profile', '--json'], extra = {}) => read({ jobSearchDir: join(root, 'job-search'), dataDir, key, args, ...extra });
  return { dataDir, ask, count: () => runs, nextDay: () => { day = new Date('2027-01-03T10:00:00'); }, later: (ms) => { day = new Date(day.getTime() + ms); } };
}

test('a second look starts nothing; two looks at once share one run', async (t) => {
  const w = world(t);
  await Promise.all([w.ask(), w.ask()]);
  await w.ask();
  assert.equal(w.count(), 1);
  await w.ask('uiRead', ['rules', '--json']);
  assert.equal(w.count(), 2);
});

test('a changed, new or removed file and a new day are seen at once', async (t) => {
  const w = world(t);
  const file = join(w.dataDir, 'career', 'config', 'profile.yml');
  await w.ask();
  writeFileSync(file, 'a: 22\n');
  await w.ask();
  assert.equal(w.count(), 2);
  writeFileSync(join(w.dataDir, 'career', 'cv.md'), '# CV\n');
  await w.ask();
  assert.equal(w.count(), 3);
  rmSync(file);
  await w.ask();
  assert.equal(w.count(), 4);
  w.nextDay();
  await w.ask();
  assert.equal(w.count(), 5);
});

test('a failed script is asked again, "too little data" is kept, and other scripts are never kept', async (t) => {
  const bad = world(t, () => ({ ok: false, code: 1, stdout: '' }));
  await bad.ask(); await bad.ask();
  assert.equal(bad.count(), 2);
  await bad.ask('analyzePatterns', []); await bad.ask('analyzePatterns', []);
  assert.equal(bad.count(), 3);
  const w = world(t);
  await w.ask('uiRead', ['scheduled', '--json']); await w.ask('uiRead', ['scheduled', '--json']);
  await w.ask('doctor', ['--json']); await w.ask('doctor', ['--json']);
  assert.equal(w.count(), 4);
});

test('the CV design: after a minute the last answer comes at once and a new one is fetched behind it', async (t) => {
  const w = world(t, (o, n) => ({ ok: true, code: 0, stdout: String(n) }));
  const look = async () => (await w.ask('cvDesign', ['status'], { stdin: '' })).stdout;
  assert.deepEqual([await look(), await look(), w.count()], ['1', '1', 1]);
  w.later(61000);
  assert.deepEqual([await look(), w.count()], ['1', 2]);
  assert.deepEqual([await look(), w.count()], ['2', 2]);
  writeFileSync(join(w.dataDir, 'career', 'config', 'profile.yml'), 'a: 333\n'); // a change is never answered with the old one
  assert.equal(await look(), '3');
  await w.ask('cvDesign', ['preview'], { stdin: '{}' });
  await w.ask('cvDesign', ['preview'], { stdin: '{}' });
  assert.equal(w.count(), 5);
});
