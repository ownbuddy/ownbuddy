// tests/ui-contract-setup.test.mjs — the setup commands of ui-read.mjs and ui-write.mjs on made-up data in a temp folder.
// Checks the JSON keys the UI depends on, the .bak copies, the dry run, and that an empty CV is refused.
//
// Run:  node --test tests/ui-contract-setup.test.mjs

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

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
  return { status: r.status, json, stderr: r.stderr };
}
const write = (cmd, obj, extra = []) => run('ui-write.mjs', [cmd, ...extra], typeof obj === 'string' ? obj : JSON.stringify(obj));
const read = (cmd, extra = []) => run('ui-read.mjs', [cmd, ...extra]);
const file = (rel) => join(career, rel);

before(() => {
  data = realpathSync(mkdtempSync(join(tmpdir(), 'co-ui-setup-')));
  career = join(data, 'career');
  mkdirSync(join(career, 'config'), { recursive: true });
  mkdirSync(join(career, 'modes'), { recursive: true });
  mkdirSync(join(data, 'ui-state'));
  writeFileSync(file('cv.md'), '# CV -- Example Person\n\n## Skills\n- Example skill\n');
  writeFileSync(file('config/profile.yml'), '# my profile\ncandidate:\n  full_name: "Example Person" # keep this comment\n  email: "person@example.com"\n');
});
after(() => rmSync(data, { recursive: true, force: true }));

test('cv-save refuses an empty CV and leaves cv.md alone', () => {
  const r = write('cv-save', '   \n');
  assert.equal(r.status, 1);
  assert.equal(r.json.ok, false);
  assert.match(readFileSync(file('cv.md'), 'utf8'), /Example skill/);
});

test('cv-save dry run changes nothing and shows before and after', () => {
  const r = write('cv-save', '# CV -- Example Person\n\n## Skills\n- New skill\n', ['--dry-run']);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.changed, true);
  assert.match(r.json.before, /Example skill/);
  assert.match(r.json.after, /New skill/);
  assert.equal(existsSync(file('cv.md.bak')), false);
});

test('cv-save writes, keeps a .bak with the old text, and reads --in inside the state folder', () => {
  writeFileSync(join(data, 'ui-state', 'cv.md'), '# CV -- Example Person\n\n## Skills\n- New skill\n');
  const r = write('cv-save', '', ['--in', join(data, 'ui-state', 'cv.md')]);
  assert.equal(r.json.ok, true);
  assert.match(readFileSync(file('cv.md'), 'utf8'), /New skill/);
  assert.match(readFileSync(file('cv.md.bak'), 'utf8'), /Example skill/);
  assert.equal(existsSync(file('cv.md.lock')), false);
});

test('profile-set changes only the given fields, keeps comments and writes a .bak', () => {
  const r = write('profile-set', { location: 'Example City', roles: ['Example Role'] });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.after.candidate.location, 'Example City');
  const text = readFileSync(file('config/profile.yml'), 'utf8');
  assert.match(text, /# keep this comment/);
  assert.match(text, /Example City/);
  assert.match(readFileSync(file('config/profile.yml.bak'), 'utf8'), /^# my profile/);
});

test('profile-set refuses bad input and a broken profile is never overwritten', () => {
  assert.equal(write('profile-set', { roles: 'x' }).status, 1);
  assert.equal(write('profile-set', {}).status, 1);
  const good = readFileSync(file('config/profile.yml'), 'utf8');
  writeFileSync(file('config/profile.yml'), 'a: [unclosed\n');
  const r = write('profile-set', { name: 'Someone' });
  assert.equal(r.json.ok, false);
  assert.equal(readFileSync(file('config/profile.yml'), 'utf8'), 'a: [unclosed\n');
  writeFileSync(file('config/profile.yml'), good);
});

test('ui-read profile hides pay unless asked', () => {
  const plain = read('profile');
  assert.equal(plain.json.name, 'Example Person');
  assert.equal(plain.json.pay, undefined);
  write('profile-set', { compMin: 50000, compMax: 60000, currency: 'EUR' });
  const withPay = read('profile', ['--name', 'pay']);
  assert.equal(withPay.json.pay.range, '50000-60000');
});

test('cadence-set and cadence-settings', () => {
  const r = write('cadence-set', { enabled: false, applied_first_days: '5' });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.after.follow_ups.enabled, false);
  const s = read('cadence-settings');
  assert.equal(s.json.enabled, false);
  assert.equal(s.json.overrides.applied_first_days, 5);
  assert.equal(typeof s.json.defaults.applied_first_days, 'number');
  assert.equal(write('cadence-set', { applied_first_days: -1 }).status, 1);
});

test('memory-add adds a fact once and memory lists it', () => {
  assert.equal(write('memory-add', { fact: '  Prefers   remote work  ' }).json.changed, true);
  assert.equal(write('memory-add', { fact: 'Prefers remote work' }).json.changed, false);
  assert.deepEqual(read('memory').json.facts, ['Prefers remote work']);
});

