import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { parseStatusLog, readStatusLog } from '../src/data/status-log.mjs';
import { mergeHistory, readHistory, sourceLabel } from '../src/data/history.mjs';
import { attempt } from '../src/files.mjs';

const line = (...c) => c.join('\t');
const TRACKER = [{ num: 1, company: 'Acme', role: 'Engineer' }, { num: 2, company: 'Beta', role: 'Analyst' }, { num: 2, company: 'Other', role: 'Dup' }];

test('status log: comments, blank lines, dash from, note ignored', () => {
  const r = parseStatusLog(['# header', '', line(1, '2026-12-01', '-', 'Applied', 'set-status', 'a note'), line(2, '2026-12-02', 'Applied', 'interview', 'web')].join('\n'));
  assert.equal(r.unreadable, 0);
  assert.deepEqual(r.entries.map((e) => [e.line, e.num, e.date, e.from, e.to, e.source, e.undone]), [
    [3, 1, '2026-12-01', null, 'Applied', 'set-status', false],
    [4, 2, '2026-12-02', 'Applied', 'Interview', 'web', false],
  ]);
});

test('status log: a retraction marks the right earlier line undone and is not its own row', () => {
  const t = [line(1, '2026-12-01', '-', 'Applied', 'set-status'), line(2, '2026-12-01', '-', 'Applied', 'set-status'),
    line(1, '2026-12-02', 'Applied', 'Rejected', 'set-status'), line(1, '2026-12-03', 'Rejected', '-', 'set-status')].join('\n');
  const { entries } = parseStatusLog(t);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map((e) => e.undone), [false, false, true]);
  const again = parseStatusLog(`${t}\n${line(1, '2026-12-04', 'Applied', '-', 'set-status')}`).entries;
  assert.deepEqual(again.map((e) => e.undone), [true, false, true]);
});

test('status log: a correction replaces the date of the earlier line with the same number and status', () => {
  const t = [line(1, '2026-12-01', '-', 'Applied', 'set-status'), line(2, '2026-12-01', '-', 'Applied', 'set-status'), line(1, '2026-11-28', '-', 'Applied', 'correction')].join('\n');
  const { entries } = parseStatusLog(t);
  assert.deepEqual(entries.map((e) => [e.num, e.date]), [[1, '2026-11-28'], [2, '2026-12-01']]);
});

test('status log: unknown source kept, unreadable lines counted', () => {
  const t = [line(1, '2026-12-01', '-', 'Applied', 'mystery'), 'not a log line', line('x', '2026-12-01', '-', 'Applied', 'web'), line(1, '2026-13-01', '-', 'Applied', 'web'), line(1, '2026-12-01', '-', 'Applied')].join('\n');
  const r = parseStatusLog(t);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].source, 'mystery');
  assert.equal(r.unreadable, 4);
  assert.equal(sourceLabel('mystery'), 'mystery');
  assert.equal(sourceLabel('set-status'), 'Claude Code chat');
});

test('status log: both file locations, none, and too big', () => {
  const a = makeTemp();
  const b = makeTemp();
  const c = makeTemp();
  const d = makeTemp();
  try {
    const row = line(1, '2026-12-01', '-', 'Applied', 'manual');
    writeFiles(a.dataDir, { 'career/data/status-log.tsv': row });
    writeFiles(b.dataDir, { 'career/status-log.tsv': row });
    assert.equal(readStatusLog(a.dataDir).entries.length, 1);
    assert.equal(readStatusLog(b.dataDir).entries.length, 1);
    assert.deepEqual(readStatusLog(c.dataDir), { entries: [], unreadable: 0 });
    writeFiles(d.dataDir, { 'career/data/status-log.tsv': `${row}\n`.repeat(100000) + 'x'.repeat(5 * 1024 * 1024) });
    const r = attempt(() => readStatusLog(d.dataDir));
    assert.equal(r.value, null);
    assert.equal(r.error.code, 'OWNBUDDY_TOO_BIG');
  } finally { a.cleanup(); b.cleanup(); c.cleanup(); d.cleanup(); }
});

