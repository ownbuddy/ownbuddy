// Studio look, round 2: Next step cards, Pipeline tray, dossier header, keyboard shortcuts. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get, writeFiles } from './helpers.mjs';
import { bestUnapplied, oldestOverdue } from '../src/next-step.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const TRACKER = `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Alpha Co | Engineer | 4.2/5 | Evaluated | | | |
| 2 | 2026-12-02 | Beta Co | Analyst | 4.7/5 | Evaluated | | | |
| 3 | 2026-12-03 | Gamma Co | Dev | 4.9/5 | Applied | | | |
`;

test('next step helpers pick the best unapplied job and the longest overdue follow-up', () => {
  const rows = [{ num: 1, status: 'Evaluated', score: 4.2, company: 'A', role: 'r' }, { num: 2, status: 'Evaluated', score: 4.7, company: 'B', role: 'r' },
    { num: 3, status: 'Applied', score: 4.9, company: 'C', role: 'r' }, { num: 4, status: 'Evaluated', score: 3.0, company: 'D', role: 'r' }];
  assert.equal(bestUnapplied(rows).href, '/career/applications/2');
  assert.equal(bestUnapplied([rows[3]]), null);
  const e = (num, days, urgency) => ({ num, company: `C${num}`, role: 'r', urgency, daysSinceApplication: days });
  assert.equal(oldestOverdue([e(1, 5, 'overdue'), e(2, 20, 'overdue'), e(3, 40, 'urgent')]).href, '/career/applications/2');
  assert.equal(oldestOverdue([e(3, 40, 'urgent')]), null);
});

test('every Career page shows a Next step card that links to an existing page, no style attribute', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': TRACKER });
    for (const p of ['/career', '/career/applications', '/career/inbox', '/career/runs', '/career/analytics', '/career/cv', '/career/portals', '/career/documents', '/career/history', '/career/settings', '/career/assistant']) {
      const b = (await get(app.port, p)).body;
      assert.match(b, /<aside class="next-step" aria-label="Next step">[^]*?Beta Co, 4\.7 out of 5[^]*?href="\/career\/applications\/2"/, p);
      assert.doesNotMatch(b, /\sstyle=/, p);
    }
    const scan = (await get(app.port, '/career/scan')).body;
    assert.match(scan, /2 good jobs are waiting/);
    assert.doesNotMatch(scan, /Beta Co/); // the Find jobs card names no company
  } finally { await app.close(); }
});

test('Pipeline: sentence case tabs, merged company cell, selection tray; application: dossier with next date', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': TRACKER });
    const b = (await get(app.port, '/career/applications')).body;
    assert.match(b, /Evaluated <span class="tab-count">2<\/span>/);
    assert.doesNotMatch(b, /EVALUATED|APPLIED/);
    assert.match(b, /<td data-label="Company and role" class="c-company">[^]*?Beta Co[^]*?<span class="role">Analyst<\/span>/);
    assert.match(b, /<div class="tray"><span class="sel" id="tray-count"[^>]*>Nothing selected yet<\/span><button type="submit" class="btn btn-primary btn-sm">Compare selected/);
    assert.match(b, /formaction="\/career\/selection"/);
    const d = (await get(app.port, '/career/applications/2')).body;
    assert.match(d, /<header class="page-head app-head dossier">/);
    assert.match(d, /<dt>Score<\/dt>[^]*?<dt>Status<\/dt>[^]*?<dt>Next date<\/dt>/);
    assert.match(d, /More actions/);
  } finally { await app.close(); }
});

test('keyboard shortcuts: static files, no inline script, help panel hidden, CSP serves them', async () => {
  const app = await startApp();
  try {
    const page = (await get(app.port, '/career')).body;
    assert.match(page, /<script src="\/static\/keys\.js" defer><\/script>/);
    assert.match(page, /<div class="keys-help" id="keys-help" role="dialog"[^>]*hidden>/);
    assert.equal((page.match(/<script(?![^>]*\ssrc=)/g) ?? []).length, 0);
    const js = await get(app.port, '/static/keys.js');
    assert.equal(js.status, 200);
    for (const k of ["h: '/'", "t: '/career'", "p: '/career/applications'", "f: '/career/follow-ups'"]) assert.ok(js.body.includes(k), k);
    assert.match(js.body, /isContentEditable/); // ignored while typing
    assert.equal((await get(app.port, '/static/tray.js')).status, 200);
    assert.equal((await get(app.port, '/static/pages.css')).status, 200);
  } finally { await app.close(); }
});

test('pages.css: no outside urls, no uppercase, under 300 lines; new js files have no outside urls', () => {
  const css = readFileSync(join(UI, 'static', 'pages.css'), 'utf8');
  assert.doesNotMatch(css, /https?:\/\/|@import|url\(|text-transform:\s*uppercase/);
  assert.ok(css.split('\n').length <= 300);
  for (const n of ['keys.js', 'tray.js']) assert.doesNotMatch(readFileSync(join(UI, 'static', n), 'utf8'), /https?:\/\//);
});
