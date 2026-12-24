import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setModule } from '../src/modules.mjs';
import { writeSettings } from '../src/run/claude.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-safety-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
function seed(text) {
  const d = join(base, `d${n++}`);
  mkdirSync(join(d, 'ui-state'), { recursive: true });
  writeFileSync(join(d, 'ui-state', 'settings.json'), text);
  return d;
}
const f = (d) => join(d, 'ui-state', 'settings.json');

test('corrupt JSON: setModule and writeSettings throw a plain message and leave the file as it was', () => {
  const text = '{"claudePath": "/x", "claudeLanes": 2,';
  const d = seed(text);
  assert.throws(() => setModule(d, 'learn', true), /could not be read, so nothing was changed/);
  assert.throws(() => writeSettings(join(d, 'ui-state'), { claudeLanes: 1 }), /nothing was changed/);
  assert.equal(readFileSync(f(d), 'utf8'), text);
});

test('unreadable file (mode 000): refused, bytes unchanged', (t) => {
  const text = JSON.stringify({ claudePath: '/x', claudeLanes: 3 });
  const d = seed(text);
  chmodSync(f(d), 0o000);
  try {
    if (process.getuid?.() === 0) return t.skip('root can read mode 000 files');
    assert.throws(() => setModule(d, 'learn', true), /nothing was changed/);
  } finally { chmodSync(f(d), 0o600); }
  assert.equal(readFileSync(f(d), 'utf8'), text);
});

test('a good file keeps claudePath and claudeLanes when a module changes', () => {
  const d = seed(JSON.stringify({ claudePath: '/x', claudeLanes: 3 }));
  setModule(d, 'learn', true);
  const v = JSON.parse(readFileSync(f(d), 'utf8'));
  assert.equal(v.claudePath, '/x');
  assert.equal(v.claudeLanes, 3);
  assert.equal(v.modules.learn, true);
});
