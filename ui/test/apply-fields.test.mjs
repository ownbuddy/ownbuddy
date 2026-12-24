import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { contactFields, cvBlocks, cleanPhone, cleanUrl, readApplyFields } from '../src/data/apply-fields.mjs';

const PROFILE = `# made-up profile
candidate:
  full_name: "Jane Smith"
  # a comment: with a colon
  email: "jane@example.com"
  phone: "+1-555-0123"
  location: "Springfield"
  linkedin: "linkedin.com/in/janesmith"
  portfolio_url: "janesmith.dev"
  github: "github.com/janesmith"
  alternate_emails:
    - "old@example.com"
  twitter: "https://x.com/janesmith"

compensation:
  target_range: "SECRET-RANGE"
  minimum: "SECRET-MINIMUM"

location:
  country: "Nowhere"
  visa_status: "No sponsorship needed"
`;

test('contact fields in a fixed order, with cleaned copy values', () => {
  assert.ok(!contactFields(PROFILE).some((x) => x.key === 'visa_status'), 'work rights need the user to confirm them');
  const f = contactFields(PROFILE, { rights: true });
  assert.deepEqual(f.map((x) => x.key), ['full_name', 'email', 'phone', 'location', 'linkedin', 'portfolio_url', 'github', 'visa_status']);
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  assert.equal(by.phone.value, '+1-555-0123');
  assert.equal(by.phone.copy, '+15550123');
  assert.equal(by.linkedin.copy, 'https://www.linkedin.com/in/janesmith');
  assert.equal(by.portfolio_url.copy, 'https://janesmith.dev');
  assert.equal(by.github.copy, 'https://github.com/janesmith');
  assert.equal(by.visa_status.value, 'No sponsorship needed');
});

test('other blocks are never returned', () => {
  const text = JSON.stringify(contactFields(PROFILE));
  assert.ok(!text.includes('SECRET'));
  assert.ok(!text.includes('twitter'));
  assert.ok(!text.includes('Nowhere'));
});

test('a profile with only some fields, and none', () => {
  assert.deepEqual(contactFields('candidate:\n  email: a@b.example\n  phone: ""\n').map((x) => x.key), ['email']);
  assert.deepEqual(contactFields('target_roles:\n  primary: x\n'), []);
  assert.deepEqual(contactFields(''), []);
  assert.deepEqual(contactFields(null), []);
});

test('phone and URL cleaning', () => {
  assert.equal(cleanPhone('+49 (151) 234-5678'), '+491512345678');
  assert.equal(cleanPhone('0151 234 5678'), '01512345678');
  assert.equal(cleanPhone('+'), '');
  assert.equal(cleanPhone('call me'), '');
  assert.equal(cleanUrl('linkedin.com/in/x', { www: true }), 'https://www.linkedin.com/in/x');
  assert.equal(cleanUrl('www.linkedin.com/in/x', { www: true }), 'https://www.linkedin.com/in/x');
  assert.equal(cleanUrl('de.linkedin.com/in/x', { www: true }), 'https://de.linkedin.com/in/x');
  assert.equal(cleanUrl('https://github.com/x'), 'https://github.com/x');
  assert.equal(cleanUrl('http://site.example'), 'http://site.example');
  assert.equal(cleanUrl('site.example/a'), 'https://site.example/a');
  assert.equal(cleanUrl('javascript:alert(1)'), '');
  assert.equal(cleanUrl('two words'), '');
  assert.equal(cleanUrl(''), '');
});

const CV = (heading) => `# CV, Alex Example

## Summary

Not part of the blocks.

## ${heading}

### **Acme Corp** -- Springfield

**Senior Engineer**
2020-2024

- Built [the platform](https://example.com/p) for **many** teams
  - nested detail with \`code\`
1. numbered item

### Beta Ltd -- Remote

Plain paragraph line.

## Projects

### Not work

- skip me

## Education and Training

**BSc Computing**, Example University, 2012-2016

### Extras

- Award A
`;

test('each accepted Experience heading gives one block per level 3 heading', () => {
  for (const h of ['Experience', 'Work Experience', 'Professional Experience', 'Employment History', 'Work History', 'work EXPERIENCE', '**[Experience]{.smallcaps}**']) {
    const { work } = cvBlocks(CV(h));
    assert.deepEqual(work.map((w) => w.title), ['Acme Corp -- Springfield', 'Beta Ltd -- Remote'], h);
  }
  const { work } = cvBlocks(CV('Experience'));
  assert.equal(work[0].text, 'Senior Engineer\n2020-2024\n- Built the platform for many teams\n- nested detail with code\n- numbered item');
  assert.equal(work[1].text, 'Plain paragraph line.');
});

test('education is the whole level 2 section starting with Education', () => {
  const { education } = cvBlocks(CV('Experience'));
  assert.equal(education.title, 'Education and Training');
  assert.equal(education.text, 'BSc Computing, Example University, 2012-2016\nExtras\n- Award A');
});

test('no Experience section, and an empty cv', () => {
  const r = cvBlocks('# CV\n\n## Projects\n\n### A\n\n- x\n');
  assert.deepEqual(r, { work: [], education: null });
  assert.deepEqual(cvBlocks(''), { work: [], education: null });
  assert.deepEqual(cvBlocks('## Experience\n\nJust text, no headings.\n').work, []);
});

test('readApplyFields: both files, missing files and a too big file', () => {
  const t = makeTemp();
  const empty = makeTemp();
  const big = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/config/profile.yml': PROFILE, 'career/cv.md': CV('Experience') });
    const r = readApplyFields(t.dataDir);
    assert.equal(r.profile.state, 'ok');
    assert.equal(r.profile.fields.length, 7); // the visa line needs a confirmed answer
    assert.equal(r.cv.work.length, 2);
    const none = readApplyFields(empty.dataDir);
    assert.deepEqual([none.profile.state, none.cv.state], ['missing', 'missing']);
    writeFiles(big.dataDir, { 'career/cv.md': 'x'.repeat(5 * 1024 * 1024 + 1) });
    assert.equal(readApplyFields(big.dataDir).cv.state, 'too-big');
  } finally { t.cleanup(); empty.cleanup(); big.cleanup(); }
});
