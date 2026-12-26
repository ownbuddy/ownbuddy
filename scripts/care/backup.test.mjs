import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import { hostname } from 'node:os';
import { createHash } from 'node:crypto';
import { cleanPlace } from './backup.mjs';
import { readSummary, checkList } from './manifest.mjs';
import { world, put, tree, listOf, fakeFs, fault, COPY, NOW } from './helpers.mjs';

const summaryOf = async (w, r) => (await readSummary(join(w.place, r.name))).summary;
const unfinished = (place) => (existsSync(place) ? readdirSync(place).filter((n) => n.startsWith('.')) : []);
const isCopy = (p) => p.includes('.ownbuddy-unfinished-') && p.includes('/files/');

test('a full backup: every file as it was, private rights, the source untouched', async (t) => {
  const w = world(t, { 'notes/a.md': 'alpha', 'reminders.md': 'gamma', 'empty.md': '', '.env': 'X=placeholder', 'ui-state/care.json': '{}' });
  mkdirSync(join(w.data, 'folder'));
  utimesSync(join(w.data, 'notes/a.md'), new Date('2020-01-02T03:04:05Z'), new Date('2020-01-02T03:04:05Z'));
  const before = tree(w.data);
  const seen = [];
  const r = await w.run({ progress: (p) => seen.push(p) });
  assert.deepEqual({ ...r, id: '' }, { ok: true, name: '2026-12-26 14.05.09', id: '', complete: true, files: 3, bytes: 10, missingCount: 0, links: 0, git: 0 });
  assert.deepEqual(tree(w.data), before);
  const dir = join(w.place, r.name);
  assert.deepEqual(readdirSync(dir).sort(), ['files', 'files.jsonl', 'ownbuddy-backup.json']);
  assert.equal(readFileSync(join(dir, 'files/notes/a.md'), 'utf8'), 'alpha');
  assert.equal(lstatSync(join(dir, 'files/notes/a.md')).mtimeMs, Date.parse('2020-01-02T03:04:05Z'));
  for (const p of ['', 'files', 'files/notes', 'files/folder']) assert.equal(lstatSync(join(dir, p)).mode & 0o777, 0o700, p);
  for (const p of ['files/notes/a.md', 'files.jsonl', 'ownbuddy-backup.json']) assert.equal(lstatSync(join(dir, p)).mode & 0o777, 0o600, p);
  assert.equal(lstatSync(w.place).mode & 0o777, 0o700);
  assert.equal(existsSync(join(dir, 'files/.env')), false);
  const lines = listOf(dir);
  assert.equal(lines.find((l) => l.p === 'notes/a.md').h, createHash('sha256').update('alpha').digest('hex'));
  assert.equal((await checkList(dir, await summaryOf(w, r))).ok, true);
  assert.deepEqual(seen.at(-1), { files: 3, totalFiles: 3, bytes: 10, totalBytes: 10 });
});

test('the same second again gets " 2", and nothing that exists is replaced', async (t) => {
  const w = world(t);
  mkdirSync(join(w.place, '2026-12-26 14.05.09'), { recursive: true }); // empty, not ours
  const a = await w.run();
  const first = tree(join(w.place, a.name));
  const b = await w.run();
  assert.deepEqual([a.name, b.name], ['2026-12-26 14.05.09 2', '2026-12-26 14.05.09 3']);
  assert.deepEqual(tree(join(w.place, a.name)), first);
  assert.deepEqual(readdirSync(join(w.place, '2026-12-26 14.05.09')), []);
});

