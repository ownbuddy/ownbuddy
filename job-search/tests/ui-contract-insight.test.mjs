// tests/ui-contract-insight.test.mjs — the commands the Insight, Portals and Follow-ups parts of the web UI run:
// ui-read portals, ui-write portals-filters and portals-set-url, followup-log remove.
// Made-up data in a temp folder only. Run:  node --test tests/ui-contract-insight.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let dir;

function run(script, args) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 20000,
    env: { PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: dir, LANG: 'en_US.UTF-8', NO_COLOR: '1', JOB_SEARCH_DATA_DIR: dir, OWNBUDDY_DATA_DIR: dir },
  });
}
const json = (r) => JSON.parse(r.stdout);

const PORTALS = [
  '# my comment', 'title_filter:', '  positive:', '    - "AI"', '  negative:', '    - "intern"',
  'tracked_companies:', '  - name: Example Co', '    careers_url: https://boards.example.com/old', '    enabled: true',
  '  # - name: Hidden Co', '  - name: Other Co', '    careers_url: https://example.org/jobs', '    enabled: false', '',
].join('\n');
const FOLLOWUPS = [
  '# Follow-ups', '', '| num | appNum | date | company | role | channel | contact | notes |', '|---|---|---|---|---|---|---|---|',
  '| 1 | 4 | 2026-12-01 | Example Co | Dev | Email | | first |', '| 2 | 4 | 2026-12-05 | Example Co | Dev | Phone | | second |', '',
  '- next #4 2027-01-01 (set 2026-12-05)', '',
].join('\n');

before(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ui-contract-insight-')));
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'ui-state'), { recursive: true });
  writeFileSync(join(dir, 'portals.yml'), PORTALS);
  writeFileSync(join(dir, 'data', 'follow-ups.md'), FOLLOWUPS);
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('ui-read portals lists companies and filters, enabled ones first', () => {
  const r = run('ui-read.mjs', ['portals', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const j = json(r);
  assert.equal(j.ok, true);
  assert.equal(j.configured, true);
  assert.deepEqual(j.companies.map((c) => [c.name, c.enabled, c.host]), [['Example Co', true, 'boards.example.com'], ['Other Co', false, 'example.org']]);
  assert.deepEqual(j.filters.positive, ['AI']);
  assert.deepEqual(j.filters.blockHard, []);
});

test('portals-filters: dry run writes nothing; a write keeps comments and makes a .bak', () => {
  const to = JSON.stringify({ positive: ['Data', 'AI'], blockHard: ['Mars'] });
  const dry = run('ui-write.mjs', ['portals-filters', '--to', to, '--dry-run', '--json']);
  assert.equal(json(dry).changed, false);
  assert.equal(readFileSync(join(dir, 'portals.yml'), 'utf8'), PORTALS);
  const r = run('ui-write.mjs', ['portals-filters', '--to', to, '--json']);
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(join(dir, 'portals.yml'), 'utf8');
  assert.match(text, /# my comment/);
  assert.match(text, /# - name: Hidden Co/);
  assert.match(text, /- "Data"/);
  assert.match(text, /block_hard:\n    - "Mars"/);
  assert.equal(readFileSync(join(dir, 'portals.yml.bak'), 'utf8'), PORTALS);
  assert.equal(existsSync(join(dir, 'portals.yml.lock')), false);
  assert.equal(json(run('ui-read.mjs', ['portals', '--json'])).filters.positive.length, 2);
});

test('portals-filters refuses bad input', () => {
  for (const to of ['not json', '[]', '{}', JSON.stringify({ positive: 'x' }), JSON.stringify({ positive: ['a\nb'] })]) {
    const r = run('ui-write.mjs', ['portals-filters', '--to', to, '--json']);
    assert.equal(r.status, 1, to);
    assert.equal(json(r).ok, false);
  }
});

test('portals-set-url changes one company address only', () => {
  const r = run('ui-write.mjs', ['portals-set-url', '--name', 'Example Co', '--to', 'https://example.com/careers', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const text = readFileSync(join(dir, 'portals.yml'), 'utf8');
  assert.match(text, /careers_url: "https:\/\/example\.com\/careers"/);
  assert.match(text, /careers_url: https:\/\/example\.org\/jobs/);
});

test('portals-set-url refuses an unknown company, a plain http address and a script address', () => {
  assert.equal(run('ui-write.mjs', ['portals-set-url', '--name', 'Nobody', '--to', 'https://example.com', '--json']).status, 1);
  assert.equal(run('ui-write.mjs', ['portals-set-url', '--name', 'Example Co', '--to', 'http://example.com', '--json']).status, 1);
  assert.equal(run('ui-write.mjs', ['portals-set-url', '--name', 'Example Co', '--to', 'javascript:alert(1)', '--json']).status, 1);
});

test('portals-add refuses a bad or already listed name before any lookup', () => {
  for (const n of ['-bad', 'a;b', 'Example Co']) {
    const r = run('ui-write.mjs', ['portals-add', '--name', n, '--dry-run', '--json']);
    assert.equal(json(r).added ?? 0, 0, n);
  }
  assert.equal(run('ui-write.mjs', ['portals-add', '--name', '-bad', '--json']).status, 1);
  assert.equal(readFileSync(join(dir, 'portals.yml'), 'utf8').includes('Example Co'), true);
});

test('followup-log remove drops one logged row, keeps the rest and a .bak', () => {
  const file = join(dir, 'data', 'follow-ups.md');
  const dry = run('followup-log.mjs', ['remove', '2', '--dry-run', '--json']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(readFileSync(file, 'utf8'), FOLLOWUPS);
  const r = run('followup-log.mjs', ['remove', '2', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([json(r).ok, json(r).command, json(r).num], [true, 'remove', 2]);
  assert.equal(readFileSync(file, 'utf8'), FOLLOWUPS.replace('| 2 | 4 | 2026-12-05 | Example Co | Dev | Phone | | second |\n', ''));
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), FOLLOWUPS);
  assert.equal(run('followup-log.mjs', ['remove', '2', '--json']).status, 2); // already gone
  assert.equal(run('followup-log.mjs', ['remove', '2', '--to', '2027-01-01', '--json']).status, 1);
});

test('followup-log planRemove only touches the follow-ups table (appNum and date headers), never another table', async () => {
  const { planRemove } = await import('../followup-log.mjs');
  const text = [
    '# Follow-ups', '',
    '| # | Company | Notes |', '|---|---|---|', '| 2 | Other table | keep me |', '',
    '| num | appNum | date | company | role | channel | contact | notes |', '|---|---|---|---|---|---|---|---|',
    '| 1 | 5 | 2026-12-01 | A Co | Dev | Email | | |', '| 2 | 6 | 2026-12-02 | B Co | Dev | Email | | |', '',
    '| num | something | else |', '|---|---|---|', '| 2 | not a follow-up | x |', '',
  ].join('\n');
  const out = planRemove(text, 2);
  assert.ok(out.includes('| 2 | Other table | keep me |'));
  assert.ok(out.includes('| 2 | not a follow-up | x |'));
  assert.ok(!out.includes('B Co'));
  assert.ok(out.includes('A Co'));
  assert.equal(planRemove(text, 9), null);
  assert.equal(planRemove('| 2 | Other table | keep me |\n', 2), null); // no follow-ups table at all
});
