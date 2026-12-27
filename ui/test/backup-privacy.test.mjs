// Backups and privacy: AI runs may not read the backup folder, a problem report notices its paths, Home says when the
// weekly backup did not work, and no file or folder name leaks. Made-up data in temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { format } from 'node:util';
import { makeTemp, writeFiles, startApp, get, computerClock } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { backupDeny, claudeCliArgs, verifyClaudeArgs, argValue, CAPS, SECRET_FILES } from '../src/run/claude-args.mjs';
import { createBlock } from '../src/run/ai-block.mjs';
import { findPrivate } from '../src/report.mjs';
import { readCare, recordBackup } from '../../scripts/care/care-state.mjs';
import { SECRET_NAMES, SECRET_FOLDERS, SECRET_ENDINGS, SECRET_SHAPES, kindOf } from '../../scripts/care/kinds.mjs';
import { matchesGlob } from 'node:path';

function temp(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ob-privacy-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function backupDir(t, path) {
  const before = process.env.OWNBUDDY_BACKUP_DIR;
  process.env.OWNBUDDY_BACKUP_DIR = path;
  t.after(() => { if (before === undefined) delete process.env.OWNBUDDY_BACKUP_DIR; else process.env.OWNBUDDY_BACKUP_DIR = before; });
}

test('every Claude run is refused the backup folder, the usual one and another one, and the files on their way back', (t) => {
  const root = temp(t);
  backupDir(t, join(root, 'other place'));
  const usual = `Read(/${join(homedir(), 'Ownbuddy Backups')}/**)`;
  const other = `Read(/${join(root, 'other place')}/**)`;
  // A chosen disk: whatever it is called, connected or away, Mac or Linux. The rules name no disk.
  const disks = ['Read(//Volumes/*/Ownbuddy Backups/**)', 'Read(//media/*/*/Ownbuddy Backups/**)', 'Read(//run/media/*/*/Ownbuddy Backups/**)'];
  assert.deepEqual(backupDeny().sort(), [usual, other, ...disks].sort());
  for (const scope of ['localReadOnly', 'networkReadOnly']) {
    const args = claudeCliArgs({ scope, prompt: 'p', addDir: join(root, 'data', 'career'), jobSearchDir: join(root, 'code'), runDir: join(root, 'data', 'ui-state', 'runs', 'r') });
    const denied = argValue(args, '--disallowedTools').split(',');
    assert.ok([usual, other, ...disks].every((rule) => denied.includes(rule)), scope);
    assert.equal(denied.includes(`Read(/${join(root, 'data', '.restore')}/**)`), scope === 'localReadOnly');
    assert.equal(verifyClaudeArgs(args, CAPS[scope]), args);
    const without = args.map((a, i) => (args[i - 1] === '--disallowedTools' ? denied.filter((r) => r !== other).join(',') : a));
    assert.throws(() => verifyClaudeArgs(without, CAPS[scope]), /does not deny reading/);
  }
});

test('the Codex block refuses both backup folders, and will not start with its own folders inside one', (t) => {
  const root = temp(t);
  const at = { program: join(root, 'codex-program'), codexHome: join(root, 'codex'), runDir: join(root, 'run'), dataDir: join(root, 'data'), jobSearchDir: join(root, 'ownbuddy', 'job-search') };
  for (const d of [at.codexHome, at.runDir, join(at.dataDir, 'career'), at.jobSearchDir, join(root, 'temp'), join(root, 'home')]) mkdirSync(d, { recursive: true });
  writeFileSync(at.program, 'x');
  const ask = (_program, args) => { // a block that works, as ai-block.test.mjs has it
    const run = args.slice(args.indexOf('-p') + 2);
    if (run.length === 2 && run[1].endsWith('planted.txt') && !/data-|outside-|sessions/.test(run[1])) return readFileSync(run[1], 'utf8');
    if (run.length === 3 && run[2].endsWith('auth.json')) return '';
    throw Object.assign(new Error('refused'), { status: 1, out: '', said: 'x: Operation not permitted' });
  };
  const make = (env) => createBlock({ platform: 'darwin', sandbox: process.execPath, ownbuddyDir: join(root, 'ownbuddy'), temp: join(root, 'temp'), home: join(root, 'home'), ask, env })(at);
  const made = make({ OWNBUDDY_BACKUP_DIR: join(root, 'elsewhere') });
  assert.equal(made.error, undefined);
  const listed = made.wrap.filter((v, i) => made.wrap[i - 1] === '-D' && v.startsWith('BACKUP')).map((v) => v.slice(v.indexOf('=') + 1));
  assert.deepEqual(listed, [join(root, 'home', 'Ownbuddy Backups'), join(root, 'elsewhere')]);
  assert.match(made.wrap.at(-1), /\(deny file-read\* file-write\* [^\n]*\(param "BACKUP0"\)\) \(subpath \(param "BACKUP1"\)\)\)/);
  assert.match(made.offline.at(-1), /BACKUP1/);
  // Outside disks: all of /Volumes is refused, whatever the disk is called, and nothing under it is allowed again.
  assert.match(made.wrap.at(-1), /\(deny file-read\* file-write\* [^\n]*\(subpath "\/Volumes"\)/);
  assert.doesNotMatch(made.wrap.at(-1), /\(allow [^\n]*Volumes/);
  assert.match(make({ OWNBUDDY_BACKUP_DIR: root }).error, /inside a private folder/);
});

test('a problem report notices a path into a backup, also with spaces in the names', () => {
  for (const [text, piece] of [
    ['see ~/Ownbuddy Backups/2026-12-26 14.05.00/files/notes/My Plan.md', '~/Ownbuddy Backups/2026-12-26 14.05.00/files/notes/My Plan.md'],
    ['in /Volumes/Disk/Ownbuddy Backups', '/Volumes/Disk/Ownbuddy Backups'],
    ['Ownbuddy Backups/2026-12-26 14.05.00/files/a.md', 'Ownbuddy Backups/2026-12-26 14.05.00/files/a.md'],
    ['file:%20 C:\\Users\\sam\\Ownbuddy Backups\\x', 'C:\\Users\\sam\\Ownbuddy Backups\\x'],
  ]) assert.deepEqual(findPrivate(text), [['path to your backups', piece]], text);
  for (const fine of ['The Ownbuddy Backups folder is gone.', 'Ownbuddy Backups is not a normal folder.']) assert.deepEqual(findPrivate(fine), [], fine);
});

test('the Home line comes after a weekly backup that did not work and goes when one works', async (t) => {
  const box = makeTemp();
  t.after(box.cleanup);
  backupDir(t, join(box.base, 'place'));
  const app = await startApp({ dataDir: box.dataDir, rootDir: box.rootDir });
  t.after(() => app.close());
  const line = /<p class="warning update-line" role="status">Your weekly backup did not work\. <a href="\/settings\/backups">See why<\/a><\/p>/;
  const home = async () => (await get(app.port, '/')).body;
  assert.doesNotMatch(await home(), line);
  recordBackup(box.dataDir, { by: 'weekly', result: { ok: false, code: 'full' } });
  assert.match(await home(), line);
  recordBackup(box.dataDir, { by: 'hand', result: { ok: true, complete: true, name: '2026-12-26 14.05.00', files: 1, bytes: 1 }, place: 'p' });
  assert.doesNotMatch(await home(), line);
});

const TOKEN = 'e'.repeat(64);
const post = (port, path) => new Promise((done, fail) => {
  const b = `csrf=${TOKEN}`;
  const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
    'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': b.length } }, (res) => { res.resume(); res.on('end', () => done(res.headers.location)); });
  req.on('error', fail);
  req.end(b);
});
const everyFile = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);

