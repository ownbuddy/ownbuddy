// Tests for the redesign routes: stub pages, PDF download name, copy.js. Made-up data in a temp folder only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { downloadName } from '../src/pages/career-pdf.mjs';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const rowsText = (rows) => `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n${rows.join('\n')}\n`;
const TRACKER = rowsText([
  '| 1 | 2026-12-01 | Café Zoë / "Quoted" | Sr. Engineer <b> | 4.5/5 | Applied | - | [1](reports/001-a.md) | |',
  '| 2 | 2026-12-02 |  | Analyst | 3.0/5 | Evaluated | - | [2](reports/002-b.md) | |',
  '| 3 | 2026-12-03 | Gamma | Dev | 3.0/5 | Evaluated | - | | |',
]);

async function app() {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/applications.md': TRACKER,
    'career/output/cv-a-001.pdf': PDF, 'career/output/cover-001-a.pdf': PDF, 'career/output/cv-b-002.pdf': PDF,
  });
  const a = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  return { ...a, done: async () => { await a.close(); t.cleanup(); } };
}

function rawGet(port, path, method = 'GET') {
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { Host: `localhost:${port}` }, setHost: false, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail); req.end();
  });
}

test('downloadName: accents, slashes, quotes, empty parts, length', () => {
  assert.equal(downloadName({ company: 'Café Zoë / "Quoted"', role: 'Sr. Engineer <b>' }, 'cv', 1), 'cafe-zoe-quoted-sr-engineer-b-cv.pdf');
  assert.equal(downloadName({ company: '', role: 'Analyst' }, 'cover', 2), 'analyst-cover-letter.pdf');
  assert.equal(downloadName({ company: '', role: '' }, 'cv', 7), 'application-7-cv.pdf');
  assert.equal(downloadName({ company: '///', role: '"' }, 'cover', 7), 'application-7-cover-letter.pdf');
  assert.equal(downloadName(undefined, 'cv', 9), 'application-9-cv.pdf');
  const long = downloadName({ company: 'a'.repeat(100), role: 'b'.repeat(100) }, 'cv', 1);
  assert.equal(long, `${'a'.repeat(40)}-${'b'.repeat(40)}-cv.pdf`);
  assert.match(downloadName({ company: '../../etc', role: 'x' }, 'cv', 1), /^[a-z0-9-]+\.pdf$/);
});

test('new routes are 200, unknown apply number is 404', async () => {
  const a = await app();
  for (const p of ['/career/follow-ups', '/career/follow-ups?tab=overdue&q=x&page=2', '/career/history', '/career/actions', '/career/applications/1/apply', '/career/applications/3/apply']) {
    assert.equal((await get(a.port, p)).status, 200, p);
  }
  assert.equal((await get(a.port, '/career/applications/99/apply')).status, 404);
  await a.done();
});

test('bad paths are 404', async () => {
  const a = await app();
  for (const p of ['/career/applications/1/pdf/cv/x', '/career/applications/1/apply/1', '/career/applications/../apply',
    '/career/applications/1/pdf/cv/download/x', '/career/applications/1/pdf/other/download', '/career/applications/x/apply', '/career/applications/1/..%2fapply',
    '/career/applications/1234567/apply', '/career/history/1', '/career/follow-ups/1']) {
    const r = await get(a.port, p);
    assert.equal(r.status, 404, p);
  }
  await a.done();
});

test('download: attachment with the safe name; inline route unchanged', async () => {
  const a = await app();
  const d = await rawGet(a.port, '/career/applications/1/pdf/cv/download');
  assert.equal(d.status, 200);
  assert.equal(d.headers['content-type'], 'application/pdf');
  assert.equal(d.headers['content-disposition'], 'attachment; filename="cafe-zoe-quoted-sr-engineer-b-cv.pdf"');
  assert.equal(d.headers['content-security-policy'], "default-src 'none'; object-src 'self'; plugin-types application/pdf; frame-ancestors 'none'");
  assert.deepEqual(d.body, PDF);
  const c = await rawGet(a.port, '/career/applications/1/pdf/cover/download');
  assert.equal(c.headers['content-disposition'], 'attachment; filename="cafe-zoe-quoted-sr-engineer-b-cover-letter.pdf"');
  const e = await rawGet(a.port, '/career/applications/2/pdf/cv/download');
  assert.equal(e.headers['content-disposition'], 'attachment; filename="analyst-cv.pdf"');
  const i = await rawGet(a.port, '/career/applications/1/pdf/cv');
  assert.equal(i.headers['content-disposition'], 'inline; filename="cv-a-001.pdf"');
  assert.equal((await rawGet(a.port, '/career/applications/3/pdf/cv/download')).status, 404);
  assert.equal((await rawGet(a.port, '/career/applications/2/pdf/cover/download')).status, 404);
  await a.done();
});

test('HEAD has no body on the download and on copy.js', async () => {
  const a = await app();
  const d = await rawGet(a.port, '/career/applications/1/pdf/cv/download', 'HEAD');
  assert.equal(d.status, 200); assert.equal(d.body.length, 0);
  assert.ok(Number(d.headers['content-length']) > 0);
  const j = await rawGet(a.port, '/static/copy.js', 'HEAD');
  assert.equal(j.status, 200); assert.equal(j.body.length, 0);
  await a.done();
});

test('copy.js is served and passes the content rule', async () => {
  const a = await app();
  const r = await get(a.port, '/static/copy.js');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/javascript/);
  const src = readFileSync(new URL('../static/copy.js', import.meta.url), 'utf8');
  assert.equal(r.body, src);
  for (const bad of ['fetch', 'XMLHttpRequest', 'WebSocket', 'eval', 'Function(', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'import', 'localStorage', 'http:', 'https:']) {
    assert.ok(!src.includes(bad), `copy.js must not contain ${bad}`);
  }
  assert.ok(src.includes('navigator.clipboard.writeText') && src.includes('DOMContentLoaded'));
  await a.done();
});
