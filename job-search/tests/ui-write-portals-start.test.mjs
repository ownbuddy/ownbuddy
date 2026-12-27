// ui-write portals-start: the first job boards list is made from the profile, and an existing one is never touched. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { titleWords } from '../lib/ui-write/portals-start.mjs';
import { loadYaml } from '../lib/yaml-document.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function world(t, profile) {
  const dir = mkdtempSync(join(tmpdir(), 'portals-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'career', 'config'), { recursive: true });
  if (profile) writeFileSync(join(dir, 'career', 'config', 'profile.yml'), profile);
  const env = { PATH: process.env.PATH, HOME: dir, OWNBUDDY_DATA_DIR: dir, JOB_SEARCH_DATA_DIR: join(dir, 'career') };
  const go = (...args) => {
    try { return JSON.parse(execFileSync(process.execPath, [join(ROOT, 'ui-write.mjs'), 'portals-start', ...args, '--json'], { env, encoding: 'utf8', stdio: 'pipe' })); }
    catch (e) { return JSON.parse(e.stdout); }
  };
  return { go, file: join(dir, 'career', 'portals.yml') };
}

test('the level is left out of the title words', () => {
  assert.deepEqual(titleWords(['Senior Backend Engineer (Python)', 'Backend Engineer', 'Staff Nurse', 'Lead', 7]), ['Backend Engineer', 'Backend Developer', 'Nurse', 'Lead']);
});

test('a software role also matches Developer or Engineer, other roles stay as they are', () => {
  assert.deepEqual(titleWords(['Senior Backend Developer']), ['Backend Developer', 'Backend Engineer']);
  assert.deepEqual(titleWords(['Python Developer', 'Full Stack Engineer']), ['Python Developer', 'Python Engineer', 'Full Stack Engineer', 'Full Stack Developer']);
  assert.deepEqual(titleWords(['java developer', '.NET Developer']), ['java developer', 'java engineer', '.NET Developer', '.NET Engineer']);
  const others = ['Sales Engineer', 'Business Developer', 'Real Estate Developer', 'Civil Engineer', 'Web Sales Engineer'];
  assert.deepEqual(titleWords(others), others);
});

test('makes the list from the roles and the place, once', (t) => {
  const w = world(t, 'target_roles:\n  primary: ["Senior Backend Engineer"]\nlocation:\n  city: "Hamburg"\n  country: "Germany"\n');
  assert.equal(w.go('--dry-run').changed, true);
  assert.equal(existsSync(w.file), false);
  const made = w.go();
  assert.equal(made.ok, true);
  const text = readFileSync(w.file, 'utf8');
  const d = loadYaml(text);
  assert.deepEqual(d.title_filter.positive, ['Backend Engineer', 'Backend Developer']);
  assert.deepEqual(d.location_filter.allow, ['Germany', 'Hamburg']);
  assert.ok(d.tracked_companies.length > 100);
  const on = d.tracked_companies.filter((c) => c.enabled !== false).length; // the number a search then uses
  assert.ok(on < d.tracked_companies.length && made.sentence.startsWith(`${on} companies`), made.sentence);
  assert.equal(w.go().changed, false);
  assert.equal(readFileSync(w.file, 'utf8'), text);
});

test('without target roles, or with the example person only, it asks for them', (t) => {
  assert.match(world(t).go().error, /target roles/);
  const w = world(t, readFileSync(join(ROOT, 'config', 'profile.example.yml'), 'utf8'));
  assert.match(w.go().error, /target roles/);
  assert.equal(existsSync(w.file), false);
});