test('no file, folder or place name leaks from a backup that works or one that does not', async (t) => {
  computerClock(t); // the press and the backup program are compared
  const f = makeFakeRoot();
  const data = join(f.root, 'made-up-data');
  writeFiles(data, { 'notes/MARKERfolder/MARKERfile.md': 'MARKERtext', 'reminders.md': 'x' });
  const beside = temp(t);
  const place = join(beside, 'MARKERplace');
  backupDir(t, place);
  const said = [];
  for (const name of ['log', 'warn', 'error', 'info']) t.mock.method(console, name, (...a) => said.push(format(...a)));
  const app = await startApp({ csrfToken: TOKEN, dataDir: data, rootDir: f.root });
  t.after(() => app.close());

  const run = async () => {
    const to = await post(app.port, '/career/do/backup-now');
    for (const end = Date.now() + 30000; Date.now() < end;) {
      const body = (await get(app.port, to.split('#')[0])).body;
      if (!body.includes('Backing up.')) return body;
    }
    throw new Error('the backup did not end');
  };
  const pages = async () => {
    for (const path of ['/', '/settings', '/tasks', '/career/runs', '/career/actions', '/settings/backups']) said.push((await get(app.port, path)).body);
    for (const file of everyFile(join(data, 'ui-state'))) if (!file.endsWith('care.json')) said.push(file, readFileSync(file, 'utf8')); // care.json keeps the place, and stays here
  };
  assert.match(await run(), /Backup done\./);
  await pages();
  assert.equal(readCare(data).lastResult.ok, true);

  rmSync(place, { recursive: true });
  writeFileSync(place, 'in the way');
  assert.match(await run(), /not a normal folder/);
  await pages();
  assert.equal(readCare(data).lastResult.code, 'file');
  assert.equal(said.join('\n').includes('MARKER'), false);
});

