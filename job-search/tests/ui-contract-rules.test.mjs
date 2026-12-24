// tests/ui-contract-rules.test.mjs: ui-read rules and ui-write rules-set on made-up data in a temp folder.
// Run:  node --test tests/ui-contract-rules.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let data;
let career;

function run(script, args, input) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args, '--json'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, input: input ?? '',
    env: { PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: data, NO_COLOR: '1', JOB_SEARCH_DATA_DIR: career, OWNBUDDY_DATA_DIR: data },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not json */ }
  return { status: r.status, json };
}
const read = () => run('ui-read.mjs', ['rules']);
const save = (text, expectHash, extra = []) => run('ui-write.mjs', ['rules-set', ...extra], JSON.stringify({ text, expectHash }));
const file = () => join(career, 'modes', '_custom.md');
const hashNow = () => read().json.hash;

before(() => {
  data = realpathSync(mkdtempSync(join(tmpdir(), 'co-ui-rules-')));
  career = join(data, 'career');
  mkdirSync(join(career, 'modes'), { recursive: true });
  mkdirSync(join(data, 'ui-state'));
});
after(() => rmSync(data, { recursive: true, force: true }));

test('a new user has no file: the read says so, and a first rule can be saved', () => {
  const r = read();
  assert.equal(r.json.ok, true);
  assert.equal(r.json.exists, false);
  assert.equal(r.json.text, '');
  const w = save('Never write a cover letter longer than one page.\n', r.json.hash);
  assert.equal(w.json.ok, true);
  assert.equal(w.json.changed, true);
  assert.equal(readFileSync(file(), 'utf8'), 'Never write a cover letter longer than one page.\n');
  assert.equal(existsSync(`${file()}.bak`), false);
});

test('the read shows the file exactly, and a save changes only what was changed, byte for byte', () => {
  const odd = '  Rule one  \n\n\tRule <two> & "three"\n\n\nlast line without newline';
  writeFileSync(file(), odd);
  const r = read();
  assert.equal(r.json.text, odd);
  const next = odd.replace('Rule one', 'Rule 1');
  const w = save(next, r.json.hash);
  assert.equal(w.json.ok, true);
  assert.equal(readFileSync(file(), 'utf8'), next);
  assert.equal(readFileSync(`${file()}.bak`, 'utf8'), odd);
  assert.equal(existsSync(`${file()}.lock`), false);
});

test('saving the same text changes nothing; a dry run writes nothing', () => {
  const r = read();
  assert.equal(save(r.json.text, r.json.hash).json.changed, false);
  const d = save('A different rule.\n', r.json.hash, ['--dry-run']);
  assert.equal(d.json.ok, true);
  assert.equal(d.json.changed, true);
  assert.equal(read().json.text, r.json.text);
});

test('a save from an old page is refused with a plain reason and nothing is lost', () => {
  const oldHash = hashNow();
  writeFileSync(file(), 'Changed from the terminal.\n');
  const w = save('My edit from the old page.\n', oldHash);
  assert.equal(w.status, 1);
  assert.equal(w.json.ok, false);
  assert.match(w.json.error, /changed somewhere else/);
  assert.equal(readFileSync(file(), 'utf8'), 'Changed from the terminal.\n');
  assert.equal(save('x', oldHash, ['--dry-run']).json.ok, false);
});

test('a file that appeared after the page showed "no file" is not overwritten', () => {
  rmSync(file());
  const missingHash = read().json.hash;
  writeFileSync(file(), 'Appeared later.\n');
  assert.equal(save('New.\n', missingHash).json.ok, false);
  assert.equal(readFileSync(file(), 'utf8'), 'Appeared later.\n');
});

test('a file with Windows line ends keeps them', () => {
  writeFileSync(file(), 'one\r\ntwo\r\n');
  const r = read();
  assert.equal(r.json.text, 'one\r\ntwo\r\n');
  assert.equal(save('one\ntwo\nthree\n', r.json.hash).json.ok, true);
  assert.equal(readFileSync(file(), 'utf8'), 'one\r\ntwo\r\nthree\r\n');
});

test('too big, not text, or not a file: refused by the read and never overwritten', () => {
  const big = 'a'.repeat(101 * 1024);
  writeFileSync(file(), big);
  assert.equal(read().json.ok, false);
  const w = save('small\n', 'a'.repeat(64));
  assert.equal(w.json.ok, false);
  assert.equal(readFileSync(file(), 'utf8'), big);
  writeFileSync(file(), Buffer.from([0x61, 0xff, 0xfe, 0x62]));
  assert.equal(read().json.ok, false);
  assert.equal(save('small\n', 'a'.repeat(64)).json.ok, false);
  assert.deepEqual([...readFileSync(file())], [0x61, 0xff, 0xfe, 0x62]);
  rmSync(file());
  mkdirSync(file());
  assert.equal(read().json.ok, false);
  assert.equal(save('small\n', 'a'.repeat(64)).json.ok, false);
  rmSync(file(), { recursive: true });
});

test('bad input is refused: too big text, no hash, wrong types, not JSON', () => {
  const h = 'a'.repeat(64);
  assert.equal(save('a'.repeat(101 * 1024), h).json.ok, false);
  assert.equal(save('text', 'nothex').json.ok, false);
  assert.equal(run('ui-write.mjs', ['rules-set'], JSON.stringify({ text: 5, expectHash: h })).json.ok, false);
  assert.equal(run('ui-write.mjs', ['rules-set'], 'not json').json.ok, false);
  assert.equal(save('has a \u0000 null', h).json.ok, false);
});
