import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runKind, parseEmployerResult } from '../src/run/run-kinds/employer-check.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { scriptEntry } from '../src/run/scripts.mjs';

const ENV = { stateDir: '/tmp/x-state', runId: '20261213-101500-ab12cd34' };
const out = (o) => JSON.stringify({ verdict: 'found', match: 'exact', employerUrl: 'https://jobs.example.test/acme/1', board: 'https://jobs.example.test/acme', live: 'open', complete: true, near: [], evidence: 'ok', ...o });

test('employer-check is registered as a scan lane node run on an allow-listed script', () => {
  assert.equal(RUN_KINDS['employer-check'].lane, 'scan');
  assert.equal(scriptEntry('confirmAtEmployer').file, 'confirm-at-employer.mjs');
  assert.equal(scriptEntry('confirmAtEmployer').kind, 'run');
});

test('build refuses a bad link and keeps company and title out of the arguments', () => {
  assert.ok(runKind.build({ url: 'not a url' }, ENV).error);
  assert.ok(runKind.build({ url: 'file:///etc/passwd' }, ENV).error);
  assert.ok(runKind.build({}, ENV).error);
  const wrote = [];
  const env = { ...ENV, state: { writeIn: (id, name, text) => wrote.push({ id, name, text }) } };
  const b = runKind.build({ url: 'https://agg.example.test/jobs/1', company: 'Acme Test Co', title: 'Backend Engineer' }, env);
  assert.deepEqual([b.program, b.key], ['node', 'confirmAtEmployer']);
  assert.equal(b.args[0], '--input');
  assert.ok(b.args[1].endsWith('/runs/20261213-101500-ab12cd34/posting.json'));
  assert.equal(b.args[2], '--json');
  const joined = JSON.stringify(b.args);
  assert.ok(!/Acme|Backend|agg\.example/.test(joined));
  assert.equal(wrote.length, 1);
  assert.equal(wrote[0].name, 'posting.json');
  assert.deepEqual(JSON.parse(wrote[0].text), { url: 'https://agg.example.test/jobs/1', company: 'Acme Test Co', title: 'Backend Engineer' });
});

test('build writes nothing when there is no run folder yet (confirm page)', () => {
  let called = false;
  const b = runKind.build({ url: 'https://agg.example.test/jobs/1' }, { stateDir: '/tmp/x', state: { writeIn: () => { called = true; } } });
  assert.ok(!b.error);
  assert.equal(called, false);
});

test('finalize keeps each verdict and proposes nothing', () => {
  const cases = [
    { verdict: 'employer_url', match: '' },
    { verdict: 'found', match: 'origin' },
    { verdict: 'found', match: 'near' },
    { verdict: 'found', match: 'contained' },
    { verdict: 'found', live: 'closed' },
    { verdict: 'unidentified', employerUrl: '' },
    { verdict: 'no_board', employerUrl: '' },
    { verdict: 'board_without_role', employerUrl: '', near: [{ title: 'Other Role', url: 'https://jobs.example.test/acme/2' }] },
  ];
  for (const c of cases) {
    const fin = runKind.finalize(out(c));
    assert.equal(fin.proposal, null);
    const saved = JSON.parse(fin.artifacts['employer.json']);
    assert.equal(saved.verdict, c.verdict);
    if (c.match !== undefined) assert.equal(saved.match, c.match);
    if (c.live) assert.equal(saved.live, c.live);
  }
  const near = JSON.parse(runKind.finalize(out({ verdict: 'board_without_role', near: [{ title: 'Other Role', url: 'https://jobs.example.test/acme/2' }] })).artifacts['employer.json']).near;
  assert.deepEqual(near, [{ title: 'Other Role', url: 'https://jobs.example.test/acme/2' }]);
});

test('finalize accepts { text } output and refuses unreadable or unknown results', () => {
  assert.ok(runKind.finalize({ text: out({}) }).artifacts);
  assert.ok(runKind.finalize('not json').error);
  assert.ok(runKind.finalize(JSON.stringify({ verdict: 'evil' })).error);
  assert.equal(parseEmployerResult(out({ employerUrl: 'javascript:alert(1)', live: 'weird', match: 'x' })).employerUrl, '');
  assert.equal(parseEmployerResult(out({ live: 'weird' })).live, 'unknown');
});
