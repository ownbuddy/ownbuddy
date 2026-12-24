// tests/followup-log.test.mjs — followup-log.mjs on made-up data in temp folders.
// Run:  node --test tests/followup-log.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';
import { analyzeFromContent, parseFollowups } from '../followup-cadence.mjs';
import { localToday } from '../lib/local-today.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = join(ROOT, 'followup-log.mjs');
const TODAY = localToday();

const TRACKER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 1 | 2026-01-05 | Acme | Backend Engineer | 4.2/5 | Applied | ❌ | — | seed |',
  '| 2 | 2026-01-06 | Pipe Co | Data Engineer | 4.0/5 | Applied | ❌ | — | seed |',
  '| 3 | 2026-01-07 | Dup Co | Dev | 4.0/5 | Applied | ❌ | — | seed |',
  '| 3 | 2026-01-08 | Dup Two | Dev | 4.0/5 | Applied | ❌ | — | seed |',
  '',
].join('\n');

function fixture(followups) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'job-search-fulog-')));
  mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(join(root, 'data', 'applications.md'), TRACKER);
  const path = join(root, 'data', 'follow-ups.md');
  if (followups != null) writeFileSync(path, followups);
  return { root, path, read: () => readFileSync(path, 'utf-8') };
}

function run(f, args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: f.root,
    encoding: 'utf-8',
    timeout: 60_000,
    env: {
      ...process.env,
      JOB_SEARCH_DATA_DIR: f.root,
      JOB_SEARCH_ROOT: f.root,
      JOB_SEARCH_TRACKER: '',
      JOB_SEARCH_FOLLOWUPS: '',
      JOB_SEARCH_FOLLOWUPS_LOCK: '',
    },
  });
  assert.equal(r.error, undefined, describeSpawn(r, args.join(' ')));
  return r;
}
const done = (f) => rmSync(f.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
const json = (r) => JSON.parse(r.stdout.trim().split('\n').pop());

test('log into a missing file creates header and first row', () => {
  const f = fixture(null);
  try {
    const r = run(f, ['log', '1', '--channel', 'email', '--json']);
    assert.equal(r.status, 0, describeSpawn(r));
    const out = json(r);
    assert.deepEqual(
      { ok: out.ok, changed: out.changed, command: out.command, appNum: out.appNum, date: out.date, channel: out.channel, num: out.num },
      { ok: true, changed: true, command: 'log', appNum: 1, date: TODAY, channel: 'Email', num: 1 });
    const text = f.read();
    assert.ok(text.startsWith('# Follow-ups\n'));
    assert.ok(text.includes('| num | appNum | date | company | role | channel | contact | notes |'));
    assert.ok(text.endsWith(`| 1 | 1 | ${TODAY} | Acme | Backend Engineer | Email |  |  |\n`));
    assert.equal(parseFollowups(text).length, 1);
  } finally { done(f); }
});

test('log into a file with a # header and no final newline increments the number', () => {
  const f = fixture('# Follow-ups\n\n| # | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 7 | 1 | 2026-02-01 | Acme | Backend Engineer | Email | x | y |');
  try {
    const r = run(f, ['log', '1', '--date', '2026-03-01']);
    assert.equal(r.status, 0, describeSpawn(r));
    const text = f.read();
    assert.equal(text.match(/\| (num|#) \|/g).length, 1, 'no second header');
    const entries = parseFollowups(text);
    assert.deepEqual(entries.map((e) => e.num), [7, 8]);
    assert.equal(entries[1].date, '2026-03-01');
    assert.ok(text.includes('x | y |\n| 8 |'));
  } finally { done(f); }
});

test('pipes and line breaks are cleaned, lengths reported, text never printed', () => {
  const f = fixture(null);
  try {
    const r = run(f, ['log', '2', '--contact=-Jo|Doe', '--note=a|b\nc', '--json']);
    assert.equal(r.status, 0, describeSpawn(r));
    assert.ok(!r.stdout.includes('Doe') && !r.stderr.includes('Doe'));
    const out = json(r);
    assert.equal(out.contactLength, 7);
    assert.equal(out.noteLength, 5);
    const e = parseFollowups(f.read())[0];
    assert.equal(e.contact, '-Jo/Doe');
    assert.equal(e.notes, 'a/b c');
    assert.equal(e.company, 'Pipe Co');
    assert.equal(e.role, 'Data Engineer');
  } finally { done(f); }
});

test('long contact or note, bad channel, future and impossible dates are refused', () => {
  const f = fixture(null);
  try {
    const future = '2999-01-01';
    for (const args of [
      ['log', '1', `--contact=${'x'.repeat(121)}`],
      ['log', '1', `--note=${'x'.repeat(501)}`],
      ['log', '1', '--channel', 'Fax'],
      ['log', '1', '--date', future],
      ['log', '1', '--date', '2026-02-31'],
      ['log', 'x'],
      ['snooze', '1'],
      ['snooze', '1', '--to', '2000-01-01'],
      ['snooze', '1', '--to', '2026-13-01'],
      ['nope', '1'],
    ]) {
      const r = run(f, args);
      assert.ok(exitedNonZero(r), describeSpawn(r, args.join(' ')));
      assert.equal(r.status, 1, args.join(' '));
    }
    assert.ok(!existsSync(f.path), 'nothing written');
    const j = run(f, ['log', '1', '--date', '2026-02-31', '--json']);
    assert.equal(json(j).ok, false);
  } finally { done(f); }
});

test('unknown number exits 2, shared number exits 3', () => {
  const f = fixture(null);
  try {
    const a = run(f, ['log', '99', '--json']);
    assert.ok(exitedNonZero(a), describeSpawn(a));
    assert.equal(a.status, 2);
    assert.equal(json(a).code, 'NOT_FOUND');
    const b = run(f, ['snooze', '3', '--to', '2999-01-01']);
    assert.ok(exitedNonZero(b), describeSpawn(b));
    assert.equal(b.status, 3);
    assert.ok(!existsSync(f.path));
  } finally { done(f); }
});

test('dry run writes nothing and reports the number', () => {
  const f = fixture('# Follow-ups\n');
  try {
    const before = f.read();
    const r = run(f, ['log', '1', '--dry-run', '--json']);
    assert.equal(r.status, 0, describeSpawn(r));
    const out = json(r);
    assert.equal(out.dryRun, true);
    assert.equal(out.changed, false);
    assert.equal(out.num, 1);
    assert.equal(f.read(), before);
    const s = run(f, ['snooze', '1', '--to', '2999-01-01', '--dry-run', '--json']);
    assert.equal(json(s).dryRun, true);
    assert.equal(f.read(), before);
  } finally { done(f); }
});

test('snooze appends a pin, keeps older pins, and the cadence sees follow-up and pin', () => {
  const old = `- next #1 2026-05-01 (set 2026-04-01)`;
  const f = fixture(`# Follow-ups\n\n${old}`);
  try {
    let r = run(f, ['snooze', '1', '--to', '2999-01-01', '--json']);
    assert.equal(r.status, 0, describeSpawn(r));
    assert.deepEqual(json(r), { ok: true, changed: true, command: 'snooze', appNum: 1, date: '2999-01-01' });
    const text = f.read();
    assert.ok(text.includes(old + '\n'), 'older pin kept');
    assert.ok(text.endsWith(`- next #1 2999-01-01 (set ${TODAY})\n`));

    r = run(f, ['log', '1', '--channel', 'Phone']);
    assert.equal(r.status, 0, describeSpawn(r));
    const after = f.read();
    const res = analyzeFromContent(TRACKER, after);
    const e = res.entries.find((x) => x.num === 1);
    assert.ok(e, 'entry present');
    assert.equal(e.followupCount, 1);
    // pin set before the logged follow-up (same day): both are in the file
    assert.ok(after.includes('- next #1 2999-01-01'));
  } finally { done(f); }
});

test('snooze alone is seen by the cadence as the next date', () => {
  const f = fixture(null);
  try {
    const r = run(f, ['snooze', '1', '--to', '2999-06-01']);
    assert.equal(r.status, 0, describeSpawn(r));
    const e = analyzeFromContent(TRACKER, f.read()).entries.find((x) => x.num === 1);
    assert.equal(e.nextFollowupDate, '2999-06-01');
  } finally { done(f); }
});

test('--help prints usage and exits 0', () => {
  const f = fixture(null);
  try {
    const r = run(f, ['--help']);
    assert.equal(r.status, 0, describeSpawn(r));
    assert.match(r.stdout, /Usage:/);
  } finally { done(f); }
});

test('clear drops the pins of one application and keeps everything else', () => {
  const text = '# Follow-ups\n\n- next #1 2026-12-20 (set 2026-12-01)\n- next #2 2026-12-21 (set 2026-12-01)\n- next #1 2026-12-25 (set 2026-12-05)\n';
  const f = fixture(text);
  try {
    const dry = run(f, ['clear', '1', '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(json(dry).dryRun, true);
    assert.equal(f.read(), text);
    const r = run(f, ['clear', '1', '--json']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(json(r).changed, true);
    assert.equal(f.read(), '# Follow-ups\n\n- next #2 2026-12-21 (set 2026-12-01)\n');
    assert.equal(readFileSync(`${f.path}.bak`, 'utf-8'), text);
  } finally { done(f); }
});

test('clear with no pin, no file or extra flags is refused', () => {
  const f = fixture('# Follow-ups\n\n- next #2 2026-12-21 (set 2026-12-01)\n');
  try {
    const none = run(f, ['clear', '1', '--json']);
    assert.equal(none.status, 2);
    assert.match(none.stdout, /No pinned next date/);
    assert.equal(run(f, ['clear', '2', '--to', '2026-12-30']).status, 1);
  } finally { done(f); }
  const g = fixture(null);
  try { assert.equal(run(g, ['clear', '1']).status, 2); } finally { done(g); }
});
