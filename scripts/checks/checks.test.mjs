// Tests for the ownbuddy commit and push check rules. Run: node --test 'scripts/checks/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockedPath, buildPrivate, foreignRepos, hasOldName, newFailures, parseAllowlist, parseFailureSummary, parseKnownFailures, parseResults, scanLine, validIban } from './rules.mjs';
import { scanDiff, scanPaths } from './scan.mjs';
import { scanCommits, scanWords } from './gates.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

test('personal data paths are blocked', () => {
  for (const p of [
    'reminders.md',
    'letters/data/originals/2026-12-01-finanzamt.md',
    'expenses/data/transactions.csv',
    'people/data/people.md',
    'job-search/learning/index.md',
    'job-search/learning/questions/ai-agents.md',
    'job-search/cv.md',
    'job-search/cv.md.bak-2026-11-27',
    'job-search/config/profile.yml',
    'job-search/modes/_profile.md',
    'job-search/data/applications.md',
    'job-search/reports/001-acme.md',
    'job-search/output/cv.pdf',
    'job-search/interview-prep/acme.md',
    'job-search/documents/old-cv.docx',
    'job-search/batch/tracker-additions/merged/001-acme.tsv',
    'job-search/.job-search-data',
    'job-search/.env',
    '.env.local',
    'deploy/server.pem',
    'life-ops-data/reminders.md',
    'ownbuddy-data/reminders.md',
    'notes/data/idea.md',
    'data/x.md',
    'data/career/cv.md',
    'job-search/.claude/skills/acme-case/SKILL.md',
    'notes/scan-of-letter.pdf',
    'job-search/web/public/contract.docx',
    'IMG_0001.HEIC',
  ]) assert.ok(blockedPath(p), `should block ${p}`);
});

test('code, templates and scaffolding are allowed', () => {
  for (const p of [
    'CLAUDE.md',
    'letters/README.md',
    'expenses/categories.yml',
    'job-search/learning/README.md',
    'job-search/modes/_profile.template.md',
    'job-search/config/profile.example.yml',
    'job-search/data/.gitkeep',
    'job-search/interview-prep/sessions/README.md',
    'job-search/documents/README.md',
    'job-search/test-all.mjs',
    '.env.example',
    'job-search/batch/batch-runner.sh',
    'job-search/.claude/skills/job-search/SKILL.md',
    'job-search/tests/cv-visual/__screenshots__/a.png',
  ]) assert.equal(blockedPath(p), null, `should allow ${p}`);
});

test('scanPaths returns only blocked paths', () => {
  assert.deepEqual(scanPaths(['README.md', 'reminders.md']).map((x) => x.path), ['reminders.md']);
});

const priv = buildPrivate({
  emails: ['jane.founder@mailbox.org'],
  phones: ['+49-151-2345-6789'],
  linkedin: 'linkedin.com/in/jane-founder',
  extra: ['# comment', 'Musterstrasse 12'],
});

test('the founder\'s own details are caught and never echoed', () => {
  const hits = scanLine('Contact: Jane.Founder@mailbox.org', { priv });
  assert.ok(hits.some((h) => h.kind === 'private'));
  assert.ok(hits.every((h) => !String(h.value).includes('mailbox')));
  assert.ok(scanLine('call 0151 23456789', { priv }).some((h) => h.label === 'your phone number'));
  assert.ok(scanLine('see https://www.linkedin.com/in/jane-founder/', { priv }).some((h) => h.kind === 'private'));
  assert.ok(scanLine('lives at musterstrasse 12', { priv }).some((h) => h.kind === 'private'));
  assert.equal(scanLine('# comment', { priv }).filter((h) => h.kind === 'private').length, 0);
});

test('secrets are caught', () => {
  assert.ok(scanLine('key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345"').some((h) => h.kind === 'secret'));
  assert.ok(scanLine('ghp_abcdefghijklmnopqrstuvwxyz0123456789').some((h) => h.kind === 'secret'));
  assert.ok(scanLine('AKIAABCDEFGHIJKLMNOP').some((h) => h.kind === 'secret'));
  assert.ok(scanLine('-----BEGIN OPENSSH PRIVATE KEY-----').some((h) => h.kind === 'secret'));
});

