// batch/batch-prompt.md: the CV payload is written in the private output folder, never in /tmp, and deleted after the build.
// Run:  node test-all.mjs --only tests/batch-prompt-payload-path.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'batch', 'batch-prompt.md'), 'utf-8');
const step = text.split('\n').find((l) => l.startsWith('11. Write the CV content as the JSON payload'));

test('step 11 exists and names the payload in output/, not /tmp', () => {
  assert.ok(step);
  assert.match(step, /to `output\/cv-candidate-\{\{REPORT_NUM\}\}-\{company-slug\}\.json`/);
  assert.match(step, /node build-cv-html\.mjs output\/cv-candidate-/);
  assert.doesNotMatch(step.replace(/never write the payload to `\/tmp`[^.]*\./i, ''), /\/tmp\//);
});

test('step 11 deletes the payload after the build', () => {
  assert.match(step, /rm -f output\/cv-candidate-\{\{REPORT_NUM\}\}-\{company-slug\}\.json/);
});

test('no batch prompt line sends a CV payload to /tmp', () => {
  const bad = text.split('\n').filter((l) => /\/tmp\/cv-/.test(l));
  assert.deepEqual(bad, []);
});