test('memory-add compares whole note lines without case: a shorter or longer fact is new, the same fact in other case is not', () => {
  assert.equal(write('memory-add', { fact: 'Prefers remote' }).json.changed, true); // a part of "Prefers remote work", but not the same line
  assert.equal(write('memory-add', { fact: 'PREFERS REMOTE WORK' }).json.changed, false);
  assert.equal(write('memory-add', { fact: 'Prefers remote work in Europe' }).json.changed, true);
  assert.deepEqual(read('memory').json.facts, ['Prefers remote work', 'Prefers remote', 'Prefers remote work in Europe']);
});

test('writeWithBackup reads the text under the lock: a function sees what is there now and the .bak is that text', async () => {
  const { writeWithBackup } = await import('../lib/ui-setup-common.mjs');
  const f = join(data, 'lockcheck.txt');
  writeFileSync(f, 'one');
  const seen = [];
  const w = writeWithBackup(f, (current) => { seen.push(current); writeFileSync(f, 'two'); return null; }); // nothing to change: no write, no .bak
  assert.equal(w.unchanged, true);
  assert.equal(readFileSync(f, 'utf8'), 'two');
  assert.equal(existsSync(`${f}.bak`), false);
  const w2 = writeWithBackup(f, (current) => `${current}+three`);
  assert.equal(w2.ok, true);
  assert.equal(w2.previous, 'two');
  assert.equal(readFileSync(f, 'utf8'), 'two+three');
  assert.equal(readFileSync(`${f}.bak`, 'utf8'), 'two');
  assert.equal(writeWithBackup(f, () => ({ error: 'nope' })).ok, false);
  assert.equal(readFileSync(f, 'utf8'), 'two+three');
  assert.equal(seen[0], 'one');
});

test('personalization-set fills one section from the template and personalization reports it', () => {
  const r = write('personalization-set', { exitNarrative: 'Example reason for moving on.' });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.deepEqual(r.json.sections, ['exitNarrative']);
  const s = read('personalization');
  assert.equal(s.json.sections.find((x) => x.id === 'exitNarrative').state, 'filled');
  assert.match(readFileSync(file('modes/_profile.md'), 'utf8'), /Example reason for moving on/);
  assert.equal(write('personalization-set', { nonsense: 1 }).status, 1);
});

