// tests/employers-list.test.mjs: the founder's own employer list
// (lib/employers-list.mjs) and the board URL reader it uses
// (lib/board-url-parse.mjs). Made-up data only.
//
// Run:  node --test tests/employers-list.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMPLOYERS_FILE, WHERE_VALUES, employerIdentities, employerSlugs, employersPath, loadEmployers, parseEmployers, sortEmployers } from '../lib/employers-list.mjs';
import { parseBoardUrl } from '../lib/board-url-parse.mjs';
import { USER_PATHS } from '../lib/user-layer-paths.mjs';

const entry = (over = {}) => ({ name: 'Acme GmbH', careers_url: 'https://jobs.lever.co/acme', where: 'berlin', ...over });
const yml = (...entries) => `employers:\n${entries.map((e) => `  - ${Object.entries(e).map(([k, v]) => `${k}: ${v}`).join('\n    ')}`).join('\n')}\n`;

test('the template parses with no problems, one Berlin and one remote entry', () => {
  const text = readFileSync(fileURLToPath(new URL('../config/employers.example.yml', import.meta.url)), 'utf8');
  const { employers, problems } = parseEmployers(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(employers.map((e) => e.where), ['berlin', 'germany-remote']);
});

test('where is Berlin or remote Germany only; a company elsewhere is refused', () => {
  assert.deepEqual([...WHERE_VALUES], ['berlin', 'germany-remote']);
  const { employers, problems } = parseEmployers(yml(entry({ where: 'london' })));
  assert.equal(employers.length, 0);
  assert.match(problems[0], /where must be one of: berlin, germany-remote/);
});

test('the board is read from the address; a posting link gives the same board', () => {
  const { employers } = parseEmployers(yml(entry({ careers_url: 'https://jobs.lever.co/acme/1234-abcd' })));
  assert.equal(employers[0].careers_url, 'https://jobs.lever.co/acme');
  assert.equal(employers[0].ats, 'lever');
  assert.equal(employers[0].board, 'acme');
});

test('bad entries are reported with their position and the good ones are kept', () => {
  const { employers, problems } = parseEmployers(yml(
    entry(),
    entry({ name: 'Bad URL AG', careers_url: 'https://example.org/jobs' }),
    entry({ name: 'Same Board', careers_url: 'https://jobs.lever.co/acme/9' }),
    entry({ name: 'Odd Key', careers_url: 'https://jobs.lever.co/oddkey', size: 5 }),
    entry({ name: '', careers_url: 'https://jobs.lever.co/noname' }),
  ));
  assert.deepEqual(employers.map((e) => e.name), ['Acme GmbH', 'Odd Key']);
  assert.equal(problems.length, 4);
  assert.match(problems.join('\n'), /employers\[2\].*careers_url/);
  assert.match(problems.join('\n'), /employers\[3\].*same board/);
  assert.match(problems.join('\n'), /unknown key "size"/);
});

test('a file that is not a list, or not YAML, gives a problem and no employers', () => {
  assert.match(parseEmployers('hello: 1\n').problems[0], /top-level "employers:"/);
  assert.match(parseEmployers('employers: [\n').problems[0], /not valid YAML/);
  assert.deepEqual(parseEmployers('').problems, []);
  assert.deepEqual(parseEmployers('# only comments\n').problems, []);
});

test('a missing employers.yml is an empty list, not an error', () => {
  const dir = mkdtempSync(join(tmpdir(), 'emp-list-'));
  try {
    const r = loadEmployers(employersPath(dir));
    assert.deepEqual(r, { employers: [], problems: [], exists: false });
    assert.equal(employersPath(dir), join(dir, EMPLOYERS_FILE));
    writeFileSync(employersPath(dir), yml(entry()));
    const again = loadEmployers(employersPath(dir));
    assert.equal(again.exists, true);
    assert.equal(again.employers.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('identities, company keys and the sort order (Berlin first)', () => {
  const { employers } = parseEmployers(yml(
    entry({ name: 'Zeta', careers_url: 'https://jobs.lever.co/zeta', where: 'germany-remote' }),
    entry({ name: 'Beta', careers_url: 'https://jobs.ashbyhq.com/beta-co' }),
    entry({ name: 'Alpha', careers_url: 'https://job-boards.greenhouse.io/alpha' }),
  ));
  assert.ok(employerIdentities(employers).has('https://jobs.lever.co/zeta'));
  assert.deepEqual([...employerSlugs(employers).get('betaco')], ['ashby']);
  assert.deepEqual(sortEmployers(employers).map((e) => e.name), ['Alpha', 'Beta', 'Zeta']);
});

test('employers.yml is a user-layer file', () => {
  assert.ok(USER_PATHS.includes('employers.yml'));
});

test('parseBoardUrl reads boards, refuses non-boards and placeholders', () => {
  assert.equal(parseBoardUrl('boards.greenhouse.io/acme/jobs/1').careers_url, 'https://job-boards.greenhouse.io/acme');
  assert.equal(parseBoardUrl('https://acme.wd3.myworkdayjobs.com/en-US/Careers/job/x').board, 'acme/wd3/Careers');
  assert.ok('error' in parseBoardUrl('https://example.org/jobs'));
  assert.ok('error' in parseBoardUrl('https://jobs.lever.co/embed'));
  assert.ok('error' in parseBoardUrl(''));
});
