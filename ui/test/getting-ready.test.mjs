// The pure Getting ready checklist builder. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChecklist, INSTALL_COMMAND, INSTALL_COMMAND_WINDOWS } from '../src/data/getting-ready.mjs';

const FILLED = {
  contact: { full_name: 'Alex Example', email: 'alex@example.invalid', phone: '+491512345678', city: 'Berlin', country: 'Germany', linkedin: 'https://www.linkedin.com/in/alex-example/', github: '', portfolio_url: '' },
  rights: { authorized_in: ['Germany'], visa_status: '', needs_sponsorship: false },
  availability: { notice_period: '3 months', earliest_start: '2027-02-01' },
  pay: { target_range: '85000-100000', currency: 'EUR', current: '' },
  where: { work_modes: ['remote'], cities: [], willing_to_relocate: false },
  languages: ['English C2'],
  targets: { roles: ['Engineer'], seniority: 'senior', avoid_industries: [] },
  answers: { heard_about_us: '', driving_licence: '', travel: '', eeo_default: '' },
  cover: { tone: '' },
};
const READY = { claudeFound: true, claudeState: 'ok', cvExists: true, doctor: { missing: [], unpersonalized: [] }, apply: FILLED, example: [], portalsExists: false, rulesExist: false, careerOn: true };
const get = (c, id) => c.items.find((i) => i.id === id);
const clone = (o) => JSON.parse(JSON.stringify(o));

test('a fresh copy: every required item is not done and has a fix', () => {
  const c = buildChecklist({ careerOn: true });
  const req = c.items.filter((i) => i.required);
  assert.equal(req.length, 11);
  for (const i of req) { assert.equal(i.done, false, i.id); assert.ok(i.fix && i.sentence, i.id); }
  assert.equal(c.doneCount, 0);
  assert.equal(c.requiredCount, 11);
  assert.equal(c.allDone, false);
  assert.equal(get(c, 'claude-installed').fix.command, INSTALL_COMMAND);
  assert.match(get(c, 'claude-installed').fix.then, /reload this page/i);
  assert.equal(get(c, 'cv').fix.href, '/career/cv');
});

test('everything present: all required done, optional ones do not block', () => {
  const c = buildChecklist(READY);
  assert.equal(c.allDone, true);
  assert.equal(c.doneCount, 11);
  for (const id of ['answers', 'tone', 'portals', 'rules']) { const i = get(c, id); assert.equal(i.required, false); assert.equal(i.done, false); }
});

test('Claude items flip with their inputs and show the plain fix', () => {
  const none = buildChecklist({ ...READY, claudeFound: false, claudeState: null });
  assert.equal(get(none, 'claude-installed').done, false);
  assert.equal(get(none, 'claude-signed-in').fix.kind, 'text');
  const unknown = buildChecklist({ ...READY, claudeState: null });
  assert.equal(get(unknown, 'claude-signed-in').fix.action, 'claude-check');
  assert.equal(get(unknown, 'claude-signed-in').fix.label, 'Check Claude');
  const out = buildChecklist({ ...READY, claudeState: { state: 'signed-out', detail: '' } });
  assert.match(get(out, 'claude-signed-in').sentence, /Press Sign in to Claude/);
  assert.deepEqual(get(out, 'claude-signed-in').fix, { kind: 'signin', label: 'Sign in to Claude' });
  const failed = buildChecklist({ ...READY, claudeState: { state: 'failed', detail: 'No network' } });
  assert.match(get(failed, 'claude-signed-in').sentence, /No network/);
  assert.equal(get(buildChecklist(READY), 'claude-signed-in').done, true);
});

test('CV and profile files', () => {
  assert.equal(get(buildChecklist({ ...READY, cvExists: false }), 'cv').done, false);
  const miss = buildChecklist({ ...READY, doctor: { missing: [{ path: 'config/profile.yml' }], unpersonalized: [] } });
  assert.equal(get(miss, 'profile').done, false);
  assert.match(get(miss, 'profile').sentence, /create your profile/);
  const sample = buildChecklist({ ...READY, doctor: { missing: [], unpersonalized: [{ path: 'modes/_profile.md' }] } });
  assert.equal(get(sample, 'profile').done, false);
  assert.equal(get(sample, 'profile').fix.href, '/career/settings#personalization');
  // portals.yml missing or an unpersonalized other file does not block
  assert.equal(get(buildChecklist({ ...READY, doctor: { missing: ['portals.yml'], unpersonalized: [{ path: 'cv.md' }] } }), 'profile').done, true);
  assert.equal(get(buildChecklist({ ...READY, doctor: null }), 'profile').done, false);
});

test('each form group flips when its fields are filled and names what is missing', () => {
  const cases = [
    ['contact', (a) => { a.contact.phone = ''; }, /phone/],
    ['rights', (a) => { a.rights.authorized_in = []; }, /countries/],
    ['rights', (a) => { a.rights.needs_sponsorship = null; }, /sponsorship/],
    ['availability', (a) => { a.availability.earliest_start = ''; }, /earliest start/],
    ['pay', (a) => { a.pay.target_range = '85000'; }, /lowest and highest/],
    ['pay', (a) => { a.pay.currency = ''; }, /currency/],
    ['where', (a) => { a.where.work_modes = []; }, /remote/],
    ['where', (a) => { a.where.willing_to_relocate = null; }, /relocate/],
    ['languages', (a) => { a.languages = []; }, /language/],
    ['targets', (a) => { a.targets.seniority = ''; }, /seniority/],
  ];
  for (const [id, change, word] of cases) {
    const a = clone(FILLED); change(a);
    const i = get(buildChecklist({ ...READY, apply: a }), id);
    assert.equal(i.done, false, id);
    assert.match(i.sentence, word);
    assert.equal(i.fix.kind, 'form');
  }
  const noApply = buildChecklist({ ...READY, apply: null });
  for (const id of ['contact', 'rights', 'availability', 'pay', 'where', 'languages', 'targets']) assert.equal(get(noApply, id).done, false, id);
});