test('IBAN needs a valid checksum', () => {
  assert.ok(validIban('DE89 3704 0044 0532 0130 00'));
  assert.ok(!validIban('DE00 3704 0044 0532 0130 00'));
  assert.ok(scanLine('IBAN DE89370400440532013000').some((h) => h.label.startsWith('an IBAN')));
  assert.equal(scanLine('ID AB12CDEF3456GHIJ').length, 0);
});

test('emails: example domains pass, real looking ones are flagged unless allowlisted', () => {
  assert.equal(scanLine('to: jane@example.com, bob@acme.example, x@foo.test').length, 0);
  assert.equal(scanLine('12345+someone@users.noreply.github.com').length, 0);
  assert.ok(scanLine('recruiter@bigcorp.de').some((h) => h.label === 'an email address'));
  assert.equal(scanLine('recruiter@bigcorp.de', { allow: new Set(['recruiter@bigcorp.de']) }).length, 0);
});

test('international phone numbers are flagged unless allowlisted', () => {
  assert.ok(scanLine('Tel +49 30 1234 5678').some((h) => h.label === 'a phone number'));
  assert.equal(scanLine('Tel +49 30 1234 5678', { allow: new Set(['+49 30 1234 5678']) }).length, 0);
  assert.equal(scanLine('version 1.2.3, total +5').length, 0);
});

test('scanDiff reports file and line of added lines only', () => {
  const diff = [
    'diff --git a/notes.md b/notes.md',
    '--- a/notes.md',
    '+++ b/notes.md',
    '@@ -0,0 +10,2 @@',
    '+hello',
    '+mail me: someone@realmail.de',
    '-old@realmail.de',
  ].join('\n');
  const f = scanDiff(diff, { priv: buildPrivate(), allow: new Set() });
  assert.equal(f.length, 1);
  assert.equal(f[0].file, 'notes.md');
  assert.equal(f[0].line, 11);
});

test('parseAllowlist skips comments and blanks', () => {
  assert.deepEqual([...parseAllowlist('# x\n\na@b.com\n  \n+1 555 0100\n')], ['a@b.com', '+1 555 0100']);
});

test('failure summary is parsed into places and counts', () => {
  const log = [
    '  \u274c something',
    '\u2500\u2500 What failed (5 in 3 places), and how to rerun just that \u2500\u2500',
    '  \u2022 test-all.mjs',
    '      seed crashed',
    '      gap found',
    '      \u2026 and 2 more in this file (see the log above)',
    '      rerun: node test-all.mjs',
    '  \u2022 tests/a.test.mjs',
    '      tests/a.test.mjs \u2014 node:test suite failed (exit 1)',
    '      rerun: node test-all.mjs --only a.test.mjs',
    '',
    '==================================================',
    '\ud83d\udcca Results: 10 passed, 5 failed, 0 warnings',
  ].join('\n');
  const s = parseFailureSummary(log);
  assert.equal(s.total, 5);
  assert.deepEqual([...s.places], [['test-all.mjs', 4], ['tests/a.test.mjs', 1]]);
  assert.deepEqual(parseResults(log), { passed: 10, failed: 5, suiteFailed: false });
  assert.equal(parseFailureSummary('no summary here'), null);
});

test('only new places or higher counts count as new failures', () => {
  const known = parseKnownFailures('# x\n4\ttest-all.mjs\n1\ttests/a.test.mjs\n');
  assert.deepEqual(newFailures(new Map([['test-all.mjs', 4], ['tests/a.test.mjs', 1]]), known), []);
  assert.deepEqual(newFailures(new Map([['test-all.mjs', 3]]), known), []);
  assert.deepEqual(newFailures(new Map([['tests/b.test.mjs', 1]]), known), [{ place: 'tests/b.test.mjs', count: 1, was: 0 }]);
  assert.deepEqual(newFailures(new Map([['test-all.mjs', 5]]), known), [{ place: 'test-all.mjs', count: 5, was: 4 }]);
});

