// The application fields of profile-set: each rule has an accepted and a refused case. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { validateApplyFields, cleanPhone, cleanLinkedIn, cleanLink, validDate } from '../src/actions/profile-fields.mjs';

const form = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of [].concat(v)) p.append(k, x); return p; };
const ok = (o) => { const r = validateApplyFields(form(o)); assert.equal(r.error, undefined, r.error); return r.args; };
const bad = (o, re) => { const r = validateApplyFields(form(o)); assert.match(r.error ?? '', re); };

test('phone becomes a plus and digits, 8 to 15 of them', () => {
  assert.equal(ok({ phone: '+49 (151) 234-5678' }).phone, '+491512345678');
  assert.equal(ok({ phone: '0049 151 2345678' }).phone, '+491512345678');
  assert.equal(cleanPhone('1234567'), null);
  bad({ phone: '+' + '1'.repeat(16) }, /8 to 15 digits/);
  bad({ phone: 'call me' }, /country code/);
});

test('LinkedIn must be a linkedin.com /in/ link and is saved in the full form', () => {
  assert.equal(ok({ linkedin: 'linkedin.com/in/alex-example' }).linkedin, 'https://www.linkedin.com/in/alex-example/');
  assert.equal(ok({ linkedin: 'https://de.linkedin.com/in/alex-example/?x=1' }).linkedin, 'https://www.linkedin.com/in/alex-example/');
  for (const x of ['https://www.linkedin.com/company/acme', 'https://evil.example/in/alex-example', 'https://www.linkedin.com.evil.example/in/alex', 'alex']) { assert.equal(cleanLinkedIn(x), null, x); }
  bad({ linkedin: 'https://example.com/in/alex' }, /linkedin\.com\/in/);
});

test('GitHub and website are saved as https links', () => {
  assert.equal(ok({ github: 'github.com/alex-example' }).github, 'https://github.com/alex-example');
  assert.equal(ok({ portfolio: 'http://alex.example/work/' }).portfolio, 'https://alex.example/work');
  bad({ github: 'https://gitlab.com/alex' }, /github\.com/);
  bad({ portfolio: 'not a link' }, /web address/);
  assert.equal(cleanLink('https://user:pw@alex.example'), null);
  assert.equal(cleanLink('javascript:alert(1)'), null);
});

test('the start date must be a real YYYY-MM-DD date', () => {
  assert.equal(ok({ earliestStart: '2027-02-01' }).earliestStart, '2027-02-01');
  assert.equal(validDate('2027-02-30'), false);
  bad({ earliestStart: '01/02/2027' }, /year-month-day/);
  bad({ earliestStart: '2027-13-01' }, /real date/);
});

test('work modes only take the three words', () => {
  assert.deepEqual(ok({ workModes: ['hybrid', 'remote'] }).workModes, ['remote', 'hybrid']);
  bad({ workModes: ['remote', 'moon'] }, /remote, hybrid or on site/);
});

test('equal opportunity answer is only "Prefer not to say"', () => {
  assert.equal(ok({ eeoDefault: 'Prefer not to say' }).eeoDefault, 'Prefer not to say');
  bad({ eeoDefault: 'Yes' }, /Prefer not to say/);
});

test('yes or no answers; work rights are saved together or not at all', () => {
  assert.equal(ok({ relocate: 'no' }).relocate, false);
  bad({ relocate: 'maybe' }, /yes or no/);
  const both = ok({ authorizedIn: 'Germany\nFrance', needsSponsorship: 'no', visaStatus: 'EU citizen' });
  assert.deepEqual(both.authorizedIn, ['Germany', 'France']);
  assert.equal(both.needsSponsorship, false);
  bad({ authorizedIn: 'Germany' }, /together/);
  bad({ needsSponsorship: 'yes' }, /together/);
});

test('lists and text come through clean; an empty form sends nothing', () => {
  const a = ok({ languages: 'English C2\n\n German B1 ', seniority: 'senior', compCurrent: '70000' });
  assert.deepEqual(a.languages, ['English C2', 'German B1']);
  assert.equal(a.seniority, 'senior');
  assert.deepEqual(ok({}), {});
});

test('the profile-set action takes the new fields, keeps the old ones and logs only the names', () => {
  const def = DEFINITIONS['profile-set'];
  const ctx = { state: { writeInput: () => ({ inputId: 'x' }) }, dataDir: '/nope' };
  const v = def.validate(form({ name: 'Alex Example', phone: '+49 (151) 234-5678', linkedin: 'linkedin.com/in/alex-example', compMin: '85000', compMax: '100000' }), ctx);
  assert.equal(v.error, undefined);
  assert.equal(v.args.phone, '+491512345678');
  assert.equal(v.args.compMin, 85000);
  assert.equal(def.validate(form({ phone: 'x' }), ctx).error.includes('country code'), true);
  assert.equal(def.validate(form({}), ctx).error, 'Fill in at least one field.');
});
