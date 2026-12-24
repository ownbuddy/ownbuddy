// CV page, the CV import run kind (build and finalize), and the cv-save write kind. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, writeFiles } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { runKind } from '../src/run/run-kinds/cv-ingest.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { WRITE_KINDS } from '../src/run/kinds.mjs';
import { cvReadiness, parseCvIngest } from '../src/data/setup.mjs';

const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const RUN = '20261210-101500-0a1b2c3d';

test('CV page: editor with the saved text, rendered preview, import form, no product name', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  writeFiles(f.dataDir, { 'career/cv.md': '# CV -- Example Person\n\n## Skills\n- **Tools:** Example tool\n' });
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root });
  try {
    const r = await get(app.port, '/career/cv');
    assert.equal(r.status, 200);
    assert.match(r.body, /<textarea id="cv-text" name="text"[^>]*>[^<]*Example tool/);
    assert.match(r.body, /action="\/career\/do\/cv-save"/);
    assert.match(r.body, /<strong>Tools:<\/strong> Example tool/);
    assert.match(r.body, /action="\/career\/do\/run-start"/);
    assert.match(r.body, /name="kind" value="cv-ingest"/);
    assert.doesNotMatch(r.body, /job-search/i);
    assert.doesNotMatch(r.body, /style=/);
  } finally { await app.close(); }
});

test('CV page without a CV says so and still offers the import', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  rmSync(join(f.dataDir, 'career', 'cv.md'));
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root });
  try {
    const r = await get(app.port, '/career/cv');
    assert.equal(r.status, 200);
    assert.match(r.body, /There is no CV yet/);
    assert.match(r.body, /id="cv-paste"/);
  } finally { await app.close(); }
});

test('cv-ingest run kind: a Claude run with no tools for text, empty or huge text refused', () => {
  assert.equal(RUN_KINDS['cv-ingest'], runKind);
  const b = runKind.build({ text: 'Example Person, engineer at Example Co' });
  assert.equal(b.program, 'claude');
  assert.equal(b.scope, 'noTools');
  assert.match(b.prompt, /Example Person/);
  assert.ok(runKind.build({ text: '  ' }).error);
  assert.ok(runKind.build({ text: 'x'.repeat(24001) }).error);
});

test('cv-ingest finalize: a proposal for cv-save naming the run file; errors propose nothing', () => {
  const out = 'Reading your CV.\n<<cv:start>>\n# CV -- Example Person\n\n## Skills\n- Example\n<<cv:end>>\n<<cv:seed>>{"title":"Engineer","roles":["Example"],"location":"Remote"}';
  const r = runKind.finalize(out, { runId: RUN });
  assert.match(r.artifacts['cv-ingest.md'], /^# CV -- Example Person/);
  assert.deepEqual(r.proposal.steps, [{ kind: 'cvSave', params: { input: { runId: RUN, file: 'cv-ingest.md' } } }]);
  assert.ok(Object.hasOwn(WRITE_KINDS, r.proposal.steps[0].kind));
  assert.equal(WRITE_KINDS.cvSave(r.proposal.steps[0].params).stdinFile.runId, RUN);
  for (const bad of ['no markers at all', '<<cv:error>>{"reason":"unreadable"}', '<<cv:start>>\n# half']) {
    const x = runKind.finalize(bad, { runId: RUN });
    assert.equal(x.proposal, null);
    assert.ok(x.message);
  }
});

test('setup write kinds only build uiWrite with a checked input file', () => {
  const input = { runId: RUN, file: 'profile-set.json' };
  assert.deepEqual(WRITE_KINDS.profileSet({ input }), { key: 'uiWrite', args: ['profile-set', '--json'], stdinFile: input });
  assert.deepEqual(WRITE_KINDS.cadenceSet({ input, dryRun: true }).args, ['cadence-set', '--dry-run', '--json']);
  for (const k of ['cvSave', 'profileSet', 'personalizationSet', 'memoryAdd', 'cadenceSet']) {
    assert.ok(WRITE_KINDS[k]({ input: { runId: '../x', file: 'a' } }).error);
    assert.ok(WRITE_KINDS[k]({}).error);
  }
});

test('helpers: CV readiness hint and import parsing', () => {
  assert.equal(cvReadiness('').scoreable, false);
  assert.ok(cvReadiness('short').hint);
  assert.equal(cvReadiness(`# CV\n## Experience\n${'word '.repeat(100)}`).scoreable, true);
  assert.equal(parseCvIngest('<<cv:start>>\nabc\n<<cv:end>>').markdown, 'abc');
});
