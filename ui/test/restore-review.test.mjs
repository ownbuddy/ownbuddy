// What the reviews of putting a backup back found. Made-up data in temp folders only; disk faults are injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { backup } from '../../scripts/care/backup.mjs';
import { prepareRestore, readyRestore } from '../../scripts/care/restore.mjs';
import { finishRestore } from '../../scripts/care/finish.mjs';
import { LIST, SUMMARY, sealSummary, checkList, listBackups, readSummary, verifyBackup } from '../../scripts/care/manifest.mjs';
import { identityOf, removeBackup } from '../../scripts/care/remove.mjs';
import { keptIdentity, listKept, removeKept } from '../../scripts/care/kept.mjs';
import { writeCare, readCare } from '../../scripts/care/care-state.mjs';
import { lockFinish, ownedElsewhere } from '../../scripts/care/owner.mjs';
import { markAlive, markText, startOf } from '../../scripts/care/mark.mjs';
import { kindOf } from '../../scripts/care/kinds.mjs';
import { restorePage, restoreWords } from '../src/pages/restore.mjs';
import { blockedPage } from '../src/restore-start.mjs';
import { createHold } from '../src/run/hold.mjs';
import { taskCard } from '../src/pages/task-card.mjs';

const COPY = 'a1b2c3d4e5f6a7b8';
const RUN = '2026-12-26T14-05-09-abcd';
const NOW = new Date(2026, 11, 26, 14, 5, 9);
const fault = (code) => Object.assign(new Error(code), { code });

function put(dir, rel, text = 'made up') {
  nodeFs.mkdirSync(dirname(join(dir, rel)), { recursive: true });
  nodeFs.writeFileSync(join(dir, rel), text);
}
const has = (dir, rel) => nodeFs.existsSync(join(dir, rel));

// Data as it was, one backup of it, then the data emptied of those files so that a restore must bring them.
async function scene(t, files, { after, mode = {} } = {}) {
  const base = nodeFs.mkdtempSync(join(tmpdir(), 'ob-review-'));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true, maxRetries: 10 }));
  const data = join(base, 'data');
  const place = join(base, 'Ownbuddy Backups');
  for (const [rel, text] of Object.entries(files)) put(data, rel, text);
  for (const [rel, bits] of Object.entries(mode)) nodeFs.chmodSync(join(data, rel), bits);
  const made = await backup({ dataDir: data, place, copyId: COPY, kind: 'hand', rootDir: join(base, 'code'), now: () => NOW });
  assert.equal(made.ok, true, made.code);
  for (const rel of Object.keys(files)) nodeFs.rmSync(join(data, rel));
  put(data, 'reminders-today.md', 'today');
  after?.(data);
  const restore = async (more = {}) => {
    put(data, '.restore/hold', 'held');
    const r = await prepareRestore({ dataDir: data, place, name: made.name, copyId: COPY, version: '0.2.0', runId: RUN, now: () => NOW, free: () => 1e12, stopped: () => false, ...more });
    if (!r.ok) nodeFs.rmSync(join(data, '.restore'), { recursive: true, force: true });
    return r;
  };
  const whole = async () => {
    const r = await restore();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(readyRestore(data).ok, true);
    return finishRestore(data);
  };
  return { base, data, place, name: made.name, dir: join(place, made.name), restore, whole };
}

const allWords = (last) => { const w = restoreWords(last); return [w.text, ...w.list.map((l) => l.text)].join(' '); };
const NAMED = 'tracked_companies:\n  - name: Made Up\n    parser:\n      command: sh\n';

