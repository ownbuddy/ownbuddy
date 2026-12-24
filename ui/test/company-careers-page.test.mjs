// No public board found: no "Yes, do it" that does nothing; the person types the careers page instead. Made-up data.
// Also the line after a new city is saved. The confirm page's dry run is stubbed by a ready answer, so no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, symlinkSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWriteSequence } from '../src/run/exec.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';
import { actions } from '../src/actions/portals.mjs';
import { render } from '../src/pages/confirm.mjs';
import { cityNote, designNext } from '../src/pages/career-actions.mjs';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const dataWith = (files) => { const t = makeTemp(); writeFiles(t.dataDir, files); return t.dataDir; };
const DRY = (json) => ({ ok: true, change: null, text: JSON.stringify(json), message: json.sentence });
const page = async (plan) => (await render({ params: { planId: 'p' }, csrf: 't', plans: { peek: () => plan } })).body.__html;
const planFor = (dry) => ({ ...actions['portals-add'].plan({ name: 'Nowhere Co' }), back: '/career/scan', dryResult: DRY(dry) });

test('no board found: no dead Yes button, a box for the careers page instead', async () => {
  const body = await page(planFor({ ok: true, skipped: 1, noBoard: true, sentence: 'No public job board was found for Nowhere Co, so it was not added.' }));
  assert.doesNotMatch(body, /Yes, do it/);
  assert.match(body, /action="\/career\/do\/portals-add-url"/);
  assert.match(body, /value="Nowhere Co"/);
  assert.match(await page(planFor({ ok: true, skipped: 0, sentence: 'Found.' })), /Yes, do it/);
  const listed = await page(planFor({ ok: true, skipped: 1, sentence: 'Already there.' }));
  assert.doesNotMatch(listed, /Yes, do it|portals-add-url/);
});

test('a typed careers page: https only, a warning for an unknown board, plain words for a known one', () => {
  const dataDir = dataWith({});
  const add = actions['portals-add-url'];
  const fields = (url) => new URLSearchParams({ name: 'Nowhere Co', url });
  assert.match(add.validate(fields('http://example.com'), { dataDir }).error, /https/);
  const own = add.plan(add.validate(fields('https://example.com/careers'), { dataDir }).args);
  assert.match(own.warning, /may not be able to read jobs/);
  assert.deepEqual(own.steps[0], { kind: 'portalsAdd', params: { name: 'Nowhere Co', url: 'https://example.com/careers' } });
  const known = add.plan({ name: 'Nowhere Co', url: 'https://jobs.lever.co/nowhere' });
  assert.equal(known.warning, null);
  assert.ok(known.rows.includes('This is a job board Ownbuddy can read jobs from.'));
});

test('a new city that the CV does not name is said after saving, and the CV is not changed', () => {
  const dataDir = dataWith({ 'career/config/profile.yml': 'candidate:\n  location: "Hamburg, Germany" # moved\nlocation:\n  city: "Hamburg"\n', 'career/cv.md': '# Mia Example\n\nBerlin, Germany\n' });
  const entry = { action: 'profile-set', ok: true, args: { fields: ['city'] } };
  assert.match(cityNote(entry, dataDir).__html, /does not mention Hamburg yet.*href="\/career\/cv"/);
  writeFiles(dataDir, { 'career/cv.md': '# Made Up\nBerlin\n\n## Education\nUniversity of Hamburg\n' });
  assert.match(cityNote(entry, dataDir).__html, /does not mention Hamburg yet/);
  assert.match(cityNote({ ...entry, args: { fields: ['location'] } }, dataDir).__html, /Hamburg/);
  assert.equal(cityNote({ ...entry, args: { fields: ['email'] } }, dataDir), '');
  writeFiles(dataDir, { 'career/cv.md': '# Mia Example\n\nHamburg\n' });
  assert.equal(cityNote(entry, dataDir), '');
});

test('after the profile is saved, the way to the designs shows until a design is chosen', () => {
  const dataDir = dataWith({ 'career/config/profile.yml': 'candidate:\n  full_name: "Mia Example"\n' });
  const entry = { action: 'profile-set', ok: true, args: { fields: ['email'] } };
  assert.match(designNext(entry, dataDir).__html, /href="\/career\/design"/);
  assert.equal(designNext({ ...entry, ok: false }, dataDir), '');
  assert.equal(designNext({ ...entry, action: 'memory-add' }, dataDir), '');
  writeFiles(dataDir, { 'career/config/profile.yml': 'candidate:\n  full_name: "Mia Example"\ncv:\n  template: "classic"\n' });
  assert.equal(designNext(entry, dataDir), '');
});

test('the typed address goes through the real write kind into portals.yml', async () => {
  const t = makeTemp();
  const jobs = join(t.rootDir, 'job-search');
  cpSync(JOBS, jobs, { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p.slice(JOBS.length)) }); // only temp programs run under tests
  symlinkSync(join(JOBS, 'node_modules'), join(jobs, 'node_modules'));
  writeFiles(t.dataDir, { 'career/portals.yml': 'tracked_companies:\n  - name: Example Co\n    careers_url: https://boards.example.com/a\n    enabled: true\n' });
  const step = actions['portals-add-url'].plan({ name: 'Nowhere Co', url: 'https://example.com/careers' }).steps[0];
  const seq = await runWriteSequence([step], { jobSearchDir: jobs, dataDir: t.dataDir });
  assert.equal(seq.ok, true, JSON.stringify(seq.failed));
  assert.match(readFileSync(join(t.dataDir, 'career', 'portals.yml'), 'utf8'), /Nowhere Co[\s\S]*https:\/\/example\.com\/careers/);
});
