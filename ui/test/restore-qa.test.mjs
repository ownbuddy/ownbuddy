// What the walk through putting a backup back found: the words, the warnings and what is left out. Made-up data in temp
// folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { backup } from '../../scripts/care/backup.mjs';
import { prepareRestore, readyRestore } from '../../scripts/care/restore.mjs';
import { finishRestore } from '../../scripts/care/finish.mjs';
import { readCare, writeCare } from '../../scripts/care/care-state.mjs';
import { somethingToCopy } from '../../scripts/care/walk.mjs';
import { kindOf } from '../../scripts/care/kinds.mjs';
import { restorePage, restoreWords } from '../src/pages/restore.mjs';
import { keptTitle } from '../src/pages/settings-backups-list.mjs';
import { privateDeny } from '../src/run/claude-args.mjs';
import { createCare } from '../src/care-wiring.mjs';
import { holdWrites } from '../src/run/hold-state.mjs';
import { layout } from '../src/shell.mjs';
import { html } from '../src/html.mjs';

const COPY = 'a1b2c3d4e5f6a7b8';
const RUN = '2026-12-26T14-05-09-abcd';
const NOW = new Date(2026, 11, 26, 14, 5, 9);

function put(dir, rel, text = 'made up') {
  nodeFs.mkdirSync(dirname(join(dir, rel)), { recursive: true });
  nodeFs.writeFileSync(join(dir, rel), text);
}
const read = (dir, rel) => nodeFs.readFileSync(join(dir, rel), 'utf8');
const has = (dir, rel) => nodeFs.existsSync(join(dir, rel));
function folder(t, prefix) {
  const base = nodeFs.mkdtempSync(join(tmpdir(), prefix));
  t.after(() => nodeFs.rmSync(base, { recursive: true, force: true, maxRetries: 10 }));
  return base;
}

// One backup of `files`; `unreadable` ones are not in it. Then `today` changes the data, and the backup is put back.
async function restored(t, files, { unreadable = [], today = () => {}, before = () => {} } = {}) {
  const base = folder(t, 'ob-qa-');
  const data = join(base, 'data');
  const place = join(base, 'Ownbuddy Backups');
  for (const [rel, text] of Object.entries(files)) put(data, rel, text);
  const p = nodeFs.promises;
  const open = async (path, ...rest) => {
    if (!String(path).startsWith(place) && unreadable.some((rel) => String(path).endsWith(rel))) throw Object.assign(new Error('no'), { code: 'EACCES' });
    return p.open(path, ...rest);
  };
  const made = await backup({ dataDir: data, place, copyId: COPY, kind: 'hand', rootDir: join(base, 'code'), now: () => NOW, fs: { ...p, open } });
  assert.equal(made.ok, true, made.code);
  today(data);
  before(data);
  put(data, '.restore/hold', 'held');
  const result = await prepareRestore({ dataDir: data, place, name: made.name, copyId: COPY, version: '0.2.0', runId: RUN, incomplete: true, now: () => NOW, free: () => 1e12, stopped: () => false });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(readyRestore(data).ok, true);
  assert.equal(finishRestore(data).state, 'restored');
  return { base, data, place, result, last: readCare(data).lastRestore };
}
const shown = (last, how) => { const w = restoreWords(last, how); return [w.text, ...w.list.map((l) => `${l.text} ${l.names?.join(', ') ?? ''}`)].join(' | '); };

test('only a real undo is called one; any other restore of a safety copy is a normal one with its own Undo', async (t) => {
  const w = await restored(t, { 'notes/a.md': 'alpha' }, { before: (data) => writeCare(data, { restoring: { name: 'x', at: NOW.toISOString(), undo: true } }) });
  assert.equal(w.last.undo, true);
  assert.match(shown(w.last), /^Undone\./);
  const plain = await restored(t, { 'notes/a.md': 'alpha' });
  assert.equal(plain.last.undo, undefined);
  assert.match(shown(plain.last, { undo: 'button' }), /^Your files are back as they were on 26 December 2026[^|]*\. Changed your mind\? Press Undo restore\./);
});

test('a backup that is not complete: the result says which files kept today’s content', async (t) => {
  const w = await restored(t, { 'notes/a.md': 'then', 'notes/locked.md': 'old' }, { unreadable: ['locked.md'], today: (data) => put(data, 'notes/locked.md', 'today') });
  assert.equal(read(w.data, 'notes/locked.md'), 'today');
  const text = shown(w.last);
  assert.doesNotMatch(text, /as they were on/);
  assert.match(text, /that backup was not complete\./);
  assert.match(text, /1 file or folder was not in that backup\. What you have of it today stayed\. notes\/locked\.md/);
});

test('a lock file of the app is left out; a person’s own name ending in .lock is copied and comes back', async (t) => {
  for (const rel of ['ui-state/update.lock', 'ui-state/backup-12-0123abcd.lock', 'career/data/applications.md.lock/owner.json', 'career/data/pipeline.md.lock.recover/owner.json',
    'career/cv.md.add-entry.lock', 'career/reports/a.md.lock', 'career/data/.submitted-cv.lock/owner.json', 'career/data/learning/.lock/owner.json', 'learning/.lock']) assert.equal(kindOf(rel), 'drop', rel);
  for (const rel of ['notes/Budget.lock/inside.md', 'notes/door.lock', 'notes/a.md.lock', 'career/Budget.lock', 'career/yarn.lock', 'x.lock', 'ui-state/x/update.lock']) assert.equal(kindOf(rel), 'copy', rel);
  const w = await restored(t, { 'notes/Budget.lock/inside.md': 'mine' }, { today: (data) => nodeFs.rmSync(join(data, 'notes'), { recursive: true }) });
  assert.equal(read(w.data, 'notes/Budget.lock/inside.md'), 'mine');
});