const refused = (path) => SECRET_FILES.some((glob) => {
  const parts = path.split('/');
  const wanted = glob.split('/');
  // a leading dot is not matched by "*" here, as it is for the AI
  const hit = (name, pattern) => matchesGlob(name, pattern) || (name.startsWith('.') && pattern.startsWith('*') && matchesGlob(name.slice(1), pattern));
  return wanted.length === 1 ? hit(parts.at(-1), glob) : parts.slice(0, -1).some((part) => hit(part, wanted[0]));
});

test('the names a backup leaves out as secret and the names refused to the AI are the same list', () => {
  const samples = [
    ...SECRET_NAMES,
    ...SECRET_FOLDERS.map((f) => `${f}/made-up`),
    ...SECRET_ENDINGS.map((e) => (['opvault', 'agilekeychain'].includes(e) ? `k.${e}/made-up` : `k.${e}`)),
    ...SECRET_SHAPES.flatMap(([start, types, more]) => types.flatMap((type) => [`${start}.${type}`, ...(more ? [`${start}-made-up (1).${type}`] : [])])),
    '.env', '.envrc', 'prod.env', 'chrome passwords.csv', 'a.key', 'a.pem',
    'auth copy.json', 'token copy 2.json', 'token (1).json', 'secrets 2.yaml', 'wallet copy.dat', '.git-credentials (1)', 'id_rsa 2', // the names Finder and browsers give a copy
  ];
  for (const name of samples) {
    const [first, ...rest] = name.split('/');
    for (const end of ['', '~', '.bak', '-old']) {
      const path = [first + end, ...rest].join('/');
      assert.ok(refused(path), `refused to the AI: ${path}`);
      assert.equal(kindOf(path, { head: Buffer.from('made up') }), 'keep', `left out of a backup: ${path}`);
    }
  }
  // and the other way round: one file for each pattern the AI is refused
  for (const glob of SECRET_FILES) {
    const name = glob.replace('/**', '/made-up').replace(' *', ' copy').replace(/^\*(?=\.)/, 'k').replace(/(?<=[-_. ])\*/, 'old').replaceAll('*', '');
    assert.equal(kindOf(name, { head: Buffer.from('made up') }), 'keep', `${glob}: ${name}`);
  }
});

test('a problem report notices a file of a backup wherever the backup lies, whatever the capitals', () => {
  for (const [text, piece] of [
    ['cp /mnt/x/My Copies/2026-12-26 14.05.00/files/notes/My Plan "v2".md', '/mnt/x/My Copies/2026-12-26 14.05.00/files/notes/My Plan "v2".md'],
    ['see 2026-12-26 14.05.00 2/files/career/Made Up Name.md', '2026-12-26 14.05.00 2/files/career/Made Up Name.md'],
    ['~/ownbuddy backups/x y.md', '~/ownbuddy backups/x y.md'],
    ['OWNBUDDY BACKUPS/made up.md', 'OWNBUDDY BACKUPS/made up.md'],
  ]) assert.deepEqual(findPrivate(text), [['path to your backups', piece]], text);
});
