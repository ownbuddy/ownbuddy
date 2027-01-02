// The setup check is shown at once when nothing changed, and never old after a career file changed, by hand or by the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { createSetupReads } from '../src/data/setup.mjs';

function setup(t) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  writeFiles(temp.dataDir, { 'career/cv.md': '# Sam Example\n' });
  let at = Date.now();
  let n = 0;
  const waits = [];
  const run = () => { n += 1; const stdout = JSON.stringify({ missing: [], n }); return waits.length ? waits.shift().then(() => ({ ok: true, stdout })) : Promise.resolve({ ok: true, stdout }); };
  const reads = createSetupReads({ rootDir: temp.rootDir ?? temp.dataDir, dataDir: temp.dataDir }, { run, now: () => at });
  reads.clear();
  return { reads, waits, later: (ms) => { at += ms; }, file: join(temp.dataDir, 'career', 'cv.md'), see: async () => (await reads.doctor()).data.n, asked: () => n };
}
const settle = () => new Promise((ok) => setImmediate(ok));

test('unchanged files: kept for a minute, then the last answer at once and a new one behind it', async (t) => {
  const s = setup(t);
  assert.equal(await s.see(), 1);
  assert.equal(await s.see(), 1);
  s.later(61_000);
  assert.equal(await s.see(), 1);
  await settle();
  assert.equal(await s.see(), 2);
});

test('a changed or removed file: the very next look has the new answer, at any age', async (t) => {
  const s = setup(t);
  await s.see();
  writeFileSync(s.file, '# Sam Example\n\nmore\n');
  assert.equal(s.reads.cachedDoctor(), null);
  assert.equal(await s.see(), 2);
  s.later(120_000);
  rmSync(s.file);
  assert.equal(await s.see(), 3);
});

test('a file changed while a check runs: the next look does not share that check, and its answer is not kept', async (t) => {
  const s = setup(t);
  let go;
  s.waits.push(new Promise((ok) => { go = ok; }));
  const slow = s.see();
  writeFileSync(s.file, '# Sam Example\n\nmore\n');
  assert.equal(await s.see(), 2);
  go();
  assert.equal(await slow, 1);
  assert.equal(await s.see(), 2);
  assert.equal(s.asked(), 2);
});
