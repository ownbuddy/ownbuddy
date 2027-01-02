// Paste many jobs: reading a list (dedupe, employer link, scoring, usage limit, links pasted later, gap answers) and the
// apply queue. Fake runs and a fake Apply for me: nothing starts, nothing leaves the machine. Made-up companies only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { createPasteRun } from '../src/run/paste-run.mjs';
import { createPasteApply } from '../src/run/paste-apply.mjs';
import { LOW_REPORT } from './paste-gaps.test.mjs';

const temps = [];
const RESET = Date.UTC(2026, 11, 19, 14, 0, 0);
after(() => { for (const t of temps) t.cleanup(); });

const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-02 | Northwind Labs GmbH | direct | Staff Product Engineer | 4.1/5 | Applied | no | [001](reports/001-northwind.md) | n |
| 2 | 2026-12-03 | Freshbox | direct | Backend Engineer | 4.3/5 | Evaluated | no | [005](reports/005-freshbox.md) | n |
`;
const PIPELINE = `# Pipeline

## Pending

- [ ] https://jobs.example.com/quilty/1 | quilty.io | Full-Stack Software Engineer | Berlin
`;
const GOOD_REPORT = '# Evaluation: Brightpay — Senior Backend Engineer\n\n**Score:** 4.6/5\n\n```yaml\ncompany: "Brightpay"\nrole: "Senior Backend Engineer"\nscore: 4.6\n```\n\n## Verdict (lead)\n\n- Identity work matches.\n';

function fakeRuns() {
  let n = 0;
  const runs = new Map();
  const files = new Map();
  const api = {
    started: [],
    start(kind, params) { const id = `20261219-1200${String(n).padStart(2, '0')}-abcdef${String(n++).padStart(2, '0')}`; const r = { id, kind, params, status: 'running' }; runs.set(id, r); api.started.push(r); return { ok: true, run: r }; },
    settle(id, status, extra = {}, out = {}) { const r = { ...runs.get(id), status, ...extra }; runs.set(id, r); for (const [k, v] of Object.entries(out)) files.set(`${id}/${k}`, v); return r; },
    readFile: (id, name) => files.get(`${id}/${name}`) ?? null,
    get: (id) => runs.get(id) ?? null,
    list: () => [...runs.values()],
    proposal: () => ({ steps: [{ kind: 'saveEvaluation' }], sentence: 'Save it.' }),
    claimApply: () => '',
    finishApply: () => {},
  };
  return api;
}

function setup() {
  const t = makeTemp();
  temps.push(t);
  writeFiles(t.dataDir, { 'career/data/applications.md': TRACKER, 'career/data/pipeline.md': PIPELINE });
  const runs = fakeRuns();
  const alerts = [];
  let clock = new Date(2026, 11, 19, 12, 0, 0);
  const pr = createPasteRun({ stateDir: join(t.dataDir, 'ui-state'), dataDir: t.dataDir, runs, notify: (x) => alerts.push(x), now: () => clock });
  return { t, runs, pr, alerts, setNow: (d) => { clock = d; } };
}

const JOBS = [
  { title: 'Staff Product Engineer', company: 'Northwind Labs', location: 'Berlin', posted: '', url: '' },
  { title: 'Full-Stack Software Engineer', company: 'quilty.io', location: 'Berlin', posted: '', url: '' },
  { title: 'Senior Backend Engineer', company: 'Brightpay', location: 'Berlin', posted: '1 week ago', url: '' },
  { title: 'Principal Engineer', company: 'Zalto', location: 'Berlin', posted: '', url: '' },
];

test('a pasted list: dedupe, then one employer check and one scoring at a time, then Review with one alert', () => {
  const { runs, pr, alerts } = setup();
  let list = pr.create({ jobs: JOBS, ignored: ['86 results'], extra: [], total: 4 });
  assert.deepEqual(list.items.map((it) => it.have?.status ?? ''), ['Applied', 'In Inbox', '', '']);
  assert.equal(runs.started.length, 1);
  const ec = runs.started[0];
  assert.equal(ec.kind, 'employer-check');
  assert.equal(ec.params.company, 'Brightpay');
  assert.equal(ec.params.url, '', 'no link: the employer is looked for by company and title');
  assert.equal(ec.params.bulk, list.id);

  pr.onSettled(runs.settle(ec.id, 'done', {}, { 'employer.json': JSON.stringify({ verdict: 'found', employerUrl: 'https://jobs.example.com/brightpay/1', live: 'open' }) }));
  const [, ec2, ev] = runs.started;
  assert.equal(ev.kind, 'evaluate');
  assert.equal(ev.params.url, 'https://jobs.example.com/brightpay/1');
  assert.equal(ec2.kind, 'employer-check');
  assert.equal(ec2.params.company, 'Zalto');

  pr.onSettled(runs.settle(ev.id, 'done')); // the fetch step: the scoring run follows
  const scoring = runs.start('evaluate', { url: ev.params.url, postingRun: ev.id, bulk: list.id, bulkItem: '2' }).run;
  pr.onSettled(runs.settle(scoring.id, 'done', {}, { 'report.md': GOOD_REPORT }));
  list = pr.get(list.id);
  assert.equal(list.items[2].score, 'done');
  assert.equal(list.items[2].value, 4.6);
  assert.equal(list.items[2].scoreRun, scoring.id);
  assert.equal(list.items[2].breakdown, null);
  assert.equal(list.status, 'reading');

  pr.onSettled(runs.settle(ec2.id, 'done', {}, { 'employer.json': JSON.stringify({ verdict: 'board_without_role', live: 'unknown' }) }));
  list = pr.get(list.id);
  assert.equal(list.items[3].link, 'missing');
  assert.equal(list.status, 'review');
  assert.equal(list.words, '86 results');
  assert.equal(alerts.length, 1);
  assert.doesNotMatch(alerts[0], /Brightpay|Zalto/);
  pr.kick(list.id);
  assert.equal(alerts.length, 1);
});

test('a closed posting, a pasted link, a usage limit that pauses and resumes, then gap answers that rescore', async () => {
  const { runs, pr, setNow } = setup();
  let list = pr.create({ jobs: JOBS.slice(2), ignored: [], extra: [], total: 2 });
  pr.onSettled(runs.settle(runs.started[0].id, 'done', {}, { 'employer.json': JSON.stringify({ verdict: 'found', employerUrl: 'https://jobs.example.com/b/1', live: 'closed' }) }));
  list = pr.get(list.id);
  assert.equal(list.items[0].link, 'closed');
  const zaltoCheck = runs.started.at(-1);
  pr.onSettled(runs.settle(zaltoCheck.id, 'done', {}, { 'employer.json': JSON.stringify({ verdict: 'no_board' }) }));
  assert.equal(pr.get(list.id).status, 'review');

  assert.equal(pr.setLink(list.id, 1, 'https://jobs.example.com/zalto/7').ok, true);
  const ev = runs.started.at(-1);
  assert.equal(ev.kind, 'evaluate');
  assert.equal(pr.get(list.id).status, 'reading');
  pr.onSettled(runs.settle(ev.id, 'failed', { error: `Claude AI usage limit reached|${RESET / 1000}` }));
  list = pr.get(list.id);
  assert.equal(list.items[1].score, 'pending');
  assert.equal(list.pausedUntil, new Date(RESET).toISOString());
  const before = runs.started.length;
  pr.tick();
  assert.equal(runs.started.length, before, 'nothing starts while the limit holds');
  setNow(new Date(RESET + 60000));
  pr.tick();
  const again = runs.started.at(-1);
  assert.equal(again.kind, 'evaluate');
  assert.notEqual(again.id, ev.id);
  pr.onSettled(runs.settle(again.id, 'done'));
  const scored = runs.start('evaluate', { url: again.params.url, postingRun: again.id, bulk: list.id, bulkItem: '1' }).run;
  pr.onSettled(runs.settle(scored.id, 'done', {}, { 'report.md': LOW_REPORT }));
  list = pr.get(list.id);
  assert.equal(list.items[1].value, 3.4);
  assert.equal(list.items[1].breakdown.questions.length, 3);

  const written = [];
  const writeFacts = async (f) => { written.push(...f); return { ok: true }; };
  const none = await pr.answerGaps(list.id, 1, { 'python and django': { level: 'no' } }, { writeFacts });
  assert.equal(none.saved, 0, 'a bare No writes nothing and scores nothing again');
  const r = await pr.answerGaps(list.id, 1, { 'python and django': { level: 'little', note: 'a Django side project' }, _more: { note: 'I built React dashboards for 3 years' } }, { writeFacts });
  assert.equal(r.ok, true);
  assert.deepEqual(written, ['Skill I told Claude: Python and Django: I know it a little. a Django side project.', 'I told Claude: I built React dashboards for 3 years']);
  list = pr.get(list.id);
  assert.equal(list.items[1].prev, 3.4);
  assert.equal(list.items[1].score, 'running');
  assert.equal(list.status, 'reading');
  const off = await pr.answerGaps(list.id, 0, {}, { writeFacts });
  assert.equal(off.ok, false);
});

test('the apply queue: score order, waiting jobs do not block, below 4.0 is passed anyway, pause and stop', async () => {
  const { t, runs, pr } = setup();
  const list = pr.create({ jobs: JOBS.slice(2), ignored: [], extra: [], total: 2 });
  const id = list.id;
  // Both jobs scored: Brightpay 4.6, Zalto 3.4.
  pr.store.update(id, { status: 'review' }, {
    0: { link: 'found', employerUrl: 'https://jobs.example.com/b/1', score: 'done', value: 4.6, scoreRun: 'r0' },
    1: { link: 'found', employerUrl: 'https://jobs.example.com/z/1', score: 'done', value: 3.4, scoreRun: 'r1' },
  });
  const jobs = new Map();
  const oc = {
    calls: [],
    start(input) { oc.calls.push(input); const jid = `20261219-13000${oc.calls.length}-abcdef0${oc.calls.length}`; jobs.set(jid, { id: jid, status: 'running', gate: 'pending', steps: {} }); return { ok: true, id: jid }; },
    get: (jid) => jobs.get(jid) ?? null,
    list: () => [...jobs.values()],
    anyway(jid) { oc.anyways = [...(oc.anyways ?? []), jid]; },
  };
  let num = 1;
  const deps = { runs, dataDir: t.dataDir, appendLog: () => {}, wait: async () => {}, busyMs: 0, busyTries: 1,
    runWriteSequence: async () => { num += 1; return { ok: true, results: [{ data: { num: String(num === 2 ? 5 : 9) } }], changed: ['x'] }; } };
  const pa = createPasteApply({ pasteRun: pr, oneClick: oc, deps });
  assert.equal(pa.start(id, []).ok, false);
  const started = pa.start(id, [0, 1], 'Zalto first');
  assert.equal(started.ok, true);
  await started.done;
  let l = pr.get(id);
  assert.deepEqual(l.order, [1, 0]);
  assert.match(l.orderNote, /Zalto first, as you asked/);
  // The first job is Zalto; its evaluation row is found by report number 5 (Freshbox row 2 in this made-up tracker).
  assert.equal(oc.calls.length, 1);
  assert.equal(oc.calls[0].queue, true);
  assert.equal(oc.calls[0].n, 2);
  assert.equal(l.items[1].apply.status, 'started');
  await pa.tick();
  assert.equal(oc.calls.length, 1, 'a running job holds the queue');
  const zalto = jobs.get(l.items[1].apply.jobId);
  Object.assign(zalto, { status: 'waiting', gate: 'low' });
  pa.pause(id);
  await pa.tick();
  assert.deepEqual(oc.anyways, [zalto.id], 'a job ticked below 4.0 passes its gate');
  assert.equal(oc.calls.length, 1, 'paused: nothing new starts');
  await pa.resume(id).done;
  l = pr.get(id);
  assert.equal(l.items[0].apply.status, 'failed', 'Brightpay has no tracker row in this made-up data');
  const p = pa.progress(id);
  assert.deepEqual(p.map((x) => x.company), ['Zalto', 'Brightpay']);
  assert.equal(p[0].parts.status, 'waiting');
  zalto.status = 'filled';
  await pa.tick();
  assert.equal(pr.get(id).status, 'done');
  assert.equal(pa.move(id, 1, -1).ok, false);
});

test('the apply order also follows wishes written in the paste itself', async () => {
  const { pr } = setup();
  const list = pr.create({ jobs: JOBS.slice(2), ignored: ['Zalto first please'], extra: [], total: 2 });
  pr.store.update(list.id, { status: 'review' }, { 0: { score: 'done', value: 4.6, scoreRun: 'r0' }, 1: { score: 'done', value: 4.1, scoreRun: 'r1' } });
  const pa = createPasteApply({ pasteRun: pr, oneClick: { list: () => [{ status: 'running' }], get: () => null }, deps: {} });
  await pa.start(list.id, [0, 1]).done;
  assert.deepEqual(pr.get(list.id).order, [1, 0]);
  assert.match(pr.get(list.id).orderNote, /Zalto first/);
});

test('employer-check: a pasted job without a link is looked for by company and title; an empty name still needs a link', async () => {
  const { runKind } = await import('../src/run/run-kinds/employer-check.mjs');
  const env = { stateDir: join('/nowhere', 'ui-state'), runId: '20261219-120000-abcdef00' };
  const b = runKind.build({ url: '', company: 'Brightpay', title: 'Senior Backend Engineer' }, env);
  assert.equal(b.error, undefined);
  assert.deepEqual(b.contacts, ['the public job boards of the employer']);
  assert.ok(runKind.build({ url: '', company: 'Brightpay' }, env).error);
  assert.ok(runKind.build({ company: 'Brightpay', title: 'SRE' }, env).error);
});

test('a pasted list scores two jobs at a time, and starts the third only when one of them ends', () => {
  const { runs, pr } = setup();
  const jobs = ['Aaa', 'Bbb', 'Ccc'].map((c) => ({ title: 'Backend Engineer', company: `${c} Example`, location: 'Berlin', posted: '', url: `https://jobs.example.com/${c.toLowerCase()}/1` }));
  pr.create({ jobs, ignored: [], extra: [], total: 3 });
  const scoring = () => runs.started.filter((r) => r.kind === 'evaluate');
  for (let i = 0; i < 3; i += 1) {
    const check = runs.started.filter((r) => r.kind === 'employer-check')[i];
    pr.onSettled(runs.settle(check.id, 'done', {}, { 'employer.json': JSON.stringify({ verdict: 'employer_url', employerUrl: jobs[i].url, live: 'open' }) }));
  }
  assert.equal(scoring().length, 2);
  pr.onSettled(runs.settle(scoring()[0].id, 'failed', { error: 'No luck.' }));
  assert.equal(scoring().length, 3);
});