test('odd names are copied and listed', async (t) => {
  const names = ['a b.md', 'line\nbreak.md', 'tab\tand "quote".md', 'ünï.md', 'e\u0301.md', '日本語/الف.md', 'x\u2028y.md', `${'n'.repeat(250)}.md`, '-rf', '...'];
  const w = world(t, Object.fromEntries(names.map((n) => [n, n])));
  put(w.data, 'Case.md', 'upper');
  const folders = ['Ünï dir/e\u0301 dir/x.md', 'ü/é/y.md', 'Big Folder/z.md'];
  for (const n of folders) put(w.data, n, n);
  const both = !existsSync(join(w.data, 'case.md'));
  if (both) put(w.data, 'case.md', 'lower');
  const r = await w.run();
  assert.equal(r.complete, true);
  assert.equal(r.files, names.length + folders.length + (both ? 2 : 1));
  const dir = join(w.place, r.name);
  for (const n of [...names, ...folders]) assert.equal(readFileSync(join(dir, 'files', n), 'utf8'), n);
  assert.equal((await checkList(dir, await summaryOf(w, r))).ok, true);
});

test('two names the backup disk sees as one: not complete, the first copy stays', async (t) => {
  const w = world(t, { 'a.md': 'a', 'b.md': 'b' });
  const fs = fakeFs({ open: (real, p, flags, ...rest) => { if (flags === 'wx' && isCopy(p) && p.endsWith('b.md')) throw fault('EEXIST'); return real(p, flags, ...rest); } });
  const r = await w.run({ fs });
  assert.deepEqual([r.ok, r.complete, r.files], [true, false, 1]);
  assert.deepEqual((await summaryOf(w, r)).missing, [{ p: 'b.md', why: 'clash' }]);
});

// Changes the source after each copy of it, `times` times.
const changing = (file, times, change) => {
  let left = times;
  return fakeFs({ open: async (real, p, ...rest) => {
    const h = await real(p, ...rest);
    if (p !== file) return h;
    return Object.assign(Object.create(null), {
      stat: (o) => h.stat(o), close: () => h.close(),
      read: async (...a) => { const r = await h.read(...a); if (!r.bytesRead && left-- > 0) change(); return r; }, // all read, not yet checked
    });
  } });
};

test('a file that changes once is copied whole; one that keeps changing makes it not complete', async (t) => {
  for (const [times, complete] of [[1, true], [2, true], [3, false]]) {
    const w = world(t, { 'log.txt': 'one', 'b.md': 'b' });
    const file = join(w.data, 'log.txt');
    const r = await w.run({ fs: changing(file, times, () => appendFileSync(file, '+')) });
    assert.equal(r.complete, complete, `changed ${times} times`);
    const copy = join(w.place, r.name, 'files/log.txt');
    if (complete) assert.equal(readFileSync(copy, 'utf8'), `one${'+'.repeat(times)}`);
    else {
      assert.equal(existsSync(copy), false);
      assert.deepEqual((await summaryOf(w, r)).missing, [{ p: 'log.txt', why: 'changed' }]);
    }
  }
});

test('a file swapped by rename is noticed', async (t) => {
  const w = world(t, { 'a.md': 'old' });
  const file = join(w.data, 'a.md');
  const r = await w.run({ fs: changing(file, 1, () => { writeFileSync(`${file}.new`, 'new'); renameSync(`${file}.new`, file); }) });
  assert.equal(readFileSync(join(w.place, r.name, 'files/a.md'), 'utf8'), 'new');
});

test('a file or folder that turns into a link is never followed', async (t) => {
  for (const what of ['file', 'folder']) {
    const w = world(t, { 'sub/a.md': 'mine', 'b.md': 'b' });
    put(w.base, 'outside/a.md', 'NOT YOURS');
    let done = false;
    const fs = fakeFs({ mkdir: async (real, p, ...rest) => {
      if (!done && isCopy(p)) { // after the walk saw it, before the copy
        done = true;
        const at = join(w.data, what === 'file' ? 'sub/a.md' : 'sub');
        rmSync(at, { recursive: true });
        symlinkSync(join(w.base, what === 'file' ? 'outside/a.md' : 'outside'), at);
      }
      return real(p, ...rest);
    } });
    const r = await w.run({ fs });
    assert.equal(r.complete, false, what);
    assert.equal(existsSync(join(w.place, r.name, 'files/sub/a.md')), false, what);
    assert.equal(readFileSync(join(w.base, 'outside/a.md'), 'utf8'), 'NOT YOURS');
  }
});