test('own phone in international form is reported once, hidden', () => {
  const hits = scanLine('Tel +49 151 2345 6789', { priv });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].value, '(hidden)');
});

test('review fixes: ++ lines, long lines, slash phones, IBAN edge cases', () => {
  const ctx = { priv: buildPrivate(), allow: new Set() };
  const diff = ['--- a/x.md', '+++ b/x.md', '@@ -0,0 +1,2 @@', '+++ mail jane.doe@realmail.de', '+' + 'x'.repeat(9000) + ' bob@realmail.de'].join('\n');
  const f = scanDiff(diff, ctx);
  assert.ok(f.some((h) => h.value === 'jane.doe@realmail.de' && h.line === 1));
  assert.ok(f.some((h) => h.value === 'bob@realmail.de' && h.line === 2));
  assert.ok(scanLine('Tel +49 30/1234567').some((h) => h.label === 'a phone number'));
  assert.ok(scanLine('IBAN AT61 1904 3002 3457 3201 2024 please').some((h) => h.label.startsWith('an IBAN')));
  assert.ok(scanLine('iban de89370400440532013000').some((h) => h.label.startsWith('an IBAN')));
});

test('failure summary: last recap wins, hidden places mark it incomplete', () => {
  const recap = (n, places, lines) => [`What failed (${n} in ${places} places)`, ...lines, '=====', `Results: 1 passed, ${n} failed`].join('\n');
  const log = recap(1, 1, ['  • tests/child.test.mjs', '      x']) + '\n' + recap(2, 2, ['  • tests/a.test.mjs', '      x', '  • tests/b.test.mjs', '      y']);
  const s = parseFailureSummary(log);
  assert.deepEqual([...s.places.keys()], ['tests/a.test.mjs', 'tests/b.test.mjs']);
  assert.equal(s.complete, true);
  assert.equal(parseFailureSummary(recap(3, 3, ['  • tests/a.test.mjs', '      x', '  … and 2 more files'])).complete, false);
  assert.equal(parseResults('Results: 5 passed, 0 failed — plus failures in a discovered node:test suite').suiteFailed, true);
  assert.throws(() => parseKnownFailures('no tab here'));
});

test('IBAN rule ignores hashes, base64 and placeholder numbers', () => {
  assert.ok(!validIban('af4912345678901234567831'));
  assert.ok(!validIban('fX65aBcD1234eFgH5678iJkL'));
  assert.ok(validIban('NL91 ABNA 0417 1643 00'));
  assert.equal(scanLine('call +00-0000000000').length, 0);
});

// Fences for the personal data folder inside the repo. Made-up files only, in temp repos.
import { fileURLToPath } from 'node:url';
import { testEnv } from './test-env.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('data/ paths are blocked, similar names are not', () => {
  assert.ok(blockedPath('data/x.md'));
  assert.ok(blockedPath('data/career/cv.md'));
  assert.equal(blockedPath('docs/data/notes.md'), null);
  assert.equal(blockedPath('database/schema.md'), null);
});

test('the real .gitignore ignores data/ (reads only .gitignore)', () => {
  const r = spawnSync('git', ['check-ignore', '-q', 'data/any-file.md'], { cwd: REPO, env: testEnv() });
  assert.equal(r.status, 0);
});