test('a company list is read as the job scan reads it, and held back only when it names a program or cannot be read', async (t) => {
  for (const [what, rel, text, held] of [
    ['a # line inside a quoted value is not a comment', 'career/portals.yml', 'tracked_companies: [{name: "one\n  # two", "p\\x61rser": {command: sh}}]\n', 'program'],
    ['deep down', 'career/employers.yml', 'a:\n  b:\n    - c:\n        parser: {command: sh}\n', 'program'],
    ['a long s in the file name', 'career/portalſ.yml', NAMED, 'program'],
    ['it does not parse', 'career/portals.yml', 'a: [\n', 'unread'],
    ['it is too large', 'career/portals.yml', `a: 1\n#${'x'.repeat(5 * 1024 * 1024)}\n`, 'unread'],
    ['the word in a title filter', 'career/portals.yml', 'title_filter:\n  negative: ["Parser Engineer"]\n# parser: a comment\ntracked_companies: []\n', ''],
  ]) {
    const w = await scene(t, { 'notes/a.md': 'alpha', [rel]: text });
    const r = await w.whole();
    assert.equal(r.state, 'restored', what);
    const { lastRestore } = readCare(w.data);
    assert.equal(lastRestore.lists, held, what);
    assert.equal(lastRestore.addons, 0, what);
    assert.equal(has(w.data, rel), held === '', what);
  }
  const said = (lists) => allWords({ ok: true, lists });
  assert.match(said('program'), /Your list of job sites was not put back, because it starts a program\./);
  assert.doesNotMatch(said('program'), /add-ons/);
  assert.match(said('unread'), /Your list of job sites was not put back, because it could not be checked\./);
});

test('a disk that fails once is not a damaged backup', async (t) => {
  const w = await scene(t, { 'notes/a.md': 'alpha' });
  const broken = (call, hit) => ({ ...nodeFs.promises, [call]: async (path, ...rest) => { if (hit(String(path))) throw fault('EIO'); return nodeFs.promises[call](path, ...rest); } });
  const { summary } = await readSummary(w.dir);
  assert.equal((await readSummary(w.dir, { fs: broken('open', () => true) })).state, 'unread');
  assert.equal((await checkList(w.dir, summary, { fs: broken('lstat', (p) => p.endsWith('a.md')) })).code, 'unread');
  for (const fs of [broken('lstat', (p) => p.endsWith(LIST)), broken('readdir', (p) => p.endsWith('files'))]) {
    assert.equal((await listBackups(w.place, { fs })).rows[0].state, 'unread');
  }
  for (const code of ['EIO', 'EACCES', 'EMFILE']) {
    const fs = { ...nodeFs, promises: { ...nodeFs.promises, open: async (path, ...rest) => { if (String(path).endsWith(LIST)) throw fault(code); return nodeFs.promises.open(path, ...rest); } } };
    assert.equal((await w.restore({ fs })).code, 'unread', code);
  }
  assert.equal(await verifyBackup(w.dir), 'ok');
  put(w.dir, 'files/notes/a.md', 'altered');
  assert.equal(await verifyBackup(w.dir), 'damaged');
});

test('a plain document with the program bit comes back; success is never said when nothing came back', async (t) => {
  const files = { 'notes/a.md': 'alpha', 'career/cv.pdf': 'pdf', 'notes/b.csv': 'b' };
  const w = await scene(t, files, { mode: { 'notes/a.md': 0o755, 'career/cv.pdf': 0o755, 'notes/b.csv': 0o755 } });
  assert.equal((await w.whole()).state, 'restored');
  for (const rel of Object.keys(files)) assert.ok(has(w.data, rel), rel);
  const only = await scene(t, { 'data/run.sh': 'x', 'CLAUDE.md': 'x', 'ui-state/settings.json': '{}' });
  assert.equal((await only.restore()).code, 'nothing');
  assert.ok(has(only.data, 'reminders-today.md'));
});

test('more instruction files and programs stay in the backup; your own notes for the AI come back', async (t) => {
  const stay = ['AGENTS.override.md', '.cursorrules', 'notes/.windsurfrules', '.clinerules', '.github/copilot-instructions.md', '.kiro/a.md', '.roo/a.md',
    ...'terminal tool jar pkg dmg app exe msi zsh bash fish desktop lnk url webloc mts cts'.split(' ').map((end) => `notes/made-up.${end}`)];
  const back = ['career/modes/_custom.md', 'career/modes/_profile.md'];
  const w = await scene(t, Object.fromEntries([...stay, ...back].map((rel) => [rel, 'x'])));
  await w.whole();
  for (const rel of stay) assert.equal(has(w.data, rel), false, rel);
  for (const rel of back) assert.ok(has(w.data, rel), rel);
});