test('unreadable and vanished files: kept, not complete, named only in the summary', async (t) => {
  const w = world(t, { 'MARKER-a.md': 'a', 'MARKER-b.md': 'b', 'c.md': 'c' });
  const fs = fakeFs({ open: (real, p, ...rest) => {
    if (p === join(w.data, 'MARKER-a.md')) throw fault('EACCES');
    if (p === join(w.data, 'MARKER-b.md')) throw fault('ENOENT');
    return real(p, ...rest);
  } });
  const r = await w.run({ fs });
  assert.deepEqual([r.ok, r.complete, r.files, r.missingCount], [true, false, 1, 2]);
  assert.doesNotMatch(JSON.stringify(r), /MARKER/);
  assert.deepEqual((await summaryOf(w, r)).missing.sort((a, b) => a.p.localeCompare(b.p)), [{ p: 'MARKER-a.md', why: 'unreadable' }, { p: 'MARKER-b.md', why: 'gone' }]);
});

test('at most 200 names are kept, the count is exact', async (t) => {
  const w = world(t, Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`f${i}.md`, 'x'])));
  const fs = fakeFs({ open: (real, p, ...rest) => { if (p.startsWith(`${w.data}/`)) throw fault('EPERM'); return real(p, ...rest); } });
  const r = await w.run({ fs });
  const s = await summaryOf(w, r);
  assert.deepEqual([r.complete, r.missingCount, s.missing.length], [false, 205, 200]);
});

test('disk full at file k: nothing of this run stays, earlier backups are the same', async (t) => {
  const w = world(t, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`d${i % 3}/f${i}.md`, `file ${i}`])));
  await w.run();
  const before = tree(w.place);
  for (const k of [1, 6, 12]) {
    for (const where of ['open', 'write']) {
      let n = 0;
      const fs = fakeFs({ open: async (real, p, flags, ...rest) => {
        const fail = flags === 'wx' && isCopy(p) && ++n === k;
        if (fail && where === 'open') throw fault('ENOSPC');
        const h = await real(p, flags, ...rest);
        if (!fail) return h;
        return { write: async () => { throw fault('ENOSPC'); }, chmod: async () => {}, close: () => h.close() };
      } });
      assert.deepEqual(await w.run({ fs }), { ok: false, code: 'full' }, `${where} ${k}`);
      assert.deepEqual(tree(w.place), before, `${where} ${k}`);
    }
  }
});

test('a failure at any step of the finish leaves no backup and no half copy', async (t) => {
  const w = world(t);
  const cases = {
    list: fakeFs({ open: (real, p, f, ...rest) => { if (p.endsWith('files.jsonl') && f === 'wx') throw fault('EIO'); return real(p, f, ...rest); } }),
    summary: fakeFs({ open: (real, p, f, ...rest) => { if (p.endsWith('ownbuddy-backup.json')) throw fault('ENOSPC'); return real(p, f, ...rest); } }),
    rename: fakeFs({ rename: () => { throw fault('EIO'); } }),
    unknown: fakeFs({ realpath: () => { throw new TypeError(`boom ${w.data}`); } }),
  };
  const codes = { list: 'write', summary: 'full', rename: 'write', unknown: 'data' };
  for (const [name, fs] of Object.entries(cases)) {
    assert.deepEqual(await w.run({ fs }), { ok: false, code: codes[name] }, name);
    assert.deepEqual(existsSync(w.place) ? readdirSync(w.place) : [], [], name);
  }
});

test('not enough space, nothing to back up, no data folder', async (t) => {
  const w = world(t);
  const r = await w.run({ free: () => 1000 });
  assert.deepEqual(r, { ok: false, code: 'space', need: Math.ceil(14 * 1.05) + 50 * 1024 * 1024, free: 1000 });
  assert.deepEqual(readdirSync(w.place), []);
  const empty = world(t, { 'ui-state/settings.json': '{}', '.env': 'X=placeholder' });
  mkdirSync(join(empty.data, 'notes'));
  assert.deepEqual(await empty.run(), { ok: false, code: 'empty' });
  assert.equal(existsSync(empty.place), false);
  assert.deepEqual(await w.run({ dataDir: join(w.base, 'none') }), { ok: false, code: 'data' });
});

