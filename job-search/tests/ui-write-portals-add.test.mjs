// ui-write portals-add: finds a public job board and adds one company. The board lookup is replaced by a made-up one
// (ctx.resolve), so no test uses the network. Made-up data in a temp folder only.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, cleanName } from '../lib/ui-write/portals-add.mjs';
import { loadYaml } from '../lib/yaml-document.mjs';

const PORTALS = ['# my comment', 'tracked_companies:', '  - name: Example Co', '    careers_url: https://boards.example.com/old', '    enabled: true', ''].join('\n');
let dir; let saved;
const board = (over = {}) => async (c) => ({ resolved: { name: c.name, vendor: 'recruitee', slug: 'made-up', careers_url: 'https://made-up.recruitee.com', jobCount: 12, ...over } });
const nothing = async () => ({ unresolved: { name: 'x', triedVendors: [], reason: 'none' } });
const file = () => join(dir, 'portals.yml');

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'portals-add-')));
  mkdirSync(join(dir, 'data'));
  writeFileSync(file(), PORTALS);
  saved = [process.env.JOB_SEARCH_PORTALS, process.env.JOB_SEARCH_BLACKLIST];
  process.env.JOB_SEARCH_PORTALS = file();
  process.env.JOB_SEARCH_BLACKLIST = join(dir, 'data', 'blacklist.md');
});
afterEach(() => {
  for (const [i, k] of ['JOB_SEARCH_PORTALS', 'JOB_SEARCH_BLACKLIST'].entries()) { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; }
  rmSync(dir, { recursive: true, force: true });
});
const go = (name, extra = {}) => run({ args: ['--name', name], resolve: board(), ...extra });

test('dry run reports the board and writes nothing', async () => {
  const r = await go('Made Up Inc', { dryRun: true });
  assert.equal(r.added, 0);
  assert.equal(r.vendor, 'recruitee');
  assert.equal(r.board, 'https://made-up.recruitee.com');
  assert.equal(r.sentence, 'Made Up Inc has a job board on recruitee with 12 open jobs: https://made-up.recruitee.com.');
  assert.equal(readFileSync(file(), 'utf8'), PORTALS);
  assert.equal(existsSync(`${file()}.bak`), false);
});

test('dry run of a small board says to check it', async () => {
  const r = await go('Made Up Inc', { dryRun: true, resolve: board({ jobCount: 1 }) });
  assert.equal(r.smallBoard, true);
  assert.match(r.sentence, /1 open job: .* Few jobs: check it is really their board\.$/);
});

test('a real write appends one entry, keeps the comment and a .bak', async () => {
  const r = await go('Made Up Inc');
  assert.equal(r.added, 1);
  assert.equal(r.sentence, 'Added Made Up Inc to your company list with the job board https://made-up.recruitee.com.');
  assert.equal(readFileSync(`${file()}.bak`, 'utf8'), PORTALS);
  const text = readFileSync(file(), 'utf8');
  assert.match(text, /^# my comment/);
  const list = loadYaml(text).tracked_companies;
  assert.deepEqual(list.map((c) => c.name), ['Example Co', 'Made Up Inc']);
  assert.equal(list[1].careers_url, 'https://made-up.recruitee.com');
  assert.equal((await go('made up inc')).added, 0); // second time: already there
});

test('a company already listed, by name or by board address, is skipped', async () => {
  const a = await go('example co');
  assert.deepEqual([a.added, a.skipped, a.sentence], [0, 1, 'example co is already in your company list.']);
  const b = await go('Other Name', { resolve: board({ careers_url: 'https://boards.example.com/old/' }) });
  assert.equal(b.skipped, 1);
  assert.equal(readFileSync(file(), 'utf8'), PORTALS);
});

test('a company on the do-not-apply list is never added and never looked up', async () => {
  writeFileSync(join(dir, 'data', 'blacklist.md'), '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Blocked Co | 2026-01-01 | company | made-up reason |\n');
  let looked = false;
  const r = await go('Blocked Co', { resolve: async () => { looked = true; return board()({ name: 'x' }); } });
  assert.equal(r.skipped, 1);
  assert.match(r.sentence, /do-not-apply list/);
  assert.equal(looked, false);
  assert.equal(readFileSync(file(), 'utf8'), PORTALS);
});

test('no public board: nothing is added', async () => {
  const r = await go('Pitch', { resolve: nothing });
  assert.equal(r.added, 0);
  assert.equal(r.board, null);
  assert.equal(r.sentence, 'No public job board was found for Pitch, so it was not added.');
  assert.equal(readFileSync(file(), 'utf8'), PORTALS);
});

test('bad names are refused', async () => {
  for (const n of ['', '-start', 'a/b', 'a;b', 'x'.repeat(81), 'a\nb', '<b>']) assert.equal((await go(n)).ok, false, JSON.stringify(n));
  assert.equal((await run({ args: [], resolve: board() })).ok, false);
  assert.equal(cleanName("Tom & Jerry's Co. - Ltd"), "Tom & Jerry's Co. - Ltd");
});

test('a board check that takes too long adds nothing and says so', async () => {
  const r = await go('Made Up Inc', { resolve: () => new Promise(() => {}), budgetMs: 20 });
  assert.equal(r.added, 0);
  assert.equal(r.skipped, 1);
  assert.match(r.sentence, /took too long, so nothing was added/);
});

test('no public board says so, so the app can ask for the careers page', async () => {
  const r = await go('Nowhere Co', { dryRun: true, resolve: nothing });
  assert.deepEqual([r.skipped, r.noBoard, r.sentence], [1, true, 'No public job board was found for Nowhere Co, so it was not added.']);
});

test('a typed careers page is written as it is and never looked up', async () => {
  let looked = false;
  const typed = (extra = {}) => run({ args: ['--name', 'Nowhere Co', '--to', 'https://careers.example.com/jobs'], resolve: async () => { looked = true; return nothing(); }, ...extra });
  assert.equal((await typed({ dryRun: true })).skipped, 0);
  assert.equal(readFileSync(file(), 'utf8'), PORTALS);
  assert.equal((await typed()).added, 1);
  assert.equal(looked, false);
  assert.equal(loadYaml(readFileSync(file(), 'utf8')).tracked_companies[1].careers_url, 'https://careers.example.com/jobs');
  assert.equal((await typed()).skipped, 1);
  assert.equal((await run({ args: ['--name', 'Plain Co', '--to', 'http://careers.example.com'] })).ok, false);
});

test('a company name in any script is written and read back the same', async () => {
  for (const name of ['Müller Beispiel', 'Zoë GmbH', 'شركة مثال']) {
    const r = await run({ args: ['--name', name, '--to', `https://careers${name.length}.example.com/x`], resolve: nothing });
    assert.equal(r.added, 1, name);
    assert.ok(loadYaml(readFileSync(file(), 'utf8')).tracked_companies.some((c) => c.name === name), name);
  }
});
