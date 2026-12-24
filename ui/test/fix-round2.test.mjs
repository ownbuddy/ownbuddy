// Fix round 2: note redaction, shared tracker numbers show no PDF anywhere, Career tabs on the Changes pages.
// Made-up data in temp folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { collectNotes, cleanAnswer, redact } from '../src/actions/log-clean.mjs';
import { render as comparePage } from '../src/pages/career-compare.mjs';
import { render as csvPage } from '../src/pages/career-csv.mjs';
import { render as applicationsPage } from '../src/pages/career-applications.mjs';

const TOKEN = 'd'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const HEAD = '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|---|\n';
const TRACKER = `${HEAD}| 1 | 2026-12-01 | Example Co | direct | Engineer | 4.0/5 | Evaluated | no | [001](reports/001-example-2026-12-01.md) | n |\n`;

async function setup() {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), TRACKER);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  const logPath = join(f.dataDir, 'ui-state', 'action-log.jsonl');
  const log = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const ask = async (name, body) => { const r = await post(`/career/do/${name}`, body); assert.equal(r.status, 303, r.body); return r.headers.location; };
  const real = () => f.calls().filter((c) => !c.argv.includes('--dry-run') && !/^(keyword-match|company-history)/.test(c.script));
  return { f, app, post, log, ask, real, logPath, close: () => app.close() };
}

test('a note with a tab: the stored note is the cleaned one the script gets, and is redacted from the log', async () => {
  const t = await setup();
  try {
    t.f.setMode('bad-json'); // the script prints a plain line that could repeat the note
    await t.post(await t.ask('status', 'n=1&status=Applied&note=aa%09bb%09cc'));
    assert.ok(t.real()[0].argv.includes('--note=aa bb cc'));
    const raw = readFileSync(t.logPath, 'utf8');
    assert.ok(!raw.includes('aa bb cc'));
    assert.ok(!raw.includes('this is not json'), 'a non-JSON line is not kept when a note was sent');
    assert.equal(t.log()[0].exit, 0);
    assert.ok(t.log()[0].summary);
  } finally { await t.close(); }
});

test('a 2 character note: its non-JSON answer lines are not logged', async () => {
  const t = await setup();
  try {
    t.f.setMode('bad-json');
    await t.post(await t.ask('status', 'n=1&status=Applied&note=ab'));
    assert.ok(t.real()[0].argv.includes('--note=ab'));
    assert.equal(t.log()[0].output, '');
    assert.equal(t.log()[0].exit, 0);
  } finally { await t.close(); }
});

test('cleanAnswer keeps non-JSON text when there is no note, and redacts with the cleaned note', () => {
  assert.equal(cleanAnswer('plain line', [], false), 'plain line');
  assert.equal(cleanAnswer('plain line', [], true), '');
  const notes = collectNotes([{ params: { note: 'aa bb cc' } }], []);
  assert.equal(redact('saw aa bb cc here', notes), 'saw (note, 8 characters) here');
  assert.match(cleanAnswer('{"note":"ab","ok":true}', [], true), /"noteLength": 2/);
});

const T2 = `${'| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n'}`
  + '| 2 | 2026-12-02 | Alpha Co | Dev | 4/5 | Applied | - | [1](reports/001-alpha-2026-12-02.md) | |\n'
  + '| 3 | 2026-12-03 | Beta Co | Dev | 4/5 | Applied | - | [2](reports/002-beta-2026-12-03.md) | |\n';
const rep = '# R\n\n**URL:** https://x.example/job\n**Score:** 4/5\n\n## A) Summary\nText.\n';
const FILES = (tracker) => ({
  'career/applications.md': tracker,
  'career/reports/001-alpha-2026-12-02.md': rep,
  'career/reports/002-beta-2026-12-03.md': rep,
  'career/output/cv-001-alpha.pdf': '%PDF-1.4 A',
  'career/output/cv-002-beta.pdf': '%PDF-1.4 B',
});
const ctx = (t, q = '') => ({ dataDir: t.dataDir, params: {}, today: '2026-12-09', query: new URLSearchParams(q) });

test('a shared tracker number shows no PDF on Compare, in the CSV and on the Pipeline', async () => {
  const shared = `${T2}| 2 | 2026-12-04 | Twin Co | Dev | 4/5 | Applied | - | [2](reports/002-beta-2026-12-03.md) | |\n`;
  const t = makeTemp(); writeFiles(t.dataDir, FILES(shared));
  const cmp = (await comparePage(ctx(t, 'n=2&n=3'))).body.__html;
  assert.doesNotMatch(cmp, /applications\/2\/pdf/);
  assert.match(cmp, /applications\/3\/pdf\/cv/);
  const csv = (await csvPage(ctx(t))).body.split('\r\n').filter(Boolean);
  assert.ok(csv.filter((l) => l.startsWith('2,')).every((l) => l.includes(',no,')), csv.join('\n'));
  assert.ok(csv.find((l) => l.startsWith('3,')).includes(',yes,'));
  const pipe = (await applicationsPage(ctx(t))).body.__html;
  const cells = [...pipe.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]);
  for (const c of cells.filter((c) => /Alpha Co|Twin Co/.test(c))) assert.ok(!/<span class="chip">PDF<\/span>/.test(c), c);
  assert.ok(cells.some((c) => /Beta Co/.test(c) && /<span class="chip">PDF<\/span>/.test(c)));
  t.cleanup();
});

test('the Changes pages and the confirmation page show the Career tabs', async () => {
  const t = await setup();
  try {
    const confirmPath = await t.ask('status', 'n=1&status=Applied');
    const tabs = (body) => /class="sec"[\s\S]*Today[\s\S]*Pipeline[\s\S]*Inbox[\s\S]*Follow-ups[\s\S]*History/.test(body);
    assert.ok(tabs((await get(t.app.port, confirmPath)).body));
    const done = await t.post(confirmPath);
    assert.ok(tabs((await get(t.app.port, done.headers.location)).body));
    assert.ok(tabs((await get(t.app.port, '/career/actions')).body));
    const missing = await get(t.app.port, '/career/actions/nope');
    assert.equal(missing.status, 404);
    assert.ok(tabs(missing.body));
  } finally { await t.close(); }
});
