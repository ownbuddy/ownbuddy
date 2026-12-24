// Work rights, sponsorship and relocation reach a form answer only when the user confirmed them. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { confirmedFrom, readConfirmed } from '../src/data/apply-confirmed.mjs';
import { contactFields } from '../src/data/apply-fields.mjs';
import { prefillPrompt, factsNote } from '../src/run/run-kinds/apply-prefill.mjs';
import { runScriptSync } from '../src/run/exec.mjs';

const JS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const EXAMPLE_TEXT = readFileSync(join(JS, 'config', 'profile.example.yml'), 'utf8');

function readExample(profileText) {
  const dir = mkdtempSync(join(tmpdir(), 'ac-example-'));
  try {
    mkdirSync(join(dir, 'config'));
    cpSync(join(JS, 'config', 'profile.example.yml'), join(dir, 'config', 'profile.yml'));
    return JSON.parse(execFileSync(process.execPath, [join(JS, 'ui-read.mjs'), 'profile', '--name', 'apply', '--json'], { cwd: JS, env: { PATH: process.env.PATH, JOB_SEARCH_DATA_DIR: dir }, encoding: 'utf8' }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a fresh copy of the example profile confirms nothing', () => {
  const c = confirmedFrom(readExample());
  assert.equal(c.known, true);
  assert.equal(c.rights, false);
  assert.equal(c.relocate, false);
  assert.ok(c.sample.includes('location.visa_status'));
  assert.ok(c.sample.includes('candidate.full_name'));
});

test('copy checklist: the example visa text, sponsorship and the sample name never appear', () => {
  const c = confirmedFrom(readExample());
  const keys = contactFields(EXAMPLE_TEXT, c).map((f) => f.key);
  for (const k of ['visa_status', 'authorized_in', 'needs_sponsorship', 'willing_to_relocate', 'full_name', 'email', 'phone', 'linkedin']) assert.ok(!keys.includes(k), k);
  const text = JSON.stringify(contactFields(EXAMPLE_TEXT, c));
  assert.ok(!text.includes('No sponsorship needed') && !text.includes('Jane Smith'));
});

test('draft prompt: the example work rights, relocation and sample values are named as not to be used', () => {
  const prompt = prefillPrompt([{ label: 'Do you need sponsorship?', type: 'text', required: true }], confirmedFrom(readExample()));
  assert.match(prompt, /has not confirmed their work rights/);
  assert.match(prompt, /location\.authorized_in, location\.visa_status, location\.needs_sponsorship/);
  assert.match(prompt, /Leave out any field about work permission, visa or sponsorship/);
  assert.match(prompt, /has not confirmed whether they would relocate/);
  assert.match(prompt, /sample text from the template[^\n]*candidate\.full_name/);
  assert.match(prompt, /Never invent a fact/);
  assert.match(prompt, /copy phone and LinkedIn exactly as written/i);
});

test('when the user confirmed their rights, they may be used and shown', () => {
  const read = { apply: { rights: { authorized_in: ['Germany'], visa_status: 'EU citizen', needs_sponsorship: false }, where: { willing_to_relocate: true } }, example: [] };
  const c = confirmedFrom(read);
  assert.deepEqual([c.rights, c.relocate], [true, true]);
  assert.match(factsNote(c), /confirmed their work rights/);
  const profile = 'candidate:\n  full_name: "Alex Example"\nlocation:\n  authorized_in: ["Germany"]\n  visa_status: "EU citizen"\n  needs_sponsorship: false\n  willing_to_relocate: true\n  work_modes: ["remote", "hybrid"]\navailability:\n  notice_period: "3 months"\n  earliest_start: "2027-02-01"\n';
  const by = Object.fromEntries(contactFields(profile, c).map((f) => [f.key, f.value]));
  assert.deepEqual([by.authorized_in, by.visa_status, by.needs_sponsorship, by.willing_to_relocate, by.work_modes, by.notice_period, by.earliest_start], ['Germany', 'EU citizen', 'No', 'Yes', 'remote, hybrid', '3 months', '2027-02-01']);
  // the sample sponsorship answer alone is not a confirmation
  assert.equal(confirmedFrom({ apply: { rights: { authorized_in: ['United States'], visa_status: 'No sponsorship needed', needs_sponsorship: false }, where: {} }, example: ['rights.authorized_in', 'rights.visa_status'] }).rights, false);
});

test('a failed read confirms nothing', () => {
  assert.equal(confirmedFrom(null).rights, false);
  assert.equal(readConfirmed({ jobSearchDir: '/nonexistent', dataDir: '/nonexistent' }, () => { throw new Error('x'); }).rights, false);
  assert.equal(readConfirmed({ jobSearchDir: '/nonexistent', dataDir: '/nonexistent' }, () => ({ ok: false, stdout: '' })).known, false);
  assert.equal(typeof runScriptSync, 'function');
});

test('questions without an answer stay open on the check page', async () => {
  const { openQuestions } = await import('../src/run/one-click-check.mjs');
  const { checkCard } = await import('../src/pages/one-click-check.mjs');
  const RUN = '20261213-100000-0a1b2c3d';
  const stateDir = mkdtempSync(join(tmpdir(), 'ac-open-'));
  try {
    mkdirSync(join(stateDir, 'runs', RUN), { recursive: true });
    writeFileSync(join(stateDir, 'runs', RUN, 'form.json'), JSON.stringify({ fields: [
      { label: 'Full name', type: 'text', required: true }, { label: 'Do you need visa sponsorship?', type: 'select', required: true },
      { label: 'Would you relocate?', type: 'text' }, { label: 'CV', type: 'file', required: true },
    ] }));
    const job = { steps: { read: { runId: RUN } } };
    const open = openQuestions(job, { get: () => null }, stateDir, [{ label: 'Full name', value: 'Alex Example', flagged: false }]);
    assert.deepEqual(open, [{ label: 'Do you need visa sponsorship?', required: true }, { label: 'Would you relocate?', required: false }]);
    const page = checkCard({ csrf: 'x' }, { id: 'j1', n: 1, check: { host: 'jobs.example.com', answers: [], open } }, {}, () => '').__html;
    assert.match(page, /Left open for you \(2\)/);
    assert.match(page, /Do you need visa sponsorship\?/);
  } finally { rmSync(stateDir, { recursive: true, force: true }); }
});
