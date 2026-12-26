import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, mkdirSync, readFileSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIST, SUMMARY, safePath, sealSummary, readSummary, listBackups, checkList, openListed } from './manifest.mjs';
import { world, put, tree, fakeFs, COPY, NOW } from './helpers.mjs';

async function made(t, files) {
  const w = world(t, files);
  const r = await w.run();
  assert.equal(r.ok, true);
  const dir = join(w.place, r.name);
  const summary = () => JSON.parse(readFileSync(join(dir, SUMMARY), 'utf8'));
  const reseal = (patch) => writeFileSync(join(dir, SUMMARY), JSON.stringify(sealSummary({ ...summary(), ...patch })));
  // A list someone wrote on purpose: its own checksums are right.
  const relist = (lines) => {
    const text = lines.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join('');
    writeFileSync(join(dir, LIST), text);
    reseal({ listSha: createHash('sha256').update(text).digest('hex') });
  };
  return { ...w, dir, name: r.name, summary, reseal, relist };
}
const line = (p) => ({ p, s: 1, m: 0, h: '0'.repeat(64) });

test('path rules', () => {
  for (const p of ['a', 'a b/c\nd', 'ü/ü', '日本/الف', 'x'.repeat(255), `${'y'.repeat(250)}/`.repeat(3) + 'z']) assert.equal(safePath(p), true, p);
  for (const p of ['', '/a', 'a/', 'a//b', '.', '..', 'a/../b', './a', 'a\0b', 'x'.repeat(256), `${'y'.repeat(250)}/`.repeat(4) + 'z', 'é'.repeat(128), '\ud800', 1, null]) assert.equal(safePath(p), false, String(p));
});

test('summary states: ok, partial, newer, damaged, not a backup', async (t) => {
  const w = await made(t);
  const state = async () => (await readSummary(w.dir, { version: '0.2.0' })).state;
  assert.equal(await state(), 'ok');
  const good = w.summary();
  const to = (patch) => { writeFileSync(join(w.dir, SUMMARY), JSON.stringify(sealSummary({ ...good, ...patch }))); return state(); };
  assert.equal(await to({ complete: false, missingCount: 1, missing: [{ p: 'x', why: 'gone' }] }), 'partial');
  assert.equal(await to({ complete: true, missingCount: 1 }), 'damaged');
  assert.equal(await to({ version: '0.3.0' }), 'newer');
  assert.equal(await to({ version: '0.1.9' }), 'ok');
  assert.equal(await to({ format: 2 }), 'newer');
  assert.equal(await to({ app: 'other' }), 'none');
  assert.equal(await to({ files: -1 }), 'damaged');
  writeFileSync(join(w.dir, SUMMARY), JSON.stringify({ ...good, files: 99 })); // changed by hand
  assert.equal(await state(), 'damaged');
  writeFileSync(join(w.dir, SUMMARY), '{');
  assert.equal(await state(), 'damaged');
  writeFileSync(join(w.dir, SUMMARY), 'x'.repeat(1024 * 1024 + 1));
  assert.equal(await state(), 'damaged');
  unlinkSync(join(w.dir, SUMMARY));
  assert.equal(await state(), 'none');
  writeFileSync(join(w.base, 'elsewhere.json'), JSON.stringify(good));
  symlinkSync(join(w.base, 'elsewhere.json'), join(w.dir, SUMMARY));
  assert.equal(await state(), 'damaged');
});

test('list of backups: newest first, unfinished and links left out, one summary read per backup', async (t) => {
  const w = await made(t);
  const second = await w.run({ now: () => new Date(NOW.getTime() + 60000) });
  cpSync(w.dir, join(w.place, '.ownbuddy-unfinished-0123456789abcdef'), { recursive: true });
  mkdirSync(join(w.place, 'holiday photos'));
  mkdirSync(join(w.place, '2020-01-01 00.00.00'));
  symlinkSync(w.dir, join(w.place, '2030-01-01 00.00.00'));
  const opened = [];
  const fs = fakeFs({ open: (real, p, ...rest) => { opened.push(p); return real(p, ...rest); } });
  const r = await listBackups(w.place, { fs, copyId: COPY, version: '0.2.0' });
  assert.deepEqual(r.rows.map((x) => [x.name, x.state, x.mine]), [[second.name, 'ok', true], [w.name, 'ok', true]]);
  assert.equal(r.other, 2);
  assert.equal(opened.length, 2);
  assert.equal((await listBackups(w.place, { copyId: 'other' })).rows[0].mine, false);
  assert.equal((await listBackups(w.place, { copyId: COPY, damaged: [w.name] })).rows[1].state, 'damaged');
  unlinkSync(join(w.dir, LIST));
  assert.equal((await listBackups(w.place, { copyId: COPY })).rows[1].state, 'damaged');
  assert.deepEqual(await listBackups(join(w.base, 'none')), { rows: [], other: 0 });
});