const S = (num, date, to, source, extra = {}) => ({ line: 1, num, date, from: null, to, source, undone: false, ...extra });
const localIso = (date, h = 12) => new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).toISOString();
const uiStatus = (id, date, num, to, h = 12) => ({ id, time: localIso(date, h), action: 'status', ok: true, sentence: 'Set', change: { num, from: 'Applied', to }, args: {} });

test('merge: a web line matched to a UI entry gets its link and is not listed twice', () => {
  const rows = mergeHistory([S(1, '2026-12-05', 'Interview', 'web')], TRACKER, [uiStatus('u1', '2026-12-05', 1, 'Interview')]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].resultId, 'u1');
  assert.equal(rows[0].sourceText, 'This app');
  assert.equal(rows[0].company, 'Acme');
});

test('merge: an unmatched web line says Web dashboard; other UI entries are listed', () => {
  const rows = mergeHistory([S(1, '2026-12-05', 'Interview', 'web')], TRACKER, [
    uiStatus('u1', '2026-12-06', 1, 'Interview'), { id: 'u2', time: localIso('2026-12-05'), action: 'delete', ok: false, refused: true, sentence: 'Delete 3' }]);
  assert.equal(rows.length, 3);
  const web = rows.find((r) => r.kind === 'status');
  assert.equal(web.sourceText, 'Web dashboard');
  assert.equal(web.resultId, null);
  assert.deepEqual(rows.filter((r) => r.kind === 'other').map((r) => r.resultId).sort(), ['u1', 'u2']);
});

test('merge: two web lines take two entries, newest to newest; a shared number uses the first row', () => {
  const rows = mergeHistory([S(2, '2026-12-05', 'Applied', 'web'), S(2, '2026-12-05', 'Applied', 'web')], TRACKER, [uiStatus('old', '2026-12-05', 2, 'Applied', 9), uiStatus('new', '2026-12-05', 2, 'Applied', 15)]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.resultId), ['new', 'old']);
  assert.equal(rows[0].company, 'Beta');
});

test('merge: order on the same date and across dates', () => {
  const rows = mergeHistory([S(1, '2026-12-05', 'Applied', 'manual'), S(2, '2026-12-05', 'Applied', 'manual'), S(1, '2026-12-07', 'Offer', 'manual')], TRACKER, [
    { id: 'a', time: localIso('2026-12-05', 8), action: 'pdf', ok: true }, { id: 'b', time: localIso('2026-12-05', 18), action: 'pdf', ok: true }]);
  assert.deepEqual(rows.map((r) => r.resultId ?? `${r.num}:${r.date}`), ['1:2026-12-07', 'b', 'a', '2:2026-12-05', '1:2026-12-05']);
});

test('merge: an undone line stays listed with its mark', () => {
  const rows = mergeHistory([S(1, '2026-12-05', 'Applied', 'set-status', { undone: true })], TRACKER, []);
  assert.equal(rows[0].undone, true);
});

test('readHistory: no state folder means no UI entries and no folder is created', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/data/status-log.tsv': line(1, '2026-12-01', '-', 'Applied', 'manual') });
    let called = 0;
    const state = { allEntries: () => { called++; return [{ id: 'x', time: localIso('2026-12-01'), action: 'pdf', ok: true }]; } };
    const r = readHistory(t.dataDir, state, TRACKER);
    assert.equal(r.rows.length, 1);
    assert.equal(called, 0);
    assert.equal(existsSync(join(t.dataDir, 'ui-state')), false);
    writeFiles(t.dataDir, { 'ui-state/keep.txt': '' });
    assert.equal(readHistory(t.dataDir, state, TRACKER).rows.length, 2);
  } finally { t.cleanup(); }
});
