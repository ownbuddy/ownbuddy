// Tests for the job-search test selection, on fixture folders (no real repo).
// Run: node --test 'scripts/checks/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { GUARD_TESTS, selectCareerTests } from './select-tests.mjs';

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'select-tests-'));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

const BASE = {
  'lib/dates.mjs': 'export const d = 1;\n',
  'lib/format.mjs': "import { d } from './dates.mjs';\nexport const f = d;\n",
  'followup-log.mjs': 'console.log("log");\n',
  'other.mjs': 'export {};\n',
  'tests/dates.test.mjs': "import { d } from '../lib/dates.mjs';\n",
  'tests/format.test.mjs': "import { f } from '../lib/format.mjs';\n",
  'tests/followup-log.test.mjs': "spawn('node', ['followup-log.mjs']);\n",
  'tests/unrelated.test.mjs': 'export {};\n',
  'tests/mjs-files.test.mjs': 'export {};\n',
  'tests/no-root-suites.test.mjs': 'export {};\n',
  'tests/some-policy.test.mjs': 'export {};\n',
  'tests/other-contract.test.mjs': 'export {};\n',
  'tests/x-guard.test.mjs': 'export {};\n',
  'tests/node_modules/skipped.test.mjs': "import '../../lib/dates.mjs';\n",
};

test('a changed lib file picks its direct and indirect importer tests', () => {
  const dir = fixture(BASE);
  try {
    const r = selectCareerTests(dir, ['job-search/lib/dates.mjs']);
    assert.equal(r.mode, 'selected');
    assert.ok(r.files.includes('tests/dates.test.mjs'));
    assert.ok(r.files.includes('tests/format.test.mjs'), 'through lib/format.mjs');
    assert.ok(!r.files.includes('tests/unrelated.test.mjs'));
    assert.ok(!r.files.some((f) => f.includes('node_modules')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a changed script picks the test that names it', () => {
  const dir = fixture(BASE);
  try {
    const r = selectCareerTests(dir, ['job-search/followup-log.mjs']);
    assert.equal(r.mode, 'selected');
    assert.ok(r.files.includes('tests/followup-log.test.mjs'));
    assert.match(r.why.get('tests/followup-log.test.mjs'), /mentions followup-log\.mjs/);
    assert.ok(!r.files.includes('tests/dates.test.mjs'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a changed test picks itself', () => {
  const dir = fixture(BASE);
  try {
    const r = selectCareerTests(dir, ['job-search/tests/unrelated.test.mjs']);
    assert.deepEqual(r.files.filter((f) => f === 'tests/unrelated.test.mjs'), ['tests/unrelated.test.mjs']);
    assert.equal(r.why.get('tests/unrelated.test.mjs'), 'changed itself');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('guard tests always run, by list and by name', () => {
  const dir = fixture(BASE);
  try {
    const r = selectCareerTests(dir, ['job-search/other.mjs']);
    assert.equal(r.mode, 'selected');
    for (const g of ['mjs-files', 'no-root-suites', 'some-policy', 'other-contract', 'x-guard']) {
      assert.ok(r.files.includes(`tests/${g}.test.mjs`), g);
    }
    assert.ok(!r.files.includes('tests/dates.test.mjs'));
    assert.ok(GUARD_TESTS.includes('yaml-empty-document'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a change outside job-search selects nothing', () => {
  const dir = fixture(BASE);
  try {
    assert.equal(selectCareerTests(dir, ['ui/server.mjs']).mode, 'none');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('strict: shared test infrastructure changes still run only related and guard tests', () => {
  const dir = fixture(BASE);
  try {
    for (const p of ['job-search/package.json', 'job-search/test-all.mjs', 'job-search/tests/helpers.mjs',
      '.githooks/known-test-failures-quick.txt']) {
      const r = selectCareerTests(dir, ['job-search/other.mjs', p]);
      assert.equal(r.mode, 'selected', p);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('strict: many related tests are all run, never the whole suite', () => {
  const files = { ...BASE, 'lib/hub.mjs': 'export {};\n' };
  for (let i = 0; i <= 60; i++) files[`tests/hub-${i}.test.mjs`] = "import '../lib/hub.mjs';\n";
  const dir = fixture(files);
  try {
    const r = selectCareerTests(dir, ['job-search/lib/hub.mjs']);
    assert.equal(r.mode, 'selected');
    assert.ok(r.files.includes('tests/hub-60.test.mjs'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('strict: when selection fails only the fixed guard tests run', () => {
  const r = selectCareerTests('/nonexistent/folder/for/select-tests', ['job-search/other.mjs']);
  assert.equal(r.mode, 'selected');
  assert.match(r.reason, /selection failed/);
  assert.ok(r.files.includes('tests/ui-dispatch.test.mjs'));
});

test('a test that test-all.mjs never runs (cv-visual) is never selected', () => {
  const dir = fixture({ ...BASE, 'tests/cv-visual/cv-visual.test.mjs': "import '../../lib/dates.mjs';\n" });
  try {
    const r = selectCareerTests(dir, ['job-search/lib/dates.mjs']);
    assert.ok(r.files.includes('tests/dates.test.mjs'));
    assert.ok(!r.files.includes('tests/cv-visual/cv-visual.test.mjs'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
