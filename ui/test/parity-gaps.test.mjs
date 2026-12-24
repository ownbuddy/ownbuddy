// Parity gaps found by QA (2026-12-10): made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render as actionResult } from '../src/pages/career-actions.mjs';

test('B5: the action result text has one full stop, not two', async () => {
  const entry = { id: 'e1', ok: true, action: 'status', summary: 'Done', sentence: 'Set application 5, Example Co, from Evaluated to Discarded.', exit: 0, time: '2026-12-10T10:00:00Z', tech: [], output: '' };
  const page = await actionResult({ params: { logId: 'e1' }, dataDir: '/nonexistent', state: { memoryEntry: () => entry } });
  const body = page.body.__html;
  assert.match(body, /from Evaluated to Discarded\. Exit code/);
  assert.ok(!/\.\./.test(body.replace(/\.\.\//g, '')));
});

// ---- pages on a started app, made-up data ----
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, writeFiles } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { DEFAULT_FILTERS } from '../src/data/explore.mjs';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const TOKEN = 'e'.repeat(64);
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const none = { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [] } }) };

test('C4: Awaiting your decision is grouped as in the old dashboard, with Apply next', async () => {
  const rows = ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|',
    '| 1 | 2026-11-01 | Good Example | Engineer | 4.4/5 | Evaluated | | [1](reports/001-g-2026-11-01.md) | |',
    '| 2 | 2026-11-02 | Flag Example | Engineer | 4.6/5 | Evaluated | | [2](reports/002-f-2026-11-02.md) | |',
    '| 3 | 2026-11-03 | Low Example | Engineer | 3.2/5 | Evaluated | | | |',
    '| 4 | 2026-11-04 | Blank Example | Engineer | | Evaluated | | | |',
    '| 5 | 2026-11-05 | Done Example | Engineer | 4.9/5 | Applied | | | |'].join('\n') + '\n';
  const app = await startApp({ scriptReads: none });
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': rows,
    'career/reports/001-g-2026-11-01.md': '# Evaluation\n\n**Score:** 4.4/5\n**Legitimacy:** High Confidence\n',
    'career/reports/002-f-2026-11-02.md': '# Evaluation\n\n**Score:** 4.6/5\n**Legitimacy:** Proceed with Caution\n' });
  try {
    const body = (await get(app.port, '/career')).body;
    const p = plain(body);
    const at = (t) => p.indexOf(t);
    assert.ok(at('Recommended') > 0 && at('Recommended') < at('Check the posting first'));
    assert.ok(at('Check the posting first') < at('Below the apply line'));
    assert.ok(at('Below the apply line') < at('Not scored yet'));
    assert.match(p, /Apply next: Good Example ?, 4\.4/);
    assert.match(body, /href="\/career\/applications\/1\/apply">Apply next/);
    assert.doesNotMatch(p, /Apply next: Flag Example/);
    assert.doesNotMatch(p, /Done Example/);
    assert.match(p, /Blank Example/);
  } finally { await app.close(); }
});

test('C6: fresh matches have Evaluate and Add to pipeline (through the scan run that holds the role, else from the history)', async () => {
  const f = makeFakeRoot();
  const dataData = join(f.dataDir, 'career', 'data');
  mkdirSync(dataData, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync(join(dataData, 'scan-history.tsv'), ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation',
    `https://example.com/jobs/20\t${day}\tlever\tSite Engineer\tFresh Co\tadded\tBerlin`,
    `https://example.com/jobs/21\t${day}\tlever\tData Engineer\tOther Co\tadded\tBerlin`].join('\n'));
  const stateDir = join(f.dataDir, 'ui-state');
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: RUN_KINDS });
  const fakeRun = { id: '20261210-100000-aaaaaaaa', kind: 'scan-free', status: 'done' };
  const held = { ...runs, list: () => [fakeRun], get: (id) => (id === fakeRun.id ? fakeRun : runs.get(id)) };
  mkdirSync(join(stateDir, 'runs', fakeRun.id), { recursive: true });
  writeFileSync(join(stateDir, 'runs', fakeRun.id, 'results.json'), JSON.stringify({ kind: 'scan-free', offers: [{ url: 'https://example.com/jobs/20', company: 'Fresh Co', title: 'Site Engineer', location: 'Berlin' }] }));
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runs: held, scriptReads: none });
  try {
    const body = (await get(app.port, '/career')).body;
    assert.equal((body.match(/action="\/career\/do\/ai-evaluate"/g) ?? []).length, 3); // the quick evaluate box and two roles
    assert.match(body, /name="url" value="https:\/\/example.com\/jobs\/21"/);
    assert.equal((body.match(/>Add to pipeline</g) ?? []).length, 2);
    assert.equal((body.match(/name="source" value="history"/g) ?? []).length, 1); // the role no run holds
    assert.match(body, /action="\/career\/do\/scan-inbox-add"/);
    assert.match(body, /name="one" value="https:\/\/example.com\/jobs\/20"/);
    assert.match(body, /name="runId" value="20261210-100000-aaaaaaaa"/);
  } finally { await app.close(); rmSync(f.root, { recursive: true, force: true }); }
});

