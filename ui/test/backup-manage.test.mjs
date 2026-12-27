// Restore, Delete and Remove on the Backups page: what each confirm page says, what the yes press does, and what the page
// says afterwards. Real backups of made-up data in temp folders; the restart is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeFakeRoot } from './fake-job-search.mjs';
import { startApp, get } from './helpers.mjs';
import { backup, cleanPlace } from '../../scripts/care/backup.mjs';
import { listBackups } from '../../scripts/care/manifest.mjs';
import { removeBackup } from '../../scripts/care/remove.mjs';
import { readCare, writeCare, copyIdOf, recordBackup } from '../../scripts/care/care-state.mjs';
import { onlyComplete } from '../src/care-last.mjs';

const TOKEN = 'b'.repeat(64);
function put(dir, rel, text = 'made up') {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

async function world(t, { relaunch = async () => {} } = {}) {
  const f = makeFakeRoot();
  const data = f.dataDir;
  put(data, 'notes/MARKER-note.md', 'then');
  const beside = mkdtempSync(join(tmpdir(), 'ob-manage-'));
  const place = join(beside, 'place');
  const before = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = place;
  const app = await startApp({ dataDir: data, rootDir: f.root, csrfToken: TOKEN, relaunch });
  t.after(async () => {
    await app.close();
    if (before === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before;
    for (const dir of [f.root, beside]) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });
  let minute = 0;
  // A backup of the data as it is, noted as the app would.
  const make = async (kind = 'hand') => {
    const now = () => new Date(2026, 11, 20, 9, minute);
    minute += 1;
    const r = await backup({ dataDir: data, place, copyId: copyIdOf(data), kind, rootDir: f.root, now });
    assert.equal(r.ok, true, r.code);
    if (kind !== 'safety') recordBackup(data, { by: kind, result: r, now: now() });
    return r.name;
  };
  const page = async (query = '') => (await get(app.port, `/settings/backups${query}`)).body;
  const post = (path, fields = {}) => new Promise((ok, fail) => {
    const body = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, Cookie: `lo_csrf=${TOKEN}`,
      'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body: text }));
    });
    req.on('error', fail);
    req.end(body);
  });
  // Presses the button and reads the confirm page it leads to.
  const ask = async (action, name) => {
    const r = await post(`/career/do/${action}`, { name });
    assert.equal(r.status, 303, r.body);
    if (!r.to.startsWith('/career/confirm/')) return { to: r.to };
    return { to: r.to, html: (await get(app.port, r.to)).body };
  };
  const list = () => (existsSync(place) ? readdirSync(place).sort() : []);
  return { f, data, place, beside, app, make, page, post, ask, list };
}
const words = (html) => html.replace(/<input type="hidden"[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const confirmPart = (html) => html.slice(html.indexOf('<section class="confirm'), html.indexOf('</section>'));

test('a backup whose files were taken away is said to be unusable, on the page and on the card', async (t) => {
  const w = await world(t);
  const name = await w.make();
  assert.match(await w.page(), /backup-restore/);
  for (const change of [() => { rmSync(join(w.place, name, 'files'), { recursive: true }); mkdirSync(join(w.place, name, 'files')); }, () => rmSync(join(w.place, name, 'files'), { recursive: true })]) {
    change();
    const html = await w.page();
    assert.match(words(html), /Your last backup cannot be used\. It was changed or is broken\. Make a new one\./);
    assert.match(html, /tag-danger">Damaged/);
    assert.doesNotMatch(html, /backup-restore|tag-success/);
    const card = (await get(w.app.port, '/settings')).body;
    const part = card.slice(card.indexOf('id="backups"'), card.indexOf('id="backups"') + 2000);
    assert.match(part, /cannot be used[\s\S]*Damaged/);
    assert.doesNotMatch(part.slice(0, part.indexOf('</section>')), />Complete</);
  }
  assert.match((await w.ask('backup-restore', name)).to, /said=r-damaged/);
});

test('delete: asks first, names date and size, and the only complete one gets its own words', async (t) => {
  const w = await world(t);
  const first = await w.make();
  const only = await w.ask('backup-delete', first);
  assert.match(words(only.html), /Delete your only complete backup\?.*After this you have no complete backup\. Make a new one first\./);
  const second = await w.make();
  const one = await w.ask('backup-delete', second);
  const text = words(one.html);
  assert.match(text, /Delete the backup of [^?]*20 December[^?]*\?.*Removed: this copy, \d+ bytes\. Your files in Ownbuddy stay\..*Undo: no\. It cannot be brought back\./);
  assert.doesNotMatch(confirmPart(one.html), /only complete|MARKER/);
  assert.match(one.html, /class="btn btn-danger danger-button">Yes, delete it</);
  assert.deepEqual(w.list(), [first, second], 'nothing is removed by asking');
  assert.equal((await w.post(one.to, { cancel: '1' })).to, '/settings/backups');
  assert.deepEqual(w.list(), [first, second]);

  const yes = await w.ask('backup-delete', second);
  const done = await w.post(yes.to);
  assert.match(done.to, /deleted=/);
  assert.deepEqual(w.list(), [first]);
  assert.match(words(await w.page(done.to.slice(done.to.indexOf('?')).split('#')[0])), /The backup of [^.]*20 December[^.]*was deleted\./);
  assert.equal(readCare(w.data).lastGood.name, first, 'the last backup is the one that is left');
  assert.doesNotMatch(words(await w.page()), /not in the folder|did not/);
  assert.equal((await w.post(yes.to)).status, 404, 'a confirm page works once');
  assert.match((await w.ask('backup-delete', second)).to, /said=d-gone/);
  for (const name of ['..', '../place', `${first}/files`, '/etc', '']) assert.equal((await w.post('/career/do/backup-delete', { name })).status, 400, name);
});

test('delete: the list changed since asking, or a restore holds the data: nothing is removed', async (t) => {
  const w = await world(t);
  const first = await w.make();
  const second = await w.make();
  const a = await w.ask('backup-delete', first);
  rmSync(join(w.place, second), { recursive: true });
  assert.match((await w.post(a.to)).to, /said=d-changed/);
  const b = await w.ask('backup-delete', first);
  put(w.data, '.restore/hold', '');
  assert.equal((await w.post(b.to)).status, 409);
  assert.deepEqual(w.list(), [first]);
});

test('delete never follows a link or a mounted disk, never leaves the place, and a cut delete is finished later', async (t) => {
  const w = await world(t);
  const name = await w.make();
  const copyId = copyIdOf(w.data);
  const outside = join(w.beside, 'outside');
  put(outside, 'mine.md');
  symlinkSync(outside, join(w.place, name, 'files', 'link'));
  symlinkSync(outside, join(w.place, '2026-01-01 00.00.00'));
  put(w.place, '2026-02-02 00.00.00/not-a-backup.md');
  for (const other of ['2026-01-01 00.00.00', '2026-02-02 00.00.00', '2026-03-03 00.00.00', '..', 'outside']) assert.deepEqual(await removeBackup(w.place, other, { copyId }), { ok: false, code: 'gone' }, other);
  const p = nodeFs.promises;
  const mounted = { ...p, lstat: async (path, o) => { const st = await p.lstat(path, o); if (path.endsWith(join(name, 'files'))) st.dev += 1; return st; } };
  assert.deepEqual(await removeBackup(w.place, name, { copyId, fs: mounted }), { ok: false, code: 'mounted' });
  assert.ok(existsSync(join(w.place, name, 'ownbuddy-backup.json')));
  // Cut off after the rename: out of the list at once, finished by the next start's cleaning.
  const cut = { ...p, unlink: async (path) => { if (path.includes('deleting')) throw new Error('cut'); return p.unlink(path); } };
  assert.deepEqual(await removeBackup(w.place, name, { copyId, fs: cut }), { ok: false, code: 'leftover' });
  assert.deepEqual((await listBackups(w.place)).rows, []);
  assert.equal(w.list().filter((n) => n.startsWith('.ownbuddy-deleting-')).length, 1);
  assert.equal(await cleanPlace(w.place, { copyId, isAlive: () => false }), 1);
  assert.equal(w.list().some((n) => n.startsWith('.ownbuddy')), false);
  assert.equal(readFileSync(join(outside, 'mine.md'), 'utf8'), 'made up');
});

test('which one is the only complete backup', () => {
  const rows = [{ name: 'a', state: 'ok', mine: true }, { name: 'b', state: 'partial', mine: true }, { name: 'c', state: 'damaged', mine: true }];
  assert.deepEqual(['a', 'b', 'c'].map((n) => onlyComplete(rows, n)), ['all', '', '']);
  assert.equal(onlyComplete([...rows, { name: 'd', state: 'ok', mine: true }], 'a'), '');
  const other = { name: 'e', state: 'ok', mine: false };
  assert.equal(onlyComplete([...rows, other], 'a'), 'own', 'another copy’s backup is not one of their own');
  assert.equal(onlyComplete([...rows, other], 'e'), '', 'their own stays');
  assert.equal(onlyComplete([other], 'e'), 'all', 'the only one there is, though another copy made it');
  assert.equal(onlyComplete([other, { name: 'f', state: 'ok', mine: false }], 'e'), 'own');
});

test('restore: the page says what comes back and what does not; yes starts it, cancel does not', async (t) => {
  let restarted;
  const asked = new Promise((ok) => { restarted = ok; });
  const w = await world(t, { relaunch: async () => restarted() });
  const name = await w.make();
  put(w.data, 'notes/MARKER-note.md', 'today');
  const q = await w.ask('backup-restore', name);
  const text = words(q.html);
  for (const want of [/Put your files back as they were on [^?]*20 December[^?]*\?/, /Comes back: your files and settings from that day, \d+ files/, /Replaced: all your files/, /Undo: yes/,
    /Your own notes for the AI come back\. Add-ons, scripts, the AI tools’ own instruction files, passwords and keys do not/, /choice of AI and of where backups go stays/, /Saved job searches come back paused\./]) assert.match(text, want);
  assert.match(q.html, /class="btn btn-danger danger-button">Yes, restore</);
  assert.doesNotMatch(q.html, /name="understood"/);
  assert.equal((await w.post(q.to, { cancel: '1' })).to, '/settings/backups');
  assert.equal(existsSync(join(w.data, '.restore')), false);
  const yes = await w.ask('backup-restore', name);
  assert.equal((await w.post(yes.to)).to, '/restore');
  await asked;
  assert.equal(readFileSync(join(w.data, 'notes/MARKER-note.md'), 'utf8'), 'today', 'swapped only after the restart');
});

test('restore of a not complete backup needs the tick, names what is missing, hidden', async (t) => {
  const w = await world(t);
  put(w.data, 'notes/MARKER-missing.md', 'x');
  const p = nodeFs.promises;
  const r = await backup({ dataDir: w.data, place: w.place, copyId: copyIdOf(w.data), rootDir: w.f.root,
    fs: { ...p, open: async (path, ...a) => { if (String(path).endsWith('MARKER-missing.md') && !String(path).startsWith(w.place)) throw Object.assign(new Error('no'), { code: 'EACCES' }); return p.open(path, ...a); } } });
  assert.equal(r.complete, false);
  const q = await w.ask('backup-restore', r.name);
  assert.match(words(q.html), /This backup is not complete\. 1 file or folder is missing from it\. What you have of it today stays as it is\./);
  assert.match(q.html, /<li><span class="sens"><span>notes\/MARKER-missing\.md<\/span><\/span><\/li>/);
  assert.match(q.html, /<input type="checkbox" name="understood" value="1" required> I understand that 1 file or folder will not come back from this backup<\/label>/);
  assert.match((await w.post(q.to)).to, /said=r-incomplete/);
  assert.equal(existsSync(join(w.data, '.restore')), false);
  assert.match(words(await w.page('?said=r-incomplete')), /Nothing was changed\. Press Restore again and tick the box\./);
});

test('restore on a computer with no files yet: nothing is replaced, and yes is the main button', async (t) => {
  const w = await world(t);
  const name = await w.make();
  for (const entry of readdirSync(w.data)) if (entry !== 'ui-state') rmSync(join(w.data, entry), { recursive: true });
  const q = await w.ask('backup-restore', name);
  assert.match(words(q.html), /Put your files from [^?]*on this computer\? .*You have no files here yet, so nothing is replaced and no safety copy is needed\./);
  assert.doesNotMatch(confirmPart(q.html), /safety copy of today|Undo:/);
  assert.match(q.html, /class="btn btn-primary">Yes, restore</);
});

test('after a restore the page says how it ended, each way in its own words', async (t) => {
  const w = await world(t);
  const name = await w.make();
  const safety = await w.make('safety');
  const at = new Date().toISOString();
  const said = async (last) => { writeCare(w.data, { lastRestore: { at, run: 'r', ...last } }); return w.page(); };
  const good = await said({ ok: true, name, safetyName: safety, addons: 0, paused: true });
  assert.match(words(good), /Your files are back as they were on 20 December 2026[^.]*\. Changed your mind\? Press Undo restore\. Your saved job searches are paused\..*Undo restore/);
  assert.match(good, new RegExp(`action="/career/do/backup-restore"[^\\n]*value="${safety}"[^\\n]*Undo restore`));
  const undone = words(await said({ ok: true, name: safety, undo: true }));
  assert.match(undone, /Undone\. Your files are as they were just before you restored\./);
  assert.doesNotMatch(undone, /Undo restore/);
  assert.match(words(await said({ ok: true, name, late: true })), /stopped half way\. Ownbuddy has now finished it\. Your files are back as they were on 20 December/);
  for (const [last, want] of [
    [{ code: 'unfinished' }, /stopped half way, so Ownbuddy went back\. Your files are as they were before you pressed Restore\./],
    [{ code: 'safety', need: 170e6, free: 95e6 }, /Nothing was changed\. The safety copy could not be made: it needs 170 MB and 95 MB is free\./],
    [{ code: 'damaged' }, /This backup cannot be restored\. Nothing was changed\./],
    [{ code: 'stopped' }, /Nothing was changed\. It was stopped\./],
  ]) assert.match(words(await said({ ok: false, ...last })), want, last.code);
  writeCare(w.data, { lastRestore: { at: '2026-01-01T00:00:00.000Z', ok: true, name, told: true } });
  assert.doesNotMatch(words(await w.page()), /Your files are back/, 'old news is left to the Restore page');
});

test('the files from before a restore: a row with date and size, and Remove asks first', async (t) => {
  const w = await world(t);
  const kept = '2026-12-05 08.00.00 abc123';
  put(w.data, `.restore-kept/${kept}/notes/MARKER.md`, '12345');
  const page = await w.page();
  assert.match(words(page), /Your files from before the restore .*5 December[^.]*1 file, 5 bytes\..*Remove/);
  const q = await w.ask('kept-remove', kept);
  assert.match(words(q.html), /Remove your files from before the restore of .*5 December.*Removed: 1 file, 5 bytes\..*It cannot be brought back\./);
  assert.ok(existsSync(join(w.data, '.restore-kept', kept)));
  assert.match((await w.post(q.to)).to, /said=k-removed/);
  assert.equal(existsSync(join(w.data, '.restore-kept', kept)), false);
  assert.match((await w.ask('kept-remove', kept)).to, /said=k-gone/);
  assert.equal((await w.post('/career/do/kept-remove', { name: '../notes' })).status, 400);
});

test('a damaged mark has a way back: Check again reads the whole backup, without the page waiting for it', async (t) => {
  const w = await world(t);
  const name = await w.make();
  // The answer comes at once; the page is asked until the reading is over.
  const checkAgain = async () => {
    const r = await w.post('/career/do/backup-recheck', { name });
    assert.equal(r.to, `/settings/backups?checked=${encodeURIComponent(name)}#now`);
    for (let i = 0; i < 10000; i++) {
      const page = await w.page(`?checked=${encodeURIComponent(name)}`);
      if (!/Checking the backup of/.test(page)) return page;
      assert.match(page, /You can keep using Ownbuddy/);
    }
    assert.fail('the check never ended');
  };
  writeCare(w.data, { damaged: [name] });
  assert.match(await w.page(), /action="\/career\/do\/backup-recheck"[\s\S]*Check again[\s\S]*/);
  assert.match(await w.page(), /Checking it again can take a while\./);
  assert.match(await checkAgain(), /Checked again: that backup is fine/);
  assert.deepEqual(readCare(w.data).damaged, []);
  assert.doesNotMatch(await w.page(), /backup-recheck/);
  writeFileSync(join(w.place, name, 'files', 'notes/MARKER-note.md'), 'altered');
  writeCare(w.data, { damaged: [name] });
  assert.match(await checkAgain(), /Checked again: that backup is still damaged/);
  assert.deepEqual(readCare(w.data).damaged, [name]);
});

test('a backup made by another copy is said so before it is restored', async (t) => {
  const w = await world(t);
  const own = await w.make();
  const other = await backup({ dataDir: w.data, place: w.place, copyId: 'ffffffffffffffff', kind: 'hand', rootDir: w.f.root, now: () => new Date(2026, 11, 19, 8, 0) });
  assert.equal(other.ok, true, other.code);
  const warned = /made by another copy of Ownbuddy/;
  assert.doesNotMatch((await w.ask('backup-restore', own)).html, warned);
  assert.match((await w.ask('backup-restore', other.name)).html, warned);
});

test('the question before Remove counts the files again, and a broken saved size is not shown', async (t) => {
  const w = await world(t);
  const kept = '2026-12-05 08.00.00 abc123';
  put(w.data, `.restore-kept/${kept}/deep/a.md`, '12345');
  assert.match(words(await w.page()), /1 file, 5 bytes\..*Remove/);
  put(w.data, `.restore-kept/${kept}/deep/b.md`, '123');
  assert.match(words((await w.ask('kept-remove', kept)).html), /Removed: 2 files, 8 bytes/);
  const sizes = join(w.data, '.restore-kept', '.sizes.json');
  const saved = JSON.parse(readFileSync(sizes, 'utf8'));
  saved[kept].bytes = -5;
  writeFileSync(sizes, JSON.stringify(saved));
  assert.match(words(await w.page()), /2 files, 8 bytes\..*Remove/);
});

test('Delete and Remove act on what was asked about, not on what has since taken its name', async (t) => {
  const w = await world(t);
  await w.make();
  const name = await w.make();
  const q = await w.ask('backup-delete', name);
  const dir = join(w.place, name);
  nodeFs.renameSync(dir, `${dir}-aside`);
  nodeFs.cpSync(`${dir}-aside`, dir, { recursive: true });
  assert.match((await w.post(q.to)).to, /said=d-moved/);
  assert.ok(existsSync(dir));
  const kept = '2026-12-05 08.00.00 abc123';
  put(w.data, `.restore-kept/${kept}/a.md`);
  const k = await w.ask('kept-remove', kept);
  nodeFs.utimesSync(join(w.data, '.restore-kept', kept), new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.match((await w.post(k.to)).to, /said=k-moved/);
  assert.ok(existsSync(join(w.data, '.restore-kept', kept)));
});

test('the warnings on the question before Delete: the only complete one there is, and the only one of your own', async (t) => {
  const w = await world(t);
  const other = async (day) => (await backup({ dataDir: w.data, place: w.place, copyId: 'ffffffffffffffff', kind: 'hand', rootDir: w.f.root, now: () => new Date(2026, 11, day, 8, 0) })).name;
  copyIdOf(w.data);
  const theirs = await other(18);
  const only = words((await w.ask('backup-delete', theirs)).html);
  assert.match(only, /Delete your only complete backup\?/);
  assert.match(only, /After this you have no complete backup\. Make a new one first\./);
  const mine = await w.make();
  await other(19);
  const q = await w.ask('backup-delete', mine);
  assert.match(words(q.html), /After this you have no complete backup of your own\. The other complete ones were made by another copy of Ownbuddy\./);
  assert.match((await w.post(q.to)).to, /deleted=/);
});

test('the confirm page of a restore says to close Claude, and Undo is noted only for the last safety copy', async (t) => {
  const w = await world(t);
  const name = await w.make();
  const older = await w.make('safety');
  const latest = await w.make('safety');
  put(w.data, 'notes/MARKER-note.md', 'today');
  for (const [pick, undo] of [[older, undefined], [latest, true]]) {
    writeCare(w.data, { restoring: null, lastRestore: { at: new Date().toISOString(), ok: true, run: 'r', name, safetyName: latest } });
    const q = await w.ask('backup-restore', pick);
    assert.match(words(q.html), /If Claude is open in another window, close it first\./);
    assert.equal((await w.post(q.to)).to, '/restore');
    assert.equal(readCare(w.data).restoring.undo, undo, pick === latest ? 'the last safety copy' : 'an older one');
    await w.post('/career/do/restore-stop');
    for (let i = 0; i < 100000 && existsSync(join(w.data, '.restore')); i++) await new Promise((ok) => setImmediate(ok));
  }
});