test('files left out are told, and saved searches are called paused only when some came back', async (t) => {
  const w = await scene(t, { 'notes/a.md': 'alpha' });
  await w.whole();
  assert.equal(readCare(w.data).lastRestore.paused, false);
  assert.doesNotMatch(allWords(readCare(w.data).lastRestore), /Saved searches/);
  const s = await scene(t, { 'notes/a.md': 'alpha', 'career/data/scheduled-jobs.json': '{"jobs":[]}' });
  await s.whole();
  assert.equal(readCare(s.data).lastRestore.paused, true);
  assert.match(allWords({ ok: true, leftOut: 2 }), /2 files were too large or could not be read, so not put back\./);
});

test('cut after the result was written, the next start keeps the name of the safety copy', async (t) => {
  // As the app has it: the note is there before the files are built, so it goes through the swap.
  const w = await scene(t, { 'notes/a.md': 'alpha' }, { after: (data) => writeCare(data, { restoring: { name: 'x', at: NOW.toISOString() } }) });
  const r = await w.restore();
  readyRestore(w.data);
  writeCare(w.data, { restoring: { name: w.name, at: NOW.toISOString(), safetyName: r.safety } });
  let written = false;
  const dies = { ...nodeFs };
  for (const call of ['renameSync', 'rmSync', 'rmdirSync', 'unlinkSync', 'writeFileSync', 'mkdirSync', 'copyFileSync']) {
    dies[call] = (...args) => {
      if (written) throw fault('EIO');
      const out = nodeFs[call](...args);
      // The cut: the result is written and today's old files are moved away, the journal is still there.
      written = call === 'renameSync' && String(args[1]).includes('.restore-kept') && !!readCare(w.data).lastRestore?.ok;
      return out;
    };
  }
  finishRestore(w.data, { fs: dies });
  assert.equal(written, true, 'the cut was reached');
  const first = readCare(w.data).lastRestore.safetyName;
  assert.ok(first);
  finishRestore(w.data);
  assert.equal(readCare(w.data).lastRestore.safetyName, first);
});

test('Stop is on the running page only while nothing has changed', () => {
  const page = (stoppable) => restorePage({ running: true, stoppable, last: null }, 'made-up-token').body.__html;
  assert.match(page(true), /action="\/career\/do\/restore-stop"[\s\S]*nothing of your files has been changed[\s\S]*>Stop</);
  assert.doesNotMatch(page(false), /restore-stop/);
  assert.doesNotMatch(page(true), /makes a safety copy of today's files, then/);
});

test('an update mark counts only while the program that made it is at it', async (t) => {
  const updateRuns = async (dataDir, alive) => {
    const h = await createHold({ dataDir, getRuns: () => null, alive }).take();
    if (h.ok) h.release();
    return h.why === 'update';
  };
  const base = nodeFs.mkdtempSync(join(tmpdir(), 'ob-mark-'));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true }));
  const file = join(base, 'ui-state', 'update.lock');
  const alive = () => true;
  const fresh = () => nodeFs.utimesSync(file, new Date(Date.now()), new Date(Date.now()));
  put(base, 'ui-state/update.lock', markText());
  fresh();
  assert.equal(await updateRuns(base, alive), true);
  put(base, 'ui-state/update.lock', `${process.pid}\nstart one`);
  assert.equal(markAlive(file, { alive, start: () => 'start one' }), true);
  assert.equal(markAlive(file, { alive, start: () => 'start two' }), false, 'the number was taken by another program');
  // Where the system says when a program started (not inside every sandbox), the hold sees the difference too.
  if (startOf(process.pid)) assert.equal(await updateRuns(base, alive), false);
  put(base, 'ui-state/update.lock', String(process.pid));
  fresh();
  assert.equal(markAlive(file, { alive }), true);
  nodeFs.utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.equal(markAlive(file, { alive }), false, 'an old mark without a start time');
});

