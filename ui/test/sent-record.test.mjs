// What you sent: the copy kept when a job is marked Applied. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { makeTemp, writeFiles } from './helpers.mjs';
import { readSent, sentFile } from '../src/data/sent-record.mjs';
import { recordSent } from '../src/data/career-write.mjs';
import { sentFold } from '../src/pages/career-sent.mjs';
import { actions } from '../src/actions/status.mjs';
import { render as pdf } from '../src/pages/career-pdf.mjs';

const PDF = '%PDF-1.4 made up';
function setup() {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | 2026-12-01 | Acme | Backend Engineer | 4.1/5 | Evaluated | | [7](../reports/007-acme-2026-12-01.md) | |\n',
    'career/output/007-acme-cv-2026-12-01.pdf': PDF,
    'career/jds/007-acme-backend.md': 'Backend Engineer at Acme <b>Berlin</b>',
  });
  return t;
}

test('recordSent keeps the CV and the posting once; the page shows them; the copy is served', async () => {
  const t = setup();
  try {
    const row = { num: 7, reportNum: 7, company: 'Acme', role: 'Backend Engineer' };
    assert.equal(recordSent(t.dataDir, row, '2026-12-19'), 'saved');
    assert.equal(recordSent(t.dataDir, row, '2026-12-20'), 'kept'); // the first record stays
    const s = readSent(t.dataDir, 7);
    assert.equal(s.date, '2026-12-19'); assert.equal(s.cv, true); assert.equal(s.cover, false);
    assert.match(s.posting, /Backend Engineer at Acme/);
    const h = sentFold(t.dataDir, 7).__html;
    assert.match(h, /What you sent/); assert.match(h, /pdf\/sent-cv/); assert.doesNotMatch(h, /sent-cover/);
    assert.match(h, /&lt;b&gt;Berlin/); // posting text is escaped
    const r = await pdf({ dataDir: t.dataDir, params: { num: 7, kind: 'sent-cv' } });
    assert.equal(r.status, 200); assert.equal(r.body.toString(), PDF);
    assert.equal((await pdf({ dataDir: t.dataDir, params: { num: 7, kind: 'sent-cover' } })).status, 404);
    assert.equal(sentFile(t.dataDir, '../7', 'cv'), null);
    assert.equal(sentFold(t.dataDir, 8), '');
  } finally { t.cleanup(); }
});

test('the status action keeps a record only when Applied succeeded', () => {
  const t = setup();
  try {
    const plan = (status) => ({ args: { status, rows: [{ num: 7, reportNum: 7, company: 'Acme', role: 'Backend Engineer' }] } });
    actions.status.settled(plan('Applied'), { ok: false }, { dataDir: t.dataDir, today: '2026-12-19' });
    actions.status.settled(plan('Interview'), { ok: true }, { dataDir: t.dataDir, today: '2026-12-19' });
    assert.equal(existsSync(join(t.dataDir, 'career', 'sent', '7')), false);
    actions.status.settled(plan('Applied'), { ok: true }, { dataDir: t.dataDir, today: '2026-12-19' });
    assert.equal(JSON.parse(readFileSync(join(t.dataDir, 'career', 'sent', '7', 'sent.json'), 'utf8')).company, 'Acme');
  } finally { t.cleanup(); }
});