test('files not put back are named, ten at most, hidden with private details, and nothing printed holds a name', async (t) => {
  const programs = Array.from({ length: 12 }, (_, i) => `notes/made-up-${String(i).padStart(2, '0')}.sh`);
  const mine = ['notes/gemini.md', 'notes/codex.md', 'notes/kimi.md'];
  const theirs = ['x/GEMINI.md', 'x/CODEX.md'];
  const files = Object.fromEntries(['notes/a.md', ...programs, ...mine, ...theirs].map((rel) => [rel, 'x']));
  const w = await restored(t, files, { today: (data) => nodeFs.rmSync(data, { recursive: true }) });
  for (const rel of mine) assert.ok(has(w.data, rel), rel);
  for (const rel of theirs) assert.equal(has(w.data, rel), false, rel);
  assert.doesNotMatch(JSON.stringify(w.result), /made-up|GEMINI|notes/);
  assert.equal(w.last.addons, 14);
  assert.equal(w.last.named.addons.length, 10);
  const page = restorePage({ running: false, last: w.last }).body.__html;
  assert.match(page, /<li>14 files that can run programs or steer the AI were not put back\.[\s\S]*class="sens"[\s\S]*made-up-00\.sh[\s\S]* and 4 more<\/li>/);
});

test('on a new computer the app’s own files are not the person’s: no safety copy', async (t) => {
  const own = (data) => { nodeFs.rmSync(data, { recursive: true }); put(data, 'today/2026-12-27.json', '{}'); put(data, 'ui-state/settings.json', '{}'); };
  const w = await restored(t, { 'notes/a.md': 'alpha' }, { today: own });
  assert.equal(w.result.safety, null);
  assert.equal(nodeFs.readdirSync(w.place).filter((n) => !n.startsWith('.')).length, 1);
  const data = join(folder(t, 'ob-new-'), 'data');
  put(data, 'today/2026-12-27.json', '{}');
  assert.equal(await somethingToCopy(data), false);
  put(data, 'today/my list.md');
  assert.equal(await somethingToCopy(data), true);
});

test('the result is short, and on the Restore page it says where Undo restore is', () => {
  const last = { ok: true, at: NOW.toISOString(), name: '2026-12-20 09.30.00', safetyName: 's', paused: true, addons: 2 };
  const page = restorePage({ running: false, last }).body.__html;
  assert.match(page, /Changed your mind\? Press Undo restore on the Backups page\./);
  assert.doesNotMatch(page, /from before are kept|in the backup folder/);
  assert.match(page, /<ul><li>Your saved job searches are paused\./);
  assert.doesNotMatch(restoreWords({ ...last, undo: true }, { undo: 'page' }).text, /Changed your mind/);
});

test('while files are put back every other page says so on top; the running page does not repeat it', (t) => {
  t.after(() => holdWrites(false));
  const text = (drawn) => drawn.__html ?? drawn;
  const page = (body, look) => text(layout({ title: 'x', body, path: '/notes', look }));
  assert.doesNotMatch(page(html`<p>x</p>`), /A restore is running/);
  holdWrites(true);
  for (const look of ['classic', 'route']) assert.match(page(html`<p>x</p>`, look), /A restore is running, so buttons wait until it ends\. <a href="\/restore">/, look);
  assert.doesNotMatch(page(restorePage({ running: true, stoppable: false, last: null }).body), /A restore is running/);
});

test('kept folders of one second are told apart, and one can be shown in the file manager', async (t) => {
  const date = () => 'Saturday 5 December, 08:00';
  const rows = [{ name: 'b', at: '2026-12-05T08:00:07.000Z' }, { name: 'a', at: '2026-12-05T08:00:07.000Z' }, { name: 'c', at: '2026-12-05T08:00:09.000Z' }];
  assert.deepEqual(rows.map((r) => keptTitle(rows, r, date)), ['Saturday 5 December, 08:00:07 (2 of 2)', 'Saturday 5 December, 08:00:07 (1 of 2)', 'Saturday 5 December, 08:00:09']);
  const root = folder(t, 'ob-show-');
  const data = join(root, 'data');
  const kept = '2026-12-05 08.00.00 abc123';
  put(data, `.restore-kept/${kept}/a.md`);
  const opened = [];
  const care = createCare({ rootDir: root, dataDir: data, getRuns: () => null, open: async (path) => (opened.push(path), true) });
  assert.equal(await care.showKept(kept), 'ok');
  assert.equal(await care.showKept('..'), 'gone');
  assert.deepEqual(opened, [join(data, '.restore-kept', kept)]);
});

test('no AI run may read the files kept from before a restore', () => {
  const data = join(tmpdir(), 'made-up-data');
  const rules = privateDeny(join(data, 'career'));
  for (const name of ['.restore', '.restore-kept']) assert.ok(rules.includes(`Read(/${data}/${name}/**)`), name);
});
