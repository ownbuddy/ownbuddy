// A new person saves their personalization: the setup is done, and the example person's text is gone. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('saving the five boxes leaves no sample text and doctor no longer asks for it', () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'personal-clean-')));
  try {
    for (const d of ['data', 'config', 'modes']) mkdirSync(join(data, d));
    const env = { PATH: `/usr/bin:/bin:${dirname(process.execPath)}`, HOME: data, JOB_SEARCH_DATA_DIR: data, OWNBUDDY_DATA_DIR: data };
    const node = (args, input) => spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', input, timeout: 60000 });
    const input = JSON.stringify({ exitNarrative: 'I want a smaller team.', crossCuttingAdvantage: 'Calm under load.', compTargets: '70000 EUR', locationPolicy: ['Berlin or remote'], negotiationScripts: ['I am aiming for 70000.'] });
    const dry = JSON.parse(node([join(ROOT, 'ui-write.mjs'), 'personalization-set', '--dry-run', '--json'], input).stdout);
    assert.match(dry.before.example_text_removed, /Target Roles/);
    const saved = node([join(ROOT, 'ui-write.mjs'), 'personalization-set', '--json'], input);
    assert.equal(saved.status, 0, saved.stdout + saved.stderr);
    const text = readFileSync(join(data, 'modes', '_profile.md'), 'utf8');
    assert.doesNotMatch(text, /AI Platform|LLMOps|real-world proof|\[Archetype|Founding <Function>/);
    assert.match(text, /I want a smaller team\./);
    const doctor = JSON.parse(node([join(ROOT, 'doctor.mjs'), '--json']).stdout);
    assert.deepEqual((doctor.unpersonalized ?? []).filter((u) => String(u.path ?? u).includes('_profile')), []);
    const read = JSON.parse(node([join(ROOT, 'ui-read.mjs'), 'personalization', '--json']).stdout);
    assert.deepEqual(read.sections.filter((s) => s.state === 'template'), []);
  } finally { rmSync(data, { recursive: true, force: true }); }
});
