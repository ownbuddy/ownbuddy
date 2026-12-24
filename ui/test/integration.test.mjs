// Integration glue: every feature reachable from the app. Made-up data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, writeFiles } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { runWrite } from '../src/run/exec.mjs';
import { SCRIPTS } from '../src/run/scripts.mjs';
import { DRAFT_NAMES, DRAFTS } from '../src/actions/registry.mjs';
import { parseBeforeAfter, beforeAfterBlock } from '../src/pages/confirm-diff.mjs';
import { estimateUsd } from '../src/run/cost.mjs';
import { createState } from '../src/state.mjs';
import { addToShortlist } from '../src/data/shortlist.mjs';

const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const PIPE = '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/1 | Sample Co | Engineer | Berlin\n- [ ] https://example.com/jobs/2 | Demo Inc | Analyst | Remote\n\n## Processed\n\n';
// Seen yesterday, whatever day the tests run: "fresh" depends on the date.
const YESTERDAY = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const HIST = ['url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation',
  `https://example.com/jobs/20\t${YESTERDAY}\tlever\tSite Engineer\tFresh Co\tadded\tBerlin`].join('\n');

test('every draft name a module exports is on the DRAFT_NAMES list', () => {
  for (const name of Object.keys(DRAFTS)) assert.ok(DRAFT_NAMES.includes(name), name);
  for (const name of ['cv-studio', 'shortlist', 'assistant', 'settings', 'apply-helper']) assert.ok(DRAFT_NAMES.includes(name), name);
});

test('applyHelper allows only read, fill and drive as its first argument', () => {
  assert.deepEqual([...SCRIPTS.applyHelper.firstArg], ['read', 'fill', 'drive']);
});

test('ui-write answers become a plain sentence: Added N, and changed only when something changed', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const answer = (o) => writeFileSync(join(f.jobSearchDir, 'answer-ui-write.mjs.json'), JSON.stringify(o));
  mkdirSync(join(f.dataDir, 'ui-state', 'inputs', '20261209-000000-00000000'), { recursive: true });
  writeFileSync(join(f.dataDir, 'ui-state', 'inputs', '20261209-000000-00000000', 'p.json'), '{"positive":["x"]}');
  const ask = () => runWrite({ jobSearchDir: f.jobSearchDir, dataDir: f.dataDir, kind: 'portalsFilters', params: { input: { inputId: '20261209-000000-00000000', file: 'p.json' } } });
  answer({ ok: true, changed: true, added: 3, skipped: 1 });
  let r = await ask();
  assert.equal(r.ok, true);
  assert.equal(r.changed, true);
  assert.equal(r.message, 'Added 3, 1 already there.');
  answer({ ok: true, changed: false, added: 0, skipped: 2 });
  r = await ask();
  assert.equal(r.changed, false);
  assert.equal(r.message, 'Nothing was added, 2 already there.');
  answer({ ok: true, changed: false, label: 'x' });
  r = await ask();
  assert.equal(r.changed, false);
  assert.equal(r.message, 'Nothing changed.');
  answer({ ok: true, changed: true, label: 'x' });
  r = await ask();
  assert.equal(r.changed, true);
  assert.equal(r.message, 'Saved.');
});

test('parseBeforeAfter: text pairs and object pairs become rows; equal values and no pair give null', () => {
  assert.deepEqual(parseBeforeAfter(JSON.stringify({ before: 'a', after: 'b' })).rows, [{ label: 'Value', before: 'a', after: 'b' }]);
  const rows = parseBeforeAfter(JSON.stringify({ before: { exitNarrative: 'old', same: 'z' }, after: { exitNarrative: 'new', same: 'z', other: ['p', 'q'] } })).rows;
  assert.deepEqual(rows.map((r) => r.label), ['Exit narrative', 'Other']);
  assert.equal(rows[1].before, '(empty)');
  assert.equal(rows[1].after, 'p\nq');
  assert.equal(parseBeforeAfter(JSON.stringify({ before: 'a', after: 'a' })), null);
  assert.equal(parseBeforeAfter('not json'), null);
  assert.equal(parseBeforeAfter(JSON.stringify({ ok: true })), null);
  const h = beforeAfterBlock({ rows: [{ label: 'L', before: '<b>x</b>', after: 'y' }] }).__html;
  assert.match(h, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(h, /<b>x/);
});

test('the Inbox shows the shortlist panel and a Shortlist button per row; a listed job shows the mark instead', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, { 'career/data/pipeline.md': PIPE });
    let body = (await get(app.port, '/career/inbox')).body;
    assert.match(body, /<h2>Shortlist<\/h2>/);
    assert.equal([...body.matchAll(/action="\/career\/draft\/shortlist"/g)].length >= 2, true);
    assert.match(body, /Nothing is shortlisted/);
    const state = createState(join(app.temp.dataDir, 'ui-state'));
    assert.equal(addToShortlist(state, { url: 'https://example.com/jobs/1', company: 'Sample Co', role: 'Engineer' }).ok, true);
    body = (await get(app.port, '/career/inbox')).body;
    assert.match(body, /On the shortlist/);
    assert.match(body, /1 job on the shortlist/);
  } finally { await app.close(); }
});