test('a good list passes, with sizes from the disk', async (t) => {
  const w = await made(t);
  mkdirSync(join(w.data, 'empty'));
  const r2 = await w.run();
  const dir = join(w.place, r2.name);
  const r = await checkList(dir, (await readSummary(dir)).summary);
  assert.equal(r.ok, true);
  assert.deepEqual(r.files.map((f) => f.p).sort(), ['notes/a.md', 'notes/deep/b.md', 'reminders.md']);
  assert.deepEqual(r.folders, ['empty']);
  assert.equal(r.bytes, 'alphabetagamma'.length);
});

test('bad lists are refused and nothing changes', async (t) => {
  const w = await made(t);
  put(w.base, 'outside/x', 'outside');
  const files = (p, text) => put(join(w.dir, 'files'), p, text);
  files('.env', 'X=placeholder');
  files('ui-state/alerts/a.sh');
  files('ui-state/runs/r/meta.json', '{"status":"running"}');
  symlinkSync(join(w.base, 'outside'), join(w.dir, 'files', 'linked'));
  symlinkSync(join(w.base, 'outside', 'x'), join(w.dir, 'files', 'filelink'));
  const table = [
    ['path', [line('../x')]], ['path', [line('/etc/x')]], ['path', [line('a//b')]], ['path', [{ d: '..' }]], ['path', [{ s: 1, m: 0, h: '0'.repeat(64) }]],
    ['kind', [line('.env')]], ['kind', [line('.ENV')]], ['kind', [line('ui-state/alerts/a.sh')]], ['kind', [{ d: '.git' }]], ['kind', [line('.restore/journal.json')]],
    ['kind', [line('ui-state/runs/r/meta.json')]],
    ['twice', [line('reminders.md'), line('reminders.md')]], ['twice', [{ d: 'reminders.md' }, line('reminders.md')]], ['twice', [line('notes/a.md'), { d: 'x' }, { d: 'x' }]],
    ['twice', [{ d: 'reminders.md/sub' }, line('reminders.md')]],
    ['link', [line('linked/x')]], ['link', [line('filelink')]], ['link', [line('notes/deep')]], ['missing', [line('nothing.md')]], ['missing', [line('gone/folder.md')]],
    ['list', ['not json']], ['list', [{ p: 'reminders.md', s: -1, m: 0, h: 'x' }]], ['list', ['x'.repeat(20000)]], ['list', ['null']],
  ];
  const before = tree(w.base);
  for (const [code, lines] of table) {
    w.relist(lines);
    assert.deepEqual(await checkList(w.dir, w.summary()), { ok: false, code }, `${code} ${JSON.stringify(lines).slice(0, 80)}`);
  }
  w.relist([line('reminders.md')]);
  assert.equal((await checkList(w.dir, w.summary())).ok, true);
  appendFileSync(join(w.dir, LIST), `${JSON.stringify(line('notes/a.md'))}\n`); // the list no longer fits the summary
  assert.deepEqual(await checkList(w.dir, w.summary()), { ok: false, code: 'list' });
  unlinkSync(join(w.dir, LIST));
  symlinkSync(join(w.base, 'outside', 'x'), join(w.dir, LIST));
  assert.deepEqual(await checkList(w.dir, w.summary()), { ok: false, code: 'list' });
  for (const k of Object.keys(before)) if (!k.startsWith('Ownbuddy')) assert.deepEqual(tree(w.base)[k], before[k], k);
});

test('files/ that is a link, and a path that leads out, are never opened', async (t) => {
  const w = await made(t);
  renameSync(join(w.dir, 'files'), join(w.base, 'moved'));
  symlinkSync(join(w.base, 'moved'), join(w.dir, 'files'));
  await assert.rejects(openListed(w.dir, 'reminders.md'), { code: 'link' });
  await assert.rejects(openListed(w.dir, '../x'), { code: 'path' });
  assert.deepEqual(await checkList(w.dir, w.summary()), { ok: false, code: 'link' });
});

test('a backup whose summary cannot be read keeps its place by date, from the folder name', async (t) => {
  const w = await made(t);
  const at = async (ms) => (await w.run({ now: () => new Date(NOW.getTime() + ms) })).name;
  const middle = await at(60000);
  const newest = await at(120000);
  writeFileSync(join(w.place, middle, SUMMARY), '{');
  const { rows } = await listBackups(w.place, { copyId: COPY, version: '0.2.0' });
  assert.deepEqual(rows.map((x) => [x.name, x.state]), [[newest, 'ok'], [middle, 'damaged'], [w.name, 'ok']]);
});
