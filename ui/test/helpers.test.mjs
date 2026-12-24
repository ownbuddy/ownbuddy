import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, startApp, assertUnderTemp } from './helpers.mjs';

test('helpers: a folder outside the temp dir is refused', async () => {
  assert.throws(() => assertUnderTemp('/'), /outside the temp dir/);
  assert.throws(() => assertUnderTemp(process.cwd()), /outside the temp dir/);
  const t = makeTemp();
  try {
    await assert.rejects(startApp({ dataDir: process.cwd(), rootDir: t.rootDir }), /outside the temp dir/);
    await assert.rejects(startApp({ dataDir: t.dataDir, rootDir: process.cwd() }), /outside the temp dir/);
  } finally { t.cleanup(); }
});

test('helpers: a link inside temp that points outside is refused', () => {
  const t = makeTemp();
  try {
    const link = join(t.base, 'link');
    symlinkSync(process.cwd(), link);
    assert.throws(() => assertUnderTemp(link), /outside the temp dir/);
    mkdirSync(join(t.base, 'ok'));
    assertUnderTemp(join(t.base, 'ok'));
  } finally { t.cleanup(); }
});

test('helpers: startApp uses a given temp folder', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { assert.equal(app.temp, null); } finally { await app.close(); t.cleanup(); }
});