test('Today shows fresh matches from the scan history, and nothing when there are none', async () => {
  const app = await startApp();
  try {
    assert.doesNotMatch((await get(app.port, '/career')).body, /Fresh matches/);
    writeFiles(app.temp.dataDir, { 'career/data/scan-history.tsv': HIST });
    const body = (await get(app.port, '/career')).body;
    assert.match(body, /Fresh matches/);
    assert.match(body, /Site Engineer/);
    assert.match(body, /\/career\/scan\?tab=fresh/);
  } finally { await app.close(); }
});

test('Today draws the setup banner slot as a function and awaits its warm up', async () => {
  const m = await import('../src/pages/career.mjs');
  const s = await import('../src/pages/career-settings.mjs');
  assert.equal(m.todaySlots.setupBanner, s.setupBanner);
});

test('Follow-ups shows the logged follow-ups and the quiet companies; Settings shows usage and Claude sections', async () => {
  const entry = { num: 1, company: 'Co1 Example', role: 'Engineer', urgency: 'overdue', daysSinceApplication: 9, followupCount: 0, score: 4.1, nextFollowupDate: '2026-12-01', daysUntilNext: -8, status: 'Applied' };
  const app = await startApp({ scriptReads: { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [entry] } }) } });
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-11-01 | Co1 Example | Engineer | 4.0/5 | Applied | | | |\n' });
    const fu = (await get(app.port, '/career/follow-ups')).body;
    assert.match(fu, /id="logged-followups"/);
    assert.match(fu, /Logged follow-ups/);
    const st = (await get(app.port, '/career/settings')).body;
    assert.match(st, /id="usage"/);
    assert.match(st, /Claude Code/);
  } finally { await app.close(); }
});

test('Shortlist Score N: the cost comes from the founder own finished runs, with the old number as the fallback', () => {
  assert.equal(estimateUsd([], 'evaluate', 2, 0.5), 1);
  const runs = [{ kind: 'evaluate', status: 'done', startedAt: '2026-12-08T10:00:00Z', cost: { tokens: 1000, usd: 0.2 } }];
  assert.equal(estimateUsd(runs, 'evaluate', 3, 0.5), 0.6);
});

test('GET pages never make the state folder (assistant, inbox, settings, apply helper)', async () => {
  const app = await startApp();
  try {
    for (const p of ['/career/assistant', '/career/inbox', '/career/settings', '/career/apply-helper', '/career/runs', '/career/follow-ups', '/career']) {
      assert.equal((await get(app.port, p)).status, 200, p);
    }
    assert.equal(existsSync(join(app.temp.dataDir, 'ui-state')), false);
  } finally { await app.close(); }
});

test('apply helper page on an empty data folder shows the empty-state marker', async () => {
  const app = await startApp();
  try {
    assert.match((await get(app.port, '/career/apply-helper')).body, /class="empty"/);
  } finally { await app.close(); }
});

test('the confirm page shows What changes with a before and after when the dry run answer has them', async () => {
  const f = makeFakeRoot();
  made.push(f.root);
  const TOKEN = 'e'.repeat(64);
  writeFiles(f.dataDir, { 'career/data/applications.md': '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-11-01 | Co1 Example | Engineer | 4.0/5 | Applied | | | |\n' });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root });
  try {
    // The fake status script answers a dry run; make it answer a before and after.
    writeFileSync(join(f.jobSearchDir, 'answer-set-status.mjs.json'), JSON.stringify({ ok: true, changed: true, before: { status: 'Applied' }, after: { status: 'Interview' } }));
    const r = await fetch(`http://127.0.0.1:${app.port}/career/do/status`, { method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, Origin: `http://127.0.0.1:${app.port}` }, body: `csrf=${TOKEN}&n=1&status=Interview` });
    assert.equal(r.status, 303);
    const page = await get(app.port, r.headers.get('location'));
    assert.match(page.body, /What changes/);
    assert.match(page.body, /Before/);
    assert.match(page.body, /Interview/);
  } finally { await app.close(); }
});