test('a time far ahead is not a sign of life', (t) => {
  const base = nodeFs.mkdtempSync(join(tmpdir(), 'ob-ahead-'));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true }));
  const ahead = new Date(Date.now() + 864e5);
  put(base, '.restore/hold', JSON.stringify({ pid: 4242 }));
  put(base, '.restore/finishing', '4242');
  for (const rel of ['.restore/hold', '.restore/finishing']) nodeFs.utimesSync(join(base, rel), ahead, ahead);
  assert.equal(ownedElsewhere(base, { isAlive: () => true }), false);
  assert.equal(typeof lockFinish(base, { isAlive: () => true }), 'function');
});

test('a yes deletes the folder that was asked about, not another one under its name', async (t) => {
  const w = await scene(t, { 'notes/a.md': 'alpha' });
  const asked = await identityOf(w.place, w.name);
  nodeFs.renameSync(w.dir, `${w.dir}-moved`);
  nodeFs.cpSync(`${w.dir}-moved`, w.dir, { recursive: true });
  nodeFs.rmSync(`${w.dir}-moved`, { recursive: true });
  put(w.dir, 'extra.md');
  const gone = await removeBackup(w.place, w.name, { copyId: COPY, version: '0.2.0', expect: asked.replace(/:\d+:/, ':1:') });
  assert.deepEqual(gone, { ok: false, code: 'moved' });
  assert.ok(nodeFs.existsSync(w.dir));
  assert.deepEqual(await removeBackup(w.place, w.name, { copyId: COPY, version: '0.2.0', expect: await identityOf(w.place, w.name) }), { ok: true });

  const kept = '2026-12-05 08.00.00 abc123';
  put(w.data, `.restore-kept/${kept}/a.md`, '12345');
  const stamp = keptIdentity(w.data, kept);
  nodeFs.utimesSync(join(w.data, '.restore-kept', kept), new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.deepEqual(removeKept(w.data, kept, { expect: stamp }), { ok: false, code: 'moved' });
  assert.ok(has(w.data, `.restore-kept/${kept}/a.md`));
});

test('kept files are counted once; a folder that cannot be looked into is not removed', (t) => {
  const base = nodeFs.mkdtempSync(join(tmpdir(), 'ob-kept-'));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true }));
  const kept = '2026-12-05 08.00.00 abc123';
  put(base, `.restore-kept/${kept}/deep/a.md`, '12345');
  let looked = 0;
  const counting = { ...nodeFs, readdirSync: (at, ...rest) => { if (String(at).includes(kept)) looked++; return nodeFs.readdirSync(at, ...rest); } };
  const first = listKept(base, { fs: counting });
  assert.deepEqual([first[0].files, first[0].bytes, looked > 0], [1, 5, true]);
  looked = 0;
  assert.deepEqual(listKept(base, { fs: counting }), first);
  assert.equal(looked, 0);
  const shut = { ...nodeFs, readdirSync: (at, ...rest) => { if (String(at).endsWith('deep')) throw fault('EACCES'); return nodeFs.readdirSync(at, ...rest); } };
  assert.deepEqual(removeKept(base, kept, { fs: shut }), { ok: false, code: 'failed' });
  assert.ok(has(base, `.restore-kept/${kept}/deep/a.md`));
});

test('the blocked page says only what is so', (t) => {
  const base = nodeFs.mkdtempSync(join(tmpdir(), 'ob-blocked-'));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true }));
  put(base, '.restore-kept/2026-12-05 08.00.00 abc123/a.md');
  const none = blockedPage(base);
  assert.doesNotMatch(none, /safety copy|\.restore\/old|\.restore\/new/);
  assert.match(none, /data\/\.restore-kept/);
  put(base, '.restore/old/a.md');
  writeCare(base, { restoring: { name: 'x', at: NOW.toISOString(), safetyName: '2026-12-26 14.05.09' } });
  assert.match(blockedPage(base), /data\/\.restore\/old[\s\S]*safety copy[\s\S]*2026-12-26 14\.05\.09/);
});

