import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createState, StateError, isValidName } from '../src/state.mjs';

const base = mkdtempSync(join(tmpdir(), 'lo-state-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(base, `s${n++}`, 'ui-state');

test('folder is made on first use; append and atomic write work', () => {
  const dir = fresh();
  const s = createState(dir);
  assert.equal(existsSync(dir), false);
  s.append('a.txt', 'one\n');
  s.append('a.txt', 'two\n');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
  s.writeAtomic('b.json', '{"x":1}');
  s.writeAtomic('b.json', '{"x":2}');
  assert.equal(s.readText('b.json'), '{"x":2}');
  assert.equal(s.readText('missing.txt'), null);
  assert.deepEqual(readdirSync(dir).sort(), ['a.txt', 'b.json']);
});

test('bad names are refused', () => {
  const s = createState(fresh());
  for (const bad of ['../x', 'a/b', '/etc/passwd', 'A.txt', '.hidden', 'a..b', '', 'a b', 'a\0b', null, 5]) {
    assert.throws(() => s.append(bad, 'x'), StateError, String(bad));
    assert.throws(() => s.writeAtomic(bad, 'x'), StateError);
  }
  assert.equal(isValidName('action-log.1.jsonl'), true);
});

test('a symlinked file or state folder pointing out is refused', () => {
  const outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'keep');
  const dir = fresh();
  const s = createState(dir);
  s.append('ok.txt', 'x');
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'link.txt'));
  assert.throws(() => s.append('link.txt', 'bad'), StateError);
  assert.throws(() => s.writeAtomic('link.txt', 'bad'), StateError);
  assert.equal(readFileSync(join(outside, 'secret.txt'), 'utf8'), 'keep');
  const linkDir = join(base, 'linkdir');
  symlinkSync(outside, linkDir);
  assert.throws(() => createState(linkDir).append('x.txt', 'bad'), StateError);
  assert.equal(existsSync(join(outside, 'x.txt')), false);
});

test('log: newest first, paging, lookup by id, notes as length only', () => {
  const s = createState(fresh());
  const ids = [];
  for (let i = 1; i <= 5; i++) {
    ids.push(s.appendLog({ action: 'set-status', args: { number: i, note: 'private words' }, exit: 0, summary: `s${i}` }).id);
  }
  const p1 = s.readLogPage({ page: 1, pageSize: 2 });
  assert.deepEqual(p1.entries.map((e) => e.summary), ['s5', 's4']);
  assert.equal(p1.pages, 3);
  assert.equal(p1.total, 5);
  assert.deepEqual(s.readLogPage({ page: 3, pageSize: 2 }).entries.map((e) => e.summary), ['s1']);
  assert.equal(s.readLogPage({ page: 99, pageSize: 2 }).page, 3);
  const e = s.getLogEntry(ids[0]);
  assert.equal(e.args.noteLength, 13);
  assert.equal('note' in e.args, false);
  assert.equal(JSON.stringify(e).includes('private words'), false);
  assert.equal(s.getLogEntry('nope'), null);
});

test('empty log and a damaged line', () => {
  const dir = fresh();
  const s = createState(dir);
  assert.deepEqual(s.readLogPage(), { entries: [], page: 1, pages: 1, total: 0 });
  s.appendLog({ action: 'a', summary: 'first' });
  s.append('action-log.jsonl', 'not json\n');
  s.appendLog({ action: 'a', summary: 'second' });
  assert.deepEqual(s.readLogPage().entries.map((e) => e.summary), ['second', 'first']);
});

test('rotation at the cap keeps one old file and reads across both', () => {
  const dir = fresh();
  const s = createState(dir, { maxLogBytes: 600 });
  for (let i = 1; i <= 12; i++) s.appendLog({ action: 'a', summary: `n${i}`, pad: 'x'.repeat(60) });
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, ['action-log.1.jsonl', 'action-log.jsonl']);
  assert.ok(readFileSync(join(dir, 'action-log.jsonl')).length <= 600);
  const page = s.readLogPage({ pageSize: 100 });
  assert.equal(page.entries[0].summary, 'n12');
  assert.ok(page.total >= 4 && page.total <= 12);
});

test('default cap is 5 MB', () => {
  const dir = fresh();
  const s = createState(dir);
  s.append('action-log.jsonl', 'x'.repeat(5 * 1024 * 1024 - 10) + '\n');
  s.appendLog({ action: 'a', summary: 'after' });
  assert.ok(existsSync(join(dir, 'action-log.1.jsonl')));
  assert.equal(s.readLogPage().entries[0].summary, 'after');
});

test('staged inputs live in inputs/, are pruned on their own and never push real runs out', async () => {
  const { newId, RUN_ID_RE, KEEP_INPUTS } = await import('../src/state.mjs');
  assert.match(newId(), RUN_ID_RE);
  const dir = fresh();
  const s = createState(dir);
  s.writeIn('20261201-000000-aaaaaaaa', 'meta.json', '{}');
  for (let i = 0; i < KEEP_INPUTS + 5; i += 1) s.writeInput(`20261202-0000${String(i % 60).padStart(2, '0')}-${i.toString(16).padStart(8, '0')}`, 'a.json', '{}');
  assert.ok(readdirSync(join(dir, 'inputs')).length <= KEEP_INPUTS);
  assert.deepEqual(readdirSync(join(dir, 'runs')), ['20261201-000000-aaaaaaaa']);
  assert.throws(() => s.writeInput('../x', 'a.json', 'x'), StateError);
});
