// A CV that names no place: "### Company" with the job title in bold is a job; "### Notes" is not. Made-up data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { experienceEntries } from '../lib/cv-markdown.mjs';
import { verifyStructure } from '../verify-cv-structure.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const cv = (a, b) => `# CV\n\n## Work Experience\n\n### ${a}\n\n**Senior Backend Developer**\n\nMarch 2022-Present\n\n- Built a service\n\n### ${b}\n\n**Backend Developer**\n\nJune 2019-February 2022\n\n### Notes\n\n- Not a job\n`;
const PLAIN = cv('Quillbrook GmbH', 'Bramble Logistics AG');
const PLACED = cv('Quillbrook GmbH -- Berlin', 'Bramble Logistics AG -- Hamburg');

function doctor(t, text) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-no-place-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'cv.md'), text);
  const r = spawnSync(process.execPath, [join(ROOT, 'doctor.mjs'), '--json', '--target', dir], {
    cwd: dir, encoding: 'utf-8', timeout: 60_000, env: { ...process.env, JOB_SEARCH_ROOT: dir, JOB_SEARCH_DATA_DIR: '' },
  });
  assert.equal(r.status, 0, describeSpawn(r));
  return JSON.parse(r.stdout).warnings.filter((w) => w.startsWith('cv.md:'));
}

for (const [name, text] of [['with places', PLACED], ['without places', PLAIN]]) {
  test(`a "Work Experience" CV ${name} brings no warning, "### Notes" is not a job, a swapped order is reported`, (t) => {
    assert.deepEqual(experienceEntries(text).map((e) => e.company), ['Quillbrook GmbH', 'Bramble Logistics AG']);
    assert.deepEqual(doctor(t, text), []);
    const swapped = { experience: [{ company: 'Bramble Logistics AG', location: 'Hamburg' }, { company: 'Quillbrook GmbH', location: 'Berlin' }] };
    assert.equal(verifyStructure(swapped, text).verdict, 'warn');
  });
}

test('headings with no bold job title are still not jobs', (t) => {
  const text = '## Work Experience\n\n### Notes\n\n- One\n';
  assert.deepEqual(experienceEntries(text), []);
  assert.match(doctor(t, text)[0], /no "### Company — Location" entries/);
});