test('a refused place gets nothing written', async (t) => {
  const w = world(t);
  put(w.base, 'a-file');
  mkdirSync(join(w.base, 'real'));
  symlinkSync(join(w.base, 'real'), join(w.base, 'a-link'));
  const before = tree(w.base);
  for (const [place, code] of [['a-link', 'link'], ['a-link/', 'link'], ['a-file', 'file'], ['data/backups', 'inside-data'], ['.', 'data-inside']]) {
    assert.deepEqual(await w.run({ place: `${w.base}/${place}` }), { ok: false, code }, place);
  }
  assert.deepEqual(await w.run({ rootDir: w.base }), { ok: false, code: 'inside-app' });
  assert.deepEqual(await w.run({ mustExist: true }), { ok: false, code: 'no-place' });
  assert.deepEqual(tree(w.base), before);
  assert.deepEqual(await w.run({ place: join(w.base, 'no', 'parent') }), { ok: false, code: 'write' });
});

test('while tests run nothing outside the temp folder is read or written', async (t) => {
  const w = world(t);
  const outside = join(parse(w.base).root, 'ownbuddy-made-up');
  assert.deepEqual(await w.run({ place: outside }), { ok: false, code: 'failed' });
  assert.deepEqual(await w.run({ dataDir: outside }), { ok: false, code: 'failed' });
  assert.equal(existsSync(outside), false);
});