const JOB = (id, name, status, positive = ['engineer']) => ({ id, name, status, engine: 'full', every: 1, unit: 'days', timezone: 'UTC', filters: { ...DEFAULT_FILTERS, ats: ['lever'], positive } });
const J1 = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const J2 = '4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5e';

test('C15 and C19: scheduled counters, tabs, search and a run history per scan', async () => {
  const f = makeFakeRoot();
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify({ ok: true, scheduler: { installed: false },
    jobs: [JOB(J1, 'Berlin backend', 'active'), JOB(J2, 'Remote data', 'paused', ['analyst'])],
    runs: [{ jobId: J1, state: 'success', rolesFound: 4 }, { jobId: J1, state: 'success', rolesFound: 2 }, { jobId: J1, state: 'failed' }, { jobId: J2, state: 'success', rolesFound: 0 }] }));
  const stateDir = join(f.dataDir, 'ui-state');
  const runs = createRuns({ stateDir, jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kinds: RUN_KINDS });
  const r1 = { id: '20261210-100000-bbbbbbbb', kind: 'scheduled-run', status: 'done', params: { id: J1 }, createdAt: '2026-12-10T10:00:00.000Z', startedAt: '2026-12-10T10:00:01.000Z' };
  const r2 = { id: '20261210-090000-cccccccc', kind: 'scheduled-run', status: 'failed', params: { id: J2 }, createdAt: '2026-12-10T09:00:00.000Z' };
  mkdirSync(join(stateDir, 'runs', r1.id), { recursive: true });
  writeFileSync(join(stateDir, 'runs', r1.id, 'results.json'), JSON.stringify({ kind: 'scheduled-run', offers: [], summary: { status: 'ok', found: 3, message: 'Scan finished' } }));
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runs: { ...runs, list: () => [r1, r2], get: (id) => [r1, r2].find((r) => r.id === id) ?? runs.get(id) } });
  try {
    const all = (await get(app.port, '/career/scan?tab=scheduled')).body;
    const p = plain(all);
    assert.match(p, /1 Active scans/);
    assert.match(p, /4 Runs/);
    assert.match(p, /6 Roles found/);
    assert.match(p, /75% Success rate/);
    assert.match(p, /All scans 2/);
    assert.match(p, /Active 1/);
    assert.match(p, /Paused 1/);
    assert.match(all, /Berlin backend/);
    assert.match(all, /Remote data/);
    assert.match(p, /Done · 3 roles found Scan finished/);
    assert.ok(all.includes(`href="/career/runs/${r1.id}"`));
    const active = plain((await get(app.port, '/career/scan?tab=scheduled&show=active')).body);
    assert.match(active, /Berlin backend/);
    assert.doesNotMatch(active, /Remote data/);
    const paused = plain((await get(app.port, '/career/scan?tab=scheduled&show=paused')).body);
    assert.doesNotMatch(paused, /Berlin backend/);
    assert.match(paused, /Remote data/);
    const found = plain((await get(app.port, '/career/scan?tab=scheduled&q=ANALYST')).body);
    assert.match(found, /Remote data/);
    assert.doesNotMatch(found, /Berlin backend/);
    assert.match(plain((await get(app.port, '/career/scan?tab=scheduled&q=zzz')).body), /No scheduled scan matches/);
  } finally { await app.close(); rmSync(f.root, { recursive: true, force: true }); }
});

test('C48: the apply checklist lists the portal tips', async () => {
  const app = await startApp({ scriptReads: none });
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-11-01 | Good Example | Engineer | 4.4/5 | Evaluated | | | |\n' });
  try {
    const r = await get(app.port, '/career/applications/1/apply');
    assert.equal(r.status, 200);
    const p = plain(r.body);
    assert.match(p, /Portal tips/);
    for (const name of ['Workday', 'iCIMS', 'Greenhouse', 'Lever', 'Ashby']) assert.ok(p.includes(name), name);
    assert.match(p, /Create an account first\. The form does not keep a draft without one\./);
  } finally { await app.close(); }
});
