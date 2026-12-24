// Reply watch in the app: reading a pasted employer email. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { looksLikeReply, splitEmail, readReply, germanType } from '../src/data/reply-read.mjs';

const TRACKER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Northwind Labs | Backend Engineer | 4.1/5 | Interview | | | |\n| 2 | 2026-12-02 | Lumen Data | Data Engineer | 4.0/5 | Applied | | | |\n';

test('looksLikeReply: an email about an application yes; a job list or posting no', () => {
  assert.equal(looksLikeReply('Dear Alex,\nthank you for your application.'), true);
  assert.equal(looksLikeReply('From: a@b.com\nSubject: Interview\n\nPlease pick a slot.'), true);
  assert.equal(looksLikeReply('Data Engineer\nLumen Data\nBerlin\nBackend Engineer\nNorthwind\nBerlin'), false);
  assert.equal(looksLikeReply('https://jobs.example.com/apply/1'), false);
});

test('splitEmail: From and Subject at the top, the rest is the body', () => {
  assert.deepEqual(splitEmail('From: A <a@b.com>\nSubject: Hello\n\nBody line\nFrom: not a header'), { from: 'A <a@b.com>', subject: 'Hello', body: 'Body line\nFrom: not a header' });
});

test('readReply: never moves a job backwards; a rejection after an interview still applies', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/data/applications.md': TRACKER });
    const q = readReply('From: jana@northwindlabs.com\n\nHi Alex, could you share your salary expectations for the Backend Engineer role at Northwind Labs?', t.dataDir);
    assert.equal(q.rows[0].to, '');
    assert.match(q.reason, /already Interview/);
    const r = readReply('From: jana@northwindlabs.com\n\nDear Alex, unfortunately we will not move forward with your application for Backend Engineer at Northwind Labs.', t.dataDir);
    assert.equal(r.type, 'Rejected');
    assert.equal(r.rows[0].to, 'Rejected');
  } finally { t.cleanup(); }
});

test('German replies: a rejection, an interview invite and an offer are read in German too (QA bug)', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/data/applications.md': TRACKER });
    const r = readReply('Sehr geehrter Herr Beispiel, leider müssen wir Ihnen mitteilen, dass wir uns für andere Kandidaten entschieden haben. Ihre Bewerbung bei Lumen Data als Data Engineer.', t.dataDir);
    assert.equal(r.type, 'Rejected'); assert.equal(r.rows[0].to, 'Rejected');
    assert.equal(germanType('Hallo Alex, wir möchten Sie gerne zu einem Vorstellungsgespräch einladen. Bitte nennen Sie uns einen Termin.').type, 'Interview');
    assert.equal(germanType('Sehr geehrter Herr Beispiel, wir freuen uns, Ihnen ein Angebot zu machen.').type, 'Offer');
    assert.equal(germanType('Dear Alex, thanks for applying.'), null);
  } finally { t.cleanup(); }
});
