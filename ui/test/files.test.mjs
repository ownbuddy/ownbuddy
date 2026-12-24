import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile, readData, readText, FileTooBigError, MAX_BYTES } from '../src/files.mjs';

const dir = mkdtempSync(join(tmpdir(), 'lo-files-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('missing file and folder', () => {
  assert.deepEqual(readFile(join(dir, 'nope.md')), { state: 'missing' });
  mkdirSync(join(dir, 'sub'));
  assert.deepEqual(readFile(join(dir, 'sub')), { state: 'missing' });
  assert.equal(readData(join(dir, 'nope.md')), null);
  assert.equal(readData(join(dir, 'sub')), null);
  assert.equal(readText(join(dir, 'nope.md')), null);
});

test('ordinary file is read', () => {
  const f = join(dir, 'a.md');
  writeFileSync(f, 'hello');
  assert.deepEqual(readFile(f), { state: 'ok', text: 'hello' });
  assert.equal(readData(f), 'hello');
  assert.equal(readText(f), 'hello');
});

test('6 MB file is too big', () => {
  const f = join(dir, 'big.md');
  writeFileSync(f, Buffer.alloc(6 * 1024 * 1024, 97));
  const r = readFile(f);
  assert.equal(r.state, 'too-big');
  assert.equal(r.size, 6 * 1024 * 1024);
  assert.throws(() => readData(f), (e) => {
    assert.ok(e instanceof FileTooBigError);
    assert.equal(e.code, 'OWNBUDDY_TOO_BIG');
    assert.equal(e.file, 'big.md');
    assert.ok(!e.message.includes(dir));
    return true;
  });
  assert.equal(readText(f), null);
});

test('exactly 5 MB is still read', () => {
  const f = join(dir, 'edge.md');
  writeFileSync(f, Buffer.alloc(MAX_BYTES, 98));
  const r = readFile(f);
  assert.equal(r.state, 'ok');
  assert.equal(r.text.length, MAX_BYTES);
  assert.equal(readData(f).length, MAX_BYTES);
});

test('byte-order mark is stripped once, a second one stays', () => {
  const f = join(dir, 'bom.md');
  writeFileSync(f, '﻿﻿abc');
  for (const t of [readFile(f).text, readData(f), readText(f)]) assert.equal(t, '﻿abc');
  writeFileSync(f, '﻿abc');
  assert.equal(readData(f), 'abc');
});