test('parent gone: it stops between files and removes its own folder', async (t) => {
  const w = world(t, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}.md`, 'x'])));
  let copies = 0;
  const fs = fakeFs({ open: (real, p, f, ...rest) => { if (f === 'wx' && isCopy(p)) copies++; return real(p, f, ...rest); } });
  assert.deepEqual(await w.run({ fs, stopped: () => copies >= 5 }), { ok: false, code: 'stopped' });
  assert.ok(copies < 20);
  assert.deepEqual(readdirSync(w.place), []);
});

test('cleaning removes only our own dead unfinished and deleting folders, never through a link', async (t) => {
  const w = world(t);
  const good = await w.run();
  const kept = tree(join(w.place, good.name));
  const left = (name, owner) => { mkdirSync(join(w.place, name)); if (owner) put(w.place, `${name}/owner.json`, JSON.stringify(owner)); put(w.place, `${name}/files/x`); };
  const dead = { pid: 111, copyId: COPY, host: hostname() };
  left('.ownbuddy-unfinished-7777777777777777', { ...dead, host: 'made-up-other-computer' }); // the same copy id on another computer
  left('.ownbuddy-unfinished-8888888888888888', { pid: 111, copyId: COPY });
  left('.ownbuddy-unfinished-1111111111111111', dead);
  left('.ownbuddy-deleting-2222222222222222', dead);
  symlinkSync(join(w.data), join(w.place, '.ownbuddy-unfinished-1111111111111111/files/link'));
  left('.ownbuddy-unfinished-3333333333333333', { pid: 222, copyId: COPY }); // alive
  left('.ownbuddy-unfinished-4444444444444444', { pid: 111, copyId: 'b'.repeat(16) });
  left('.ownbuddy-unfinished-5555555555555555');
  left('.ownbuddy-unfinished-short', dead);
  left('my folder', dead);
  put(w.base, 'other/owner.json', JSON.stringify(dead));
  symlinkSync(join(w.base, 'other'), join(w.place, '.ownbuddy-unfinished-6666666666666666'));
  const data = tree(w.data);
  assert.equal(await cleanPlace(w.place, { copyId: COPY, isAlive: (pid) => pid === 222 }), 2);
  assert.deepEqual(readdirSync(w.place).sort(), ['.ownbuddy-unfinished-3333333333333333', '.ownbuddy-unfinished-4444444444444444', '.ownbuddy-unfinished-5555555555555555',
    '.ownbuddy-unfinished-6666666666666666', '.ownbuddy-unfinished-7777777777777777', '.ownbuddy-unfinished-8888888888888888', '.ownbuddy-unfinished-short', good.name, 'my folder'].sort());
  assert.deepEqual(tree(w.data), data);
  assert.deepEqual(tree(join(w.place, good.name)), kept);
  assert.equal(existsSync(join(w.base, 'other/owner.json')), true);
  symlinkSync(w.place, join(w.base, 'place-link'));
  assert.equal(await cleanPlace(join(w.base, 'place-link'), { copyId: COPY, isAlive: () => false }), 0);
  assert.equal(await cleanPlace(w.place, { isAlive: () => false }), 0);
});

test('a backup cleans up first, and an unfinished one of a living process stays', async (t) => {
  const w = world(t);
  let during;
  const fs = fakeFs({ rename: async (real, a, b) => { during = JSON.parse(readFileSync(join(a, 'owner.json'), 'utf8')); return real(a, b); } });
  await w.run({ fs, pid: 4242 });
  assert.deepEqual(during, { pid: 4242, copyId: COPY, host: hostname() });
  put(w.place, '.ownbuddy-unfinished-1111111111111111/owner.json', JSON.stringify({ pid: 111, copyId: COPY, host: hostname() }));
  await w.run({ isAlive: () => false });
  assert.deepEqual(unfinished(w.place), []);
});

test('the safety copy asks the disk to keep each file; a normal one does not', async (t) => {
  const w = world(t);
  for (const durable of [false, true]) {
    let synced = 0;
    const fs = fakeFs({ open: async (real, p, f, ...rest) => {
      const h = await real(p, f, ...rest);
      if (f === 'r+') { const sync = h.sync.bind(h); h.sync = () => { synced++; return sync(); }; }
      return h;
    } });
    assert.equal((await w.run({ fs, durable, kind: durable ? 'safety' : 'hand' })).ok, true);
    assert.equal(synced, durable ? 3 : 0);
  }
});

test('source files are only ever opened to read', async (t) => {
  const w = world(t);
  const inData = (p) => p === w.data || p.startsWith(`${w.data}/`);
  const bad = [];
  const writes = ['mkdir', 'rm', 'rmdir', 'unlink', 'rename', 'utimes'];
  const fs = fakeFs({
    ...Object.fromEntries(writes.map((k) => [k, (real, p, ...rest) => { if (inData(p)) bad.push([k, p]); return real(p, ...rest); }])),
    open: (real, p, f, ...rest) => { if (inData(p) && typeof f !== 'number') bad.push(['open', p, f]); return real(p, f, ...rest); },
  });
  assert.equal((await w.run({ fs })).ok, true);
  assert.deepEqual(bad, []);
});

test('nothing is printed and no error text comes out', async (t) => {
  const w = world(t, { 'MARKER.md': 'x' });
  const script = `import { backup } from ${JSON.stringify(new URL('./backup.mjs', import.meta.url).href)};
    console.log(JSON.stringify(await backup({ dataDir: ${JSON.stringify(w.data)}, place: ${JSON.stringify(w.place)}, copyId: '${COPY}', progress: (p) => console.log(JSON.stringify(p)) })));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /"ok":true/);
  assert.doesNotMatch(out, /MARKER|ob-care-/);
});

test('no copy lands in the Ownbuddy folder, not even in a data folder beside it', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.run({ rootDir: w.base }), { ok: false, code: 'inside-app' });
  assert.equal(existsSync(w.place), false);
});

test('shortcuts are not followed, and are named in the summary; the backup still counts as complete', async (t) => {
  const w = world(t);
  put(w.base, 'outside/made-up.md', 'x');
  symlinkSync(join(w.base, 'outside'), join(w.data, 'linked-folder'));
  const r = await w.run();
  assert.deepEqual([r.ok, r.complete, r.links], [true, true, 1]);
  const summary = JSON.parse(readFileSync(join(w.place, r.name, 'ownbuddy-backup.json'), 'utf8'));
  assert.deepEqual(summary.linked, ['linked-folder']);
  assert.equal(existsSync(join(w.place, r.name, 'files', 'linked-folder')), false);
});