test('profile-set writes the application fields into their blocks and keeps comments', () => {
  const r = write('profile-set', {
    phone: '+49 151 12345678', city: 'Example City', country: 'Exampleland', linkedin: 'https://www.linkedin.com/in/example/',
    github: 'https://github.com/example', portfolio: 'https://example.com', authorizedIn: ['Exampleland'], visaStatus: 'Citizen',
    needsSponsorship: false, noticePeriod: '3 months', earliestStart: '2027-02-01', compCurrent: '50000', workModes: ['remote', 'hybrid'],
    cities: ['Example City'], relocate: true, languages: ['English C2'], seniority: 'Senior', avoidIndustries: ['Example Industry'],
    heardAbout: 'Job board', drivingLicence: 'Yes, class B', travel: 'Up to 10 percent', eeoDefault: 'Prefer not to say', coverTone: 'Warm',
  });
  assert.equal(r.json.ok, true);
  const text = readFileSync(file('config/profile.yml'), 'utf8');
  assert.match(text, /# keep this comment/);
  const doc = yaml.load(text);
  assert.equal(doc.candidate.phone, '+49 151 12345678');
  assert.equal(doc.candidate.location, 'Example City, Exampleland');
  assert.deepEqual(doc.candidate.languages, ['English C2']);
  assert.equal(doc.candidate.portfolio_url, 'https://example.com');
  assert.deepEqual(doc.location.authorized_in, ['Exampleland']);
  assert.equal(doc.location.needs_sponsorship, false);
  assert.equal(doc.location.willing_to_relocate, true);
  assert.deepEqual(doc.location.work_modes, ['remote', 'hybrid']);
  assert.equal(doc.availability.earliest_start, '2027-02-01');
  assert.equal(doc.compensation.current, '50000');
  assert.equal(doc.target_roles.seniority, 'Senior');
  assert.deepEqual(doc.target_roles.avoid_industries, ['Example Industry']);
  assert.equal(doc.application_answers.eeo_default, 'Prefer not to say');
  assert.equal(doc.cover_letter.tone, 'Warm');
});

test('profile-set refuses wrong types and a bad date for the application fields', () => {
  for (const bad of [{ phone: 1 }, { languages: 'English' }, { workModes: [1] }, { needsSponsorship: 'no' }, { relocate: 1 }, { earliestStart: 'soon' }]) {
    const r = write('profile-set', bad);
    assert.equal(r.status, 1, JSON.stringify(bad));
    assert.equal(r.json.ok, false);
  }
});

test('ui-read profile --name apply returns the groups and lists the example values', () => {
  const r = read('profile', ['--name', 'apply']);
  assert.equal(r.json.ok, true);
  const a = r.json.apply;
  assert.equal(a.contact.phone, '+49 151 12345678');
  assert.equal(a.contact.city, 'Example City');
  assert.deepEqual(a.rights.authorized_in, ['Exampleland']);
  assert.equal(a.rights.needs_sponsorship, false);
  assert.equal(a.where.willing_to_relocate, true);
  assert.deepEqual(a.languages, ['English C2']);
  assert.deepEqual(a.targets.roles, ['Example Role']);
  assert.equal(a.cover.tone, 'Warm');
  assert.deepEqual(r.json.example, []);
});

test('ui-read profile --name apply flags values copied from the example profile', () => {
  const keep = readFileSync(file('config/profile.yml'), 'utf8');
  writeFileSync(file('config/profile.yml'), readFileSync(join(ROOT, 'config', 'profile.example.yml'), 'utf8'));
  const r = read('profile', ['--name', 'apply']);
  assert.ok(r.json.example.includes('contact.full_name'));
  assert.ok(r.json.example.includes('contact.email'));
  writeFileSync(file('config/profile.yml'), keep);
});

test('ui-read profile --name apply on a missing profile is empty, not an error', () => {
  const keep = readFileSync(file('config/profile.yml'), 'utf8');
  rmSync(file('config/profile.yml'));
  const r = read('profile', ['--name', 'apply']);
  assert.equal(r.json.exists, false);
  assert.deepEqual(r.json.apply.languages, []);
  assert.equal(r.json.apply.rights.needs_sponsorship, null);
  writeFileSync(file('config/profile.yml'), keep);
});

test('profile-set starts a new profile without anything of the example person', () => {
  const keep = readFileSync(file('config/profile.yml'), 'utf8');
  rmSync(file('config/profile.yml'));
  const dry = write('profile-set', { name: 'Mia Example' }, ['--dry-run']);
  assert.doesNotMatch(JSON.stringify(dry.json), /Jane|example_details_removed/);
  assert.equal(write('profile-set', { name: 'Mia Example', city: 'Berlin', country: 'Germany' }).status, 0);
  const live = readFileSync(file('config/profile.yml'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.match(live, /full_name: "Mia Example"/);
  assert.doesNotMatch(live, /jane|SaaS|Project Alpha|GitHub stars|\$1\d0K|PST|San Francisco|United States|AI\/ML|Senior AI Engineer|espa|needs_sponsorship: false|notice_period_days: \d/i);
  assert.match(readFileSync(file('config/profile.yml'), 'utf8'), /^\s*#/m, 'the comments are kept');
  writeFileSync(file('config/profile.yml'), keep);
});

test('profile-set takes the example person out of an older profile, says so, and keeps real answers', () => {
  const keep = readFileSync(file('config/profile.yml'), 'utf8');
  const old = readFileSync(join(ROOT, 'config', 'profile.example.yml'), 'utf8').replace('"Jane Smith"', '"Mia Example"').replace('"ML Engineer turned AI product builder"', '"My own headline"');
  writeFileSync(file('config/profile.yml'), old);
  const dry = write('profile-set', { email: 'mia@example.com' }, ['--dry-run']);
  assert.match(JSON.stringify(dry.json), /example_details_removed/);
  const gone = dry.json.before.example_details_removed;
  for (const word of ['San Francisco', 'United States', '$120K', 'Senior AI Engineer', 'notice period days: 30', 'superpowers', 'archetypes']) assert.ok(gone.includes(word), word);
  assert.ok(gone.length < 2000, 'the confirmation page shows all of it');
  assert.equal(write('profile-set', { email: 'mia@example.com' }).status, 0);
  const live = readFileSync(file('config/profile.yml'), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(live, /janesmith|SaaS|Project Alpha|San Francisco|United States|\$1[25]0K|Senior AI Engineer|needs_sponsorship: false|notice_period_days: 30/);
  assert.match(live, /My own headline/);
  // the same words stay when the person changed the rest of the group, and once the example person is gone
  writeFileSync(file('config/profile.yml'), old.replace('"San Francisco"', '"Austin"').replace('"$150K-200K"', '"$90K-110K"').replace('"$120K"', '"$90K"'));
  assert.equal(write('profile-set', { email: 'mia@example.com' }).status, 0);
  const us = readFileSync(file('config/profile.yml'), 'utf8');
  for (const own of [/country: "United States"/, /authorized_in: \["United States"\]/, /"\$90K-110K"/, /currency: "USD"/]) assert.match(us, own);
  // another country: the right to work in the United States was never theirs
  writeFileSync(file('config/profile.yml'), old.replace('country: "United States"', 'country: "Germany"'));
  assert.equal(write('profile-set', { email: 'mia@example.com' }).status, 0);
  assert.doesNotMatch(readFileSync(file('config/profile.yml'), 'utf8').replace(/^\s*#.*$/gm, ''), /authorized_in: \["United States"\]/);
  // their own countries mean the work rights part is theirs, also when the other words are the same
  writeFileSync(file('config/profile.yml'), old.replace('country: "United States"', 'country: "Germany"').replace('authorized_in: ["United States"]', 'authorized_in: ["Germany"]'));
  assert.equal(write('profile-set', { email: 'mia@example.com' }).status, 0);
  assert.match(readFileSync(file('config/profile.yml'), 'utf8'), /needs_sponsorship: false/);
  writeFileSync(file('config/profile.yml'), keep);
});