test('example values count as not filled', () => {
  const c = buildChecklist({ ...READY, example: ['contact.full_name', 'languages', 'rights.needs_sponsorship'] });
  assert.equal(get(c, 'contact').done, false);
  assert.match(get(c, 'contact').sentence, /full name/);
  assert.equal(get(c, 'languages').done, false);
  assert.equal(get(c, 'rights').done, false);
  assert.equal(get(c, 'pay').done, true);
});

test('optional items: done by their own facts, never block', () => {
  const a = clone(FILLED); a.cover.tone = 'warm and short'; a.answers.travel = 'Up to 10 percent';
  const c = buildChecklist({ ...READY, apply: a, portalsExists: true, rulesExist: true });
  for (const id of ['answers', 'tone', 'portals', 'rules']) assert.equal(get(c, id).done, true, id);
  assert.equal(get(buildChecklist({ ...READY }), 'rules').fix.href, '/career/settings');
  assert.equal(buildChecklist({ ...READY, apply: { ...FILLED, contact: {} } }).allDone, false);
});

test('Job hunt off hides items 3 to 15', () => {
  const c = buildChecklist({ ...READY, careerOn: false });
  assert.deepEqual(c.items.map((i) => i.id), ['claude-installed', 'claude-signed-in']);
  assert.equal(c.requiredCount, 2);
  assert.equal(c.allDone, true);
});

test('the first item says the plan, both install commands and the sign in step', () => {
  const i = get(buildChecklist({ careerOn: true }), 'claude-installed');
  assert.match(i.sentence, /paid Claude plan \(Pro, Max, Ultra, Team or Enterprise\) or a Console account/);
  assert.match(i.sentence, /free claude\.ai plan does not include it/);
  assert.equal(i.fix.windows, INSTALL_COMMAND_WINDOWS);
  assert.match(INSTALL_COMMAND_WINDOWS, /^irm https:\/\/claude\.ai\/install\.ps1 \| iex$/);
  assert.match(i.fix.then, /press Sign in to Claude/);
});

test('work rights are never assumed: the sample answers do not count', () => {
  const sample = { ...FILLED, rights: { authorized_in: ['United States'], visa_status: 'No sponsorship needed', needs_sponsorship: false } };
  const c = buildChecklist({ ...READY, apply: sample, example: ['rights.authorized_in', 'rights.visa_status'] });
  const r = get(c, 'rights');
  assert.equal(r.done, false);
  assert.match(r.sentence, /countries/);
  assert.match(r.sentence, /visa or permit/);
  // own countries but the sample visa text still there
  assert.equal(get(buildChecklist({ ...READY, apply: sample, example: ['rights.visa_status'] }), 'rights').done, false);
  // own countries and own visa text, with the sponsorship answer saved
  const own = { ...FILLED, rights: { authorized_in: ['Germany'], visa_status: 'EU citizen', needs_sponsorship: false } };
  assert.equal(get(buildChecklist({ ...READY, apply: own, example: [] }), 'rights').done, true);
  assert.equal(get(buildChecklist({ ...READY, apply: { ...own, rights: { ...own.rights, needs_sponsorship: null } }, example: [] }), 'rights').done, false);
});

test('a freshly copied example profile (read by the real script) leaves the sample items not done', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const js = join(here, '..', '..', 'job-search');
  const dir = mkdtempSync(join(tmpdir(), 'gr-example-'));
  try {
    mkdirSync(join(dir, 'config'));
    cpSync(join(js, 'config', 'profile.example.yml'), join(dir, 'config', 'profile.yml'));
    const out = JSON.parse(execFileSync(process.execPath, [join(js, 'ui-read.mjs'), 'profile', '--name', 'apply', '--json'], { cwd: js, env: { PATH: process.env.PATH, JOB_SEARCH_DATA_DIR: dir }, encoding: 'utf8' }));
    const c = buildChecklist({ ...READY, apply: out.apply, example: out.example });
    for (const id of ['contact', 'rights', 'pay', 'targets']) assert.equal(get(c, id).done, false, id);
    assert.equal(c.allDone, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('when the job search packages are missing, the profile item says how to install them', () => {
  const item = buildChecklist({ careerOn: true, packagesInstalled: false, doctor: null }).items.find((i) => i.id === 'profile');
  assert.equal(item.done, false);
  assert.match(item.sentence, /open it again the way you always do/);
  assert.equal(item.fix.kind, 'text');
});

test('a profile file that cannot be read is never "in place"', () => {
  const c = buildChecklist({ ...READY, doctor: { missing: [], unpersonalized: [], warnings: ['config/profile.yml: invalid YAML at line 3'] } });
  assert.equal(get(c, 'profile').done, false);
  assert.match(get(c, 'profile').sentence, /Ownbuddy cannot read it/);
});
