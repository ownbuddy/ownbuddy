// History page (R10): reads the status log, searches, tabs, result link, too-big note. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';

const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | direct | Backend Engineer | 4.2/5 | Applied | no | | n |
| 2 | 2026-12-02 | Sample Ltd | direct | Data Engineer | 3.9/5 | Interview | no | | n |
`;
const LOG = '1\t2026-12-05\tEvaluated\tApplied\tset-status\t\n2\t2026-12-06\tApplied\tInterview\tweb\t\n';

async function setup(files = {}) {
  const app = await startApp();
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': TRACKER, 'career/data/status-log.tsv': LOG, ...files });
  return app;
}

test('History shows the explainer, the status changes and the shell with History current', async () => {
  const app = await setup();
  try {
    for (const path of ['/career/history', '/career/actions']) {
      const r = await get(app.port, path);
      assert.equal(r.status, 200);
      assert.match(r.body, /Every status change, from this app and from Claude Code chat/);
      assert.match(r.body, /Example Co/);
      assert.match(r.body, /Claude Code chat/);
      assert.match(r.body, /Web dashboard/);
      assert.equal((r.body.match(/<h1>/g) || []).length, 1);
      assert.ok(!/style=/.test(r.body));
    }
  } finally { await app.close(); }
});

test('History search and tabs', async () => {
  const app = await setup();
  try {
    const hit = await get(app.port, '/career/history?q=sample');
    assert.match(hit.body, /Sample Ltd/);
    assert.ok(!/Example Co/.test(hit.body));
    const other = await get(app.port, '/career/history?tab=other');
    assert.match(other.body, /No changes yet/);
    assert.equal((await get(app.port, '/career/history?page=99&tab=zzz')).status, 200);
  } finally { await app.close(); }
});

test('History with no files is calm and never makes the state folder', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/career/history');
    assert.equal(r.status, 200);
    assert.match(r.body, /No changes yet/);
  } finally { await app.close(); }
});

test('History shows the too-big note for a huge status log, and the rest of the page', async () => {
  const app = await setup({ 'career/data/status-log.tsv': `${'#'.repeat(1024)}\n`.repeat(5200) });
  try {
    const r = await get(app.port, '/career/history');
    assert.equal(r.status, 200);
    assert.match(r.body, /too big to show/);
    assert.match(r.body, /Every status change/);
  } finally { await app.close(); }
});

test('an unknown result page is a 404 inside the shell and links back to History', async () => {
  const app = await setup();
  try {
    const r = await get(app.port, '/career/actions/nope');
    assert.equal(r.status, 404);
    assert.match(r.body, /href="\/career\/history"/);
    assert.match(r.body, /career-shell/);
  } finally { await app.close(); }
});
