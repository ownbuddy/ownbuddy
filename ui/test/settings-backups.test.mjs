// Settings, Backups: every state of the page and the card, and the presses over HTTP. Made-up data in temp folders; the
// backup place is always inside them, and no folder is ever really opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get, computerClock } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { render, backupsCard } from '../src/pages/settings-backups.mjs';
import { render as settings } from '../src/pages/settings.mjs';
import { createCare } from '../src/care-wiring.mjs';
import { showFolder } from '../src/run/jobs-exec.mjs';
import { ALL_ON } from '../src/modules.mjs';

const AT = '2026-12-26T14:05:00.000Z';
const NAME = '2026-12-26 14.05.00';
const summary = (over = {}) => ({ made: AT, files: 3412, bytes: 164e6, kind: 'hand', version: '1.4.0', ...over });
const entry = (over = {}, s = {}) => ({ name: NAME, state: 'ok', mine: true, summary: summary(s), ...over });
const base = (over = {}) => ({
  phase: 'idle', progress: null, never: false, nothing: false, last: null,
  good: { at: AT, name: NAME, complete: true, files: 3412, bytes: 164e6, by: 'hand', here: true },
  weekly: { on: false, next: null, broken: false }, failed: null, otherCopies: true, notesBroken: false,
  place: { path: '/made-up/place', exists: true, gone: false, problem: null }, backups: [entry()], other: 0, ...over,
});
const ctx = (state, { query = '', platform = 'darwin' } = {}) => ({ csrf: 'tok', query: new URLSearchParams(query), jobs: { zone: 'UTC', now: () => Date.parse(AT) }, care: { platform, state: async () => state, restoreState: () => ({ running: false, last: null }), kept: () => [], checkState: () => '' } });
const page = async (state, opts) => (await render(ctx(state, opts))).body.__html;
const words = (html) => html.replace(/<input type="hidden"[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ok = (over = {}) => ({ at: AT, by: 'hand', ok: true, name: NAME, complete: true, files: 3412, bytes: 164e6, links: 0, git: 0, missingCount: 0, missing: [], ...over });
const failed = (code, over = {}) => ({ at: AT, by: 'hand', ok: false, code, ...over });

test('never backed up, nothing to back up, and a good last backup', async () => {
  const never = words(await page(base({ never: true, good: null, backups: [] })));
  assert.match(never, /You have no backup yet\./);
  assert.match(never, /Back up now .*No backups yet Your first one will show here\./);
  const empty = await page(base({ never: true, nothing: true, good: null, backups: [] }));
  assert.match(words(empty), /There is nothing to back up yet\. Add something first, then come back\./);
  assert.doesNotMatch(empty, /backup-now/);
  const good = words(await page(base()));
  assert.match(good, /Last backup: Today, 26 December, 14:05\. 3,412 files, 164 MB, on this computer\./);
  assert.match(good, /1 backup, 164 MB together\. Ownbuddy never deletes one by itself\./);
  assert.match(good, /Complete 3,412 files, 164 MB\. Made by you\. Version 1\.4\.0\. Restore Show in Finder Delete/);
});

test('running: the count, no button, the page asks again', async () => {
  const running = await page(base({ phase: 'running', progress: { files: 1204, totalFiles: 3412 } }));
  assert.match(words(running), /Backing up\. 1,204 of 3,412 files\. You can leave this page\. The backup goes on\./);
  assert.match(running, /<meta http-equiv="refresh" content="3">/);
  assert.doesNotMatch(running, /backup-now/);
  assert.match(words(await page(base({ phase: 'running' }))), /Looking at your files\./);
  assert.doesNotMatch(await page(base()), /http-equiv="refresh"/);
});

test('done shows only when it matches the state just read', async () => {
  const since = `since=${Date.parse(AT) - 1000}`;
  const done = await page(base({ last: ok({ links: 2, git: 1 }) }), { query: since });
  assert.match(words(done), /Backup done\. Today, 26 December, 14:05, on this computer\. 3,412 files, 164 MB\. The files behind 2 shortcuts are not in it\. A version history folder \(\.git\) was left out\. Show in Finder/);
  for (const [state, query] of [
    [base({ last: ok() }), ''],
    [base({ last: ok() }), `since=${Date.parse(AT) + 1000}`], // an older backup than the press
    [base({ last: ok(), backups: [] }), since], // it is not there any more
    [base({ last: failed('full') }), since],
    [base({ last: ok({ complete: false, missingCount: 1 }) }), since],
    [base({ last: null, phase: 'running' }), since],
  ]) assert.doesNotMatch(await page(state, { query }), /Backup done/, query);
  assert.match(words(await page(base({ backups: [] }))), /It is not in the folder any more\./);
});

test('a second press is said only while a backup runs', async () => {
  assert.match(await page(base({ phase: 'running' }), { query: 'said=busy' }), /A backup is already running\. This page shows it\./);
  assert.doesNotMatch(await page(base(), { query: 'said=busy' }), /already running/);
  assert.doesNotMatch(await page(base(), { query: 'said=<b>&weekly=<b>&since=x' }), /<b>|Backup done|Saved/);
});

test('not complete is amber with the files hidden, never green', async () => {
  const last = ok({ complete: false, missingCount: 201, missing: [{ p: 'notes/MARKER<x>.md', why: 'unreadable' }] });
  const html = await page(base({ last }), { query: `since=1` });
  assert.match(words(html), /Backup not complete\. 201 files could not be copied\. The rest is saved\./);
  assert.match(html, /class="warning"[\s\S]*What was not copied[\s\S]*<li><span class="sens"><span>notes\/MARKER&lt;x&gt;\.md<\/span><\/span><\/li><li>and 200 more<\/li>[\s\S]*Try again/);
  assert.doesNotMatch(html, /notice-success/);
  assert.match(await page(base({ last: ok({ complete: false, missingCount: 1, missing: [{ p: 'a', why: 'changed' }] }) })), /1 file changed while it was being copied\./);
});

test('each way a backup or the place can fail has its own plain words', async () => {
  const cases = [
    [{ last: failed('space', { need: 180e6, free: 95e6 }) }, /Not enough space\. No backup was made\. It needs 180 MB and 95 MB is free\. That includes spare room to be safe\. Free some space, then try again\./],
    [{ last: failed('full') }, /The disk filled up, so the backup stopped\. The half copy was removed\. Your earlier backups are safe\./],
    [{ last: failed('unfinished') }, /The last backup did not finish\. Ownbuddy stopped or the computer went to sleep\. It is not in your list\./],
    [{ last: failed('stopped') }, /The last backup was stopped\./],
    [{ last: failed('write') }, /Ownbuddy cannot save in this folder\. Check that you may change it, then try again\./],
    [{ last: failed('something new') }, /The backup did not work\. Try again\./],
    [{ place: { gone: true, problem: null } }, /The Ownbuddy Backups folder is gone\. If you moved it, move it back to your home folder\./],
    [{ place: { problem: 'link' } }, /Ownbuddy Backups is not a normal folder\./],
    [{ place: { problem: 'data-inside' } }, /This place cannot be used\. Your files and the backups would lie inside each other\./],
    [{ place: { problem: 'unreadable' } }, /Ownbuddy cannot open the Ownbuddy Backups folder\./],
    [{ place: { problem: 'data' } }, /cannot find your data folder/],
    [{ place: { problem: 'disk' } }, /a backup place that this version cannot use/],
    [{ notesBroken: true }, /cannot read its own notes about your backups/],
    [{ weekly: { on: false, next: null, broken: true } }, /cannot read your settings file/],
    [{ failed: { at: AT, code: 'full' } }, /Your weekly backup did not work\. The disk filled up.*Try again.*Last good backup: Today, 26 December, 14:05\./],
  ];
  for (const [over, want] of cases) assert.match(words(await page(base(over))), want);
  assert.doesNotMatch(await page(base({ place: { problem: 'link' } })), /Your backups/);
});

test('the weekly card says the next day, and saved only with what is saved', async () => {
  const on = base({ weekly: { on: true, next: '2027-01-02', broken: false } });
  const html = words(await page(on, { query: 'weekly=saved' }));
  assert.match(html, /Saved\. Weekly backup is on\./);
  assert.match(html, /Next backup: Saturday 2 January, or when you next open Ownbuddy after that\./);
  assert.match(words(await page(base(), { query: 'weekly=saved' })), /Weekly backup is off\. .*It runs only while Ownbuddy is open\./);
});

test('hundreds of backups and long names: three shown, the rest folded, each button named by its date', async () => {
  const rows = [
    ...Array.from({ length: 300 }, (_, i) => entry({ name: `2026-12-26 14.05.00 ${i + 1}` })),
    entry({ state: 'partial' }, { kind: 'weekly' }), entry({}, { kind: 'safety' }), entry({ state: 'damaged', summary: undefined, name: `2026-12-26 14.05.00 9999` }),
    entry({ state: 'newer' }), entry({ mine: false }),
  ];
  const html = await page(base({ backups: rows, other: 1 }));
  assert.match(html, /<summary>302 older backups<\/summary>/);
  assert.match(html, /aria-label="Show in Finder, backup of Today, 26 December, 14:05"/);
  for (const want of [/Not complete/, /Safety copy/, /Damaged/, /Newer Ownbuddy/, /Go to Updates/, /Made by another copy of Ownbuddy or on another computer\./, /1 folder in Ownbuddy Backups is not an Ownbuddy backup, so it is not shown\./]) assert.match(html, want);
  assert.equal(new Set(html.match(/id="show-\d+"/g)).size, 305);
});

test('Restore only on a backup that can be used, Delete on each; no disk choice is promised; no button where a folder cannot be opened', async () => {
  const all = [base(), base({ backups: [entry({ state: 'damaged' }), entry({ state: 'newer' })] }), base({ last: failed('space', { need: 1, free: 1 }) }), base({ place: { problem: 'inside-data' } })];
  for (const s of all) assert.doesNotMatch(words(await page(s)), /Sample Disk|Where backups go/i);
  const bad = await page(all[1]);
  assert.doesNotMatch(bad, /backup-restore/);
  assert.equal(bad.match(/action="\/career\/do\/backup-delete"/g).length, 2);
  const windows = await page(base({ last: ok() }), { platform: 'win32', query: 'since=1' });
  assert.doesNotMatch(windows, /backup-show|Show in Finder|Show folder/);
  assert.match(await page(base(), { platform: 'linux' }), /Show folder/);
});

test('the card in Settings: the same trouble, never a count that would go stale', () => {
  const card = (s) => words(backupsCard(ctx(s), s).__html);
  assert.match(card(base({ never: true, good: null })), /You have no backup yet\. Weekly backup is off\. Back up now Open Backups/);
  assert.match(card(base({ weekly: { on: true, next: '2027-01-02' } })), /Last backup: Today, 26 December, 14:05\. Complete Next weekly backup: Saturday 2 January\./);
  const running = card(base({ phase: 'running', progress: { files: 1, totalFiles: 2 } }));
  assert.match(running, /Backing up\. You can leave this page\./);
  assert.doesNotMatch(running, /1 of 2|Back up now/);
  assert.match(card(base({ failed: { code: 'write' } })), /Your weekly backup did not work\./);
  assert.match(card(null), /Backups Open Backups/);
  const html = settings({ modules: ALL_ON, dataDir: '/no-such-folder', csrf: 't', query: new URLSearchParams(), careState: base(), care: { platform: 'darwin' } }).body.__html;
  assert.match(html, /<a href="#jobs">Runs by itself<\/a><a href="#backups">Backups<\/a><a href="#check">Check<\/a><a href="#updates">/);
  assert.match(html, /id="jobs"[\s\S]*id="backups"/);
});

test('show opens only a folder from the list just read, with a fixed program', async (t) => {
  const f = makeFakeRoot();
  const data = join(f.root, 'made-up-data');
  writeFiles(data, { 'notes/a.md': 'x' });
  const temp = makeTemp();
  const before = process.env.OWNBUDDY_BACKUP_DIR;
  const place = join(temp.base, 'place');
  process.env.OWNBUDDY_BACKUP_DIR = place;
  t.after(() => { if (before === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before; temp.cleanup(); });
  mkdirSync(join(place, NAME), { recursive: true });
  writeFileSync(join(place, NAME, 'ownbuddy-backup.json'), '{"app":"ownbuddy"}');
  const opened = [];
  const care = createCare({ rootDir: f.root, dataDir: data, getRuns: () => null, open: async (path) => (opened.push(path), true) });
  assert.equal(await care.show(NAME), 'ok');
  assert.equal(await care.show('2026-01-01 00.00.00'), 'gone');
  assert.deepEqual(opened, [join(place, NAME)]);

  const calls = [];
  const exec = async (program, args) => (calls.push([program, ...args]), { code: 0, failed: false });
  assert.equal(await showFolder('/x', { exec, platform: 'darwin' }), true);
  assert.equal(await showFolder('/x', { exec, platform: 'linux' }), true);
  assert.equal(await showFolder('/x', { exec, platform: 'win32' }), false);
  assert.deepEqual(calls, [['/usr/bin/open', '-R', '/x'], ['xdg-open', '/x']]);
});

const TOKEN = 'a'.repeat(64);
function post(port, path, body) {
  return new Promise((ok_, fail) => {
    const b = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      res.resume();
      res.on('end', () => ok_({ status: res.statusCode, to: res.headers.location }));
    });
    req.on('error', fail);
    req.end(b);
  });
}

async function app(t, files = {}) {
  const f = makeFakeRoot();
  const data = join(f.root, 'made-up-data');
  mkdirSync(data);
  writeFiles(data, files);
  const temp = makeTemp();
  const place = join(temp.base, 'place');
  const before = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = place;
  const a = await startApp({ csrfToken: TOKEN, dataDir: data, rootDir: f.root, modules: { ...ALL_ON, career: false } });
  t.after(async () => {
    await a.close();
    if (before === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before;
    temp.cleanup();
  });
  return { port: a.port, data, place, get: async (path) => (await get(a.port, path)).body };
}

// Asks until no backup runs; each turn is a real request, so there is no sleep.
async function finished(a, path) {
  for (const end = Date.now() + 30000; Date.now() < end;) {
    const body = await a.get(path);
    if (!body.includes('Backing up.')) return body;
  }
  throw new Error('the backup did not end');
}

test('a new person with an empty data folder: every page opens, and a press says so without a backup', async (t) => {
  const a = await app(t);
  assert.match(await a.get('/settings/backups'), /There is nothing to back up yet/);
  assert.match(await a.get('/settings'), /id="backups"/);
  assert.equal(existsSync(a.place), false);
});

test('back up now, a double press, the reloaded done message and the weekly switch, over HTTP', async (t) => {
  computerClock(t); // the press and the backup program are compared
  const a = await app(t, { 'notes/MARKER-note.md': 'made up' });
  const first = await post(a.port, '/career/do/backup-now', '');
  assert.equal(first.status, 303);
  assert.match(first.to, /^\/settings\/backups\?since=\d+#now$/);
  const second = await post(a.port, '/career/do/backup-now', ''); // still running, or already done
  assert.match(second.to, /^\/settings\/backups\?(said=busy|since=\d+)#now$/);
  const path = first.to.split('#')[0];
  assert.match(await finished(a, path), second.to.includes('since') ? /Last backup:/ : /Backup done\./);
  assert.match(await a.get(path), /Last backup:/);
  assert.equal(readdirSync(a.place).length >= 1, true);

  assert.equal((await post(a.port, '/career/do/backup-weekly', 'on=1')).to, '/settings/backups?weekly=saved#weekly');
  assert.match(await a.get('/settings/backups?weekly=saved'), /Saved\. Weekly backup is on\./);
  assert.equal((await post(a.port, '/career/do/backup-weekly', '')).to, '/settings/backups?weekly=saved#weekly');
  assert.equal((await post(a.port, '/career/do/backup-weekly', 'on=7')).status, 400);
  assert.equal((await post(a.port, '/career/do/backup-show', 'name=../x')).status, 400);
  assert.equal((await post(a.port, '/career/do/backup-show', `name=${encodeURIComponent('2020-01-01 00.00.00')}`)).to, '/settings/backups?said=gone#now');

  rmSync(a.place, { recursive: true });
  assert.match(await a.get('/settings/backups'), /folder is gone/);
});

test('broken notes, broken settings and a file in the place of the folder: the pages still open and say it', async (t) => {
  const a = await app(t, { 'notes/a.md': 'x', 'ui-state/care.json': '{broken', 'ui-state/settings.json': '{broken' });
  writeFileSync(a.place, 'in the way');
  const body = await a.get('/settings/backups');
  assert.match(body, /not a normal folder/);
  assert.match(body, /cannot read its own notes/);
  assert.match(body, /cannot read your settings file/);
  assert.equal((await post(a.port, '/career/do/backup-weekly', 'on=1')).to, '/settings/backups?weekly=failed#weekly');
  assert.match(await a.get('/settings'), /id="backups"/);
});

const LATER = '2026-12-27T09:00:00.000Z';
const incomplete = (over = {}) => ok({ by: 'weekly', complete: false, missingCount: 1, missing: [{ p: 'notes/MARKER.md', why: 'unreadable' }], ...over });

test('a weekly backup that is not complete names the files; a later hand backup is what is said', async () => {
  const weeklyShort = await page(base({ last: incomplete(), failed: { at: AT, code: 'incomplete' } }));
  assert.match(words(weeklyShort), /Your weekly backup did not work\. Backup not complete\. 1 file could not be copied\./);
  assert.match(weeklyShort, /What was not copied[\s\S]*notes\/MARKER\.md/);
  const failed_ = { at: AT, code: 'write' };
  const hand = words(await page(base({ failed: failed_, last: failed('full', { at: LATER }) })));
  assert.match(hand, /The backup did not work\. The disk filled up/);
  assert.doesNotMatch(hand, /weekly backup did not work/i);
  const short = await page(base({ failed: failed_, last: incomplete({ by: 'hand', at: LATER }) }));
  assert.match(short, /Backup not complete\.[\s\S]*What was not copied/);
  assert.doesNotMatch(short, /weekly backup did not work/i);
  assert.match(words(await page(base({ failed: failed_, last: failed('busy', { at: LATER }) }))), /Your weekly backup did not work\./);
  assert.match(words(backupsCard(ctx(base()), base({ last: incomplete(), failed: { at: AT, code: 'incomplete' } })).__html), /Backup not complete\..*What was not copied/);
});

test('a weekly run that found the folder gone says so', async () => {
  const place = { ...base().place, exists: false, gone: true };
  const gone = words(await page(base({ place, failed: { at: AT, code: 'no-place' }, last: failed('no-place', { by: 'weekly' }) })));
  assert.match(gone, /Your weekly backup did not work\. The Ownbuddy Backups folder is gone\. If you moved it, move it back to your home folder\./);
  assert.doesNotMatch(gone, /cannot be used/);
});

test('shortcuts left out are said wherever a backup is called good, with their names on the page', async () => {
  const s = base({ good: { at: AT, name: NAME, complete: true, files: 1, bytes: 1, by: 'hand', here: true, links: 2 }, backups: [entry({}, { links: 2, linked: ['career', 'notes/MARKER-link'] })] });
  const html = await page(s);
  assert.equal(words(html).match(/The files behind 2 shortcuts are not in it\./g).length, 2); // the last backup, and its row
  assert.match(html, /Which shortcuts<\/summary><ul><li><span class="sens"><span>career<\/span><\/span><\/li><li><span class="sens"><span>notes\/MARKER-link/);
  assert.match(words(backupsCard(ctx(s), s).__html), /Complete The files behind 2 shortcuts are not in it\./);
  assert.match(words(await page({ ...s, failed: { at: AT, code: 'full' } })), /Last good backup: [^.]*\. The files behind 2 shortcuts are not in it\./);
});

test('the page says what is and is not copied', async () => {
  assert.match(words(await page(base())), /Known password and key files are left out\. Passwords you wrote in your own notes are copied\./);
});

test('a linked folder, over HTTP: not a failure, and said on the page, the card and in Tasks', async (t) => {
  const a = await app(t, { 'notes/a.md': 'x' });
  const outsideFolder = makeTemp();
  t.after(outsideFolder.cleanup);
  symlinkSync(outsideFolder.base, join(a.data, 'MARKER-linked'));
  await post(a.port, '/career/do/backup-now', '');
  const body = await finished(a, '/settings/backups');
  assert.match(body, /The files behind 1 shortcut are not in it\./);
  assert.match(body, /MARKER-linked/);
  assert.match(await a.get('/settings'), /The files behind 1 shortcut are not in it\./);
  assert.doesNotMatch(await a.get('/'), /weekly backup did not work/);
});

test('a care.json that holds the wrong things takes no page down', async (t) => {
  const at = '2026-12-26T14:05:00.000Z';
  const bad = { lastGood: {}, lastResult: { at: 'never', by: 1, ok: 'yes' }, weeklyFailed: { at: 5 }, started: [], lastTry: 'x', copyId: 7, damaged: 'no', next: 3 };
  for (const value of [bad, { lastGood: { at, day: 'soon', name: 'n', place: 'p', complete: true, files: 1, bytes: 1 } }]) {
    const a = await app(t, { 'notes/a.md': 'x', 'ui-state/care.json': JSON.stringify(value) });
    for (const path of ['/', '/settings', '/settings/backups']) {
      const r = await get(a.port, path);
      assert.equal(r.status, 200, path);
      if (path !== '/') assert.match(r.body, /Back up now/, path);
    }
  }
});

test('a code in care.json that is a word of the program shows plain words, never program text', async () => {
  for (const code of ['__proto__', 'constructor', 'toString']) {
    const states = [base({ last: failed(code) }), base({ failed: { at: AT, code } }), base({ place: { ...base().place, problem: code } })];
    for (const state of states) {
      for (const html of [await page(state), backupsCard(ctx(state), state).__html]) assert.doesNotMatch(words(html), /\[object|function |native code/, code);
    }
    assert.match(words(await page(states[0])), /The backup did not work\. Try again\./);
  }
});

test('the two lists have names of their own, and a folder is called a folder', async () => {
  const s = base({
    last: ok({ complete: false, missingCount: 2, missingFolders: 1, missing: [{ p: 'notes/MARKER-locked', why: 'unreadable', d: true }, { p: 'notes/MARKER.md', why: 'unreadable' }], links: 1 }),
    good: { at: AT, name: NAME, complete: false, files: 1, bytes: 1, by: 'hand', here: true, links: 1 }, backups: [entry({ state: 'partial' }, { links: 1, linked: ['career'] })],
  });
  const html = await page(s);
  assert.match(words(html), /1 file and 1 folder could not be copied\./);
  assert.deepEqual([...html.matchAll(/<summary>(Wh[^<]*)<\/summary>/g)].map((m) => m[1]), ['What was not copied', 'Which shortcuts']);
  assert.match(words(await page(base({ last: ok({ complete: false, missingCount: 1, missing: [{ p: 'x', why: 'unreadable', d: true }] }) }))), /1 folder could not be copied\./);
});

test('a folder that was moved away is never called "No backups yet"', async () => {
  const gone = words(await page(base({ place: { ...base().place, exists: false, gone: true }, backups: [] })));
  assert.match(gone, /folder is gone/);
  assert.doesNotMatch(gone, /No backups yet/);
});

test('a backup whose summary cannot be read shows the date from its folder name', async () => {
  const html = words(await page(base({ backups: [{ name: '2026-12-25 09.30.00 2', state: 'damaged', mine: true }] })));
  assert.match(html, /25 December, (\d\d:\d\d) Damaged/);
});

test('an error about the place goes once the place is good again', async () => {
  for (const code of ['link', 'file', 'unreadable', 'inside-data', 'data-inside', 'inside-app', 'relative', 'disk', 'no-place']) {
    const hand = words(await page(base({ last: failed(code) })));
    assert.doesNotMatch(hand, /did not work|cannot be used|not a normal folder|cannot open|is gone/, code);
    const late = words(await page(base({ last: failed(code, { by: 'weekly' }), failed: { at: AT, code } })));
    assert.match(late, /Your weekly backup did not work\. Try again/, code); // the weekly one is still owed
    assert.doesNotMatch(late, /cannot be used|not a normal folder|cannot open|is gone/, code);
  }
  assert.match(words(await page(base({ last: failed('full') }))), /The disk filled up/);
});

test('after a weekly failure the card names one date once, and the broken settings note names no file of the program', async () => {
  const s = base({ failed: { at: AT, code: 'full' } });
  const card = words(backupsCard(ctx(s), s).__html);
  assert.match(card, /Last good backup:/);
  assert.doesNotMatch(card, /Last backup:/);
  const broken = words(await page(base({ weekly: { on: false, next: null, broken: true } })));
  assert.match(broken, /cannot read your settings file/);
  assert.doesNotMatch(broken, /settings\.json|ui-state/);
});