test('the task card of a restore leads to the page that has Stop', () => {
  const run = { id: '20261226-140509-abcdef01', kind: 'restore', status: 'running', label: 'Put a backup back' };
  const card = taskCard(run, { csrf: 'made-up' }).__html;
  assert.match(card, /href="\/restore">Open to stop</);
  assert.doesNotMatch(card, /tasks\/cancel/);
});

// node:fs where the file ending `name` holds `seen` at the openings in `at`, and what it held before at the others.
// A file of a backup is opened by the list check, then for its sum, then by whatever judges it, then to be copied.
function swapping(name, at, seen) {
  let opened = 0;
  let own;
  const turn = (path) => {
    if (!String(path).endsWith(name)) return;
    own ??= nodeFs.readFileSync(path);
    nodeFs.writeFileSync(path, at.includes(++opened) ? seen : own);
  };
  return {
    ...nodeFs,
    openSync: (path, ...rest) => { turn(path); return nodeFs.openSync(path, ...rest); },
    promises: { ...nodeFs.promises, open: async (path, ...rest) => { turn(path); return nodeFs.promises.open(path, ...rest); } },
  };
}

test('what is judged is what is copied: a file that changes between two reads stops the restore', async (t) => {
  const list = await scene(t, { 'notes/a.md': 'alpha', 'career/portals.yml': NAMED });
  const inBackup = join('files', 'career/portals.yml');
  const r = await list.restore({ fs: swapping(inBackup, [3], 'tracked_companies: []\n') });
  assert.deepEqual([r.ok, r.code, r.why], [false, 'damaged', 'sum']);
  // A .pem is let in by its first bytes: the copy is asked again.
  const zip = 'PK\u0003\u0004 made up';
  const pem = await scene(t, { 'notes/a.md': 'alpha', 'notes/deck.pem': zip });
  const listFile = join(pem.dir, LIST);
  const text = '-----BEGIN X'; // as long as the zip head, so the sizes stay
  const sha = (x) => createHash('sha256').update(x).digest('hex');
  put(pem.dir, 'files/notes/deck.pem', text);
  nodeFs.writeFileSync(listFile, nodeFs.readFileSync(listFile, 'utf8').replace(sha(zip), sha(text)));
  const summaryFile = join(pem.dir, SUMMARY);
  nodeFs.writeFileSync(summaryFile, JSON.stringify(sealSummary({ ...JSON.parse(nodeFs.readFileSync(summaryFile, 'utf8')), listSha: sha(nodeFs.readFileSync(listFile)) })));
  const k = await pem.restore({ fs: swapping(join('files', 'notes/deck.pem'), [1, 3], zip) });
  assert.deepEqual([k.ok, k.code, k.why], [false, 'damaged', 'kind']);
});

test('Check again and a restore agree: a file the list does not name is damage to both', async (t) => {
  const w = await scene(t, { 'notes/a.md': 'alpha' });
  assert.equal(await verifyBackup(w.dir), 'ok');
  put(w.dir, 'files/notes/added.md');
  assert.equal(await verifyBackup(w.dir), 'damaged');
  assert.equal((await w.restore()).code, 'damaged');
});

test('more tools and Mac file kinds that start things stay in the backup', () => {
  const names = ['.continue/a.json', '.aider.conf.yml', '.github/instructions/a.md', 'notes/.junie/a.md', '.trae/a.md', 'notes/.goosehints',
    ...'inetloc fileloc mobileconfig prefPane action service bundle mpkg php jsx tsx vbs wsf hta scr'.split(' ').map((end) => `notes/made-up.${end}`),
    'notes/Made.prefPane/Contents/Info.txt'];
  for (const rel of names) assert.equal(kindOf(rel), 'addon', rel);
  for (const rel of ['.github/notes.md', 'notes/instructions/a.md', 'notes/service.md']) assert.equal(kindOf(rel), 'copy', rel);
});