test('in a temp repo with the real .gitignore, git add -A skips data/ and a forced add is refused', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fence-'));
  const run = (args) => spawnSync('git', args, { cwd: tmp, encoding: 'utf8', env: testEnv() });
  try {
    run(['init', '-q', '-b', 'main']);
    copyFileSync(join(REPO, '.gitignore'), join(tmp, '.gitignore'));
    mkdirSync(join(tmp, 'data'));
    writeFileSync(join(tmp, 'data', 'secret.md'), 'made-up note\n');
    writeFileSync(join(tmp, 'plain.txt'), 'x\n');
    run(['add', '-A']);
    const staged = run(['diff', '--cached', '--name-only']).stdout.split('\n').filter(Boolean);
    assert.ok(staged.includes('plain.txt'));
    assert.deepEqual(staged.filter((p) => p.startsWith('data/')), []);
    run(['add', '-f', 'data/secret.md']);
    const forced = run(['diff', '--cached', '--name-only', '-z']).stdout.split('\0').filter(Boolean);
    assert.deepEqual(scanPaths(forced).map((x) => x.path), ['data/secret.md']);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// The name is put together here so that this file does not hold it either.
const OLD = ['care', 'er', '-', 'o', 'ps'].join('');
test('the earlier project name is stopped in a line, a path and any spelling, and is not repeated in the report', () => {
  for (const t of [OLD, OLD.toUpperCase(), OLD.replace('-', '_'), OLD.replace('-', ''), OLD.replace('-', ' '), `github.com/x/${OLD}.git`]) {
    assert.ok(hasOldName(t)); assert.ok(scanLine(`see ${t} here`).some((h) => h.kind === 'name' && h.value === '(hidden)'));
  }
  assert.ok(blockedPath(`docs/${OLD}-notes.md`));
  for (const t of ['career page', 'Career options', 'career operations', 'ownbuddy', 'DevOps career']) assert.equal(hasOldName(t), false, t);
});

test('a link to another GitHub repository is stopped in code and docs, not in tests or the notices', () => {
  const owners = new Set(['ownbuddy', 'shamoh19']);
  assert.deepEqual(foreignRepos('https://github.com/ownbuddy/ownbuddy and https://github.com/users/x', owners), []);
  assert.equal(foreignRepos('see https://github.com/Somebody/tool and https://raw.githubusercontent.com/other/x/main/a', owners).length, 2);
  const diff = (f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -0,0 +1 @@\n+https://github.com/somebody/tool\n`;
  const ctx = { priv: { literals: [], phoneTails: [] }, allow: new Set(), companies: [], owners };
  assert.equal(scanDiff(diff('docs/a.md'), ctx).filter((f) => f.kind === 'link').length, 1);
  for (const f of ['ui/test/a.test.mjs', 'THIRD-PARTY-NOTICES.md', 'job-search/tests/x.mjs']) assert.equal(scanDiff(diff(f), ctx).length, 0, f);
});

test('commit messages and author lines are scanned too; a bot sign-off is fine', () => {
  const root = mkdtempSync(join(tmpdir(), 'lo-scan-'));
  try {
    const ctx = { root, priv: buildPrivate({ emails: ['jane.founder@mailbox.org'] }), allow: new Set(), companies: [], owners: new Set() };
    const g = (args, email = 't@example.com') => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', `user.email=${email}`, ...args], { encoding: 'utf8' }).trim();
    g(['init', '-q', '-b', 'main']);
    const found = (message, email) => {
      writeFileSync(join(root, 'a.txt'), `${message.length} ${email ?? ''}`); g(['add', '-A']); g(['commit', '-q', '-m', message], email);
      const tip = g(['rev-parse', 'HEAD']);
      return scanCommits(ctx, { revs: ['-1', tip], logOpts: `-1 ${tip}`, label: 't' }).lines.join('\n');
    };
    assert.doesNotMatch(found('Bump a\n\nSigned-off-by: dependabot[bot] <jane.doe@realmail.de>'), /commit message/);
    assert.match(found(`Moved from ${OLD}`), /commit message:1 {2}the name of an earlier project: \(hidden\)/);
    assert.match(found('Nothing here', 'jane.founder@mailbox.org'), /commit author:1 {2}your email address: \(hidden\)/);
    assert.equal(scanWords(`Remove ${OLD}`, ctx).length, 1);
    assert.equal(scanWords('Bump x <jane.doe@realmail.de>', ctx).length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
