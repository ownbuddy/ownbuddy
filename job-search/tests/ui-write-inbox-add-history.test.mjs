// ui-write inbox-add with "source": "scan-history": each offer must match a row of scan-history.tsv. Made-up data in temp folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HIST = [
  'url\tfirst_seen\tportal\ttitle\tcompany\tstatus',
  'https://example.com/jobs/1\t2026-12-08\tlever\tBackend Engineer\tMade Up Co\tseen',
  'https://example.com/jobs/2\t2026-12-08\tlever\tOld Role\tMade Up Co\tskipped_expired',
  '',
].join('\n');

function setup() {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'co-hist-')));
  mkdirSync(join(data, 'data'));
  mkdirSync(join(data, 'ui-state'));
  writeFileSync(join(data, 'data', 'scan-history.tsv'), HIST);
  writeFileSync(join(data, 'data', 'pipeline.md'), '# Pipeline\n\n## Pending\n\n## Processed\n');
  return data;
}
function run(data, offers, extra = []) {
  const file = join(data, 'ui-state', 'in.json');
  writeFileSync(file, JSON.stringify({ source: 'scan-history', offers }));
  return spawnSync(process.execPath, [join(ROOT, 'ui-write.mjs'), 'inbox-add', '--in', file, '--json', ...extra], {
    cwd: data, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, JOB_SEARCH_DATA_DIR: data, JOB_SEARCH_ROOT: data, OWNBUDDY_DATA_DIR: data, JOB_SEARCH_SCAN_HISTORY: '', JOB_SEARCH_PIPELINE: '', JOB_SEARCH_TRACKER: '' },
  });
}

test('a role that is in the scan history is added; one that is not, or was skipped, is refused', () => {
  const data = setup();
  try {
    const bad = run(data, [{ url: 'https://example.com/jobs/9', company: 'Made Up Co', title: 'Not In History' }, { url: 'https://example.com/jobs/2', company: 'Made Up Co', title: 'Old Role' }]);
    assert.ok(exitedNonZero(bad), describeSpawn(bad, 'inbox-add with an offer not in scan history'));
    assert.match(bad.stdout, /in the scan history/);
    const wrongTitle = run(data, [{ url: 'https://example.com/jobs/1', company: 'Made Up Co', title: 'Another Title' }]);
    assert.ok(exitedNonZero(wrongTitle), describeSpawn(wrongTitle, 'inbox-add with a wrong title'));
    const dry = run(data, [{ url: 'https://example.com/jobs/1', company: 'Made Up Co', title: 'Backend Engineer' }], ['--dry-run']);
    assert.equal(dry.status, 0, dry.stdout + dry.stderr);
    assert.doesNotMatch(readFileSync(join(data, 'data', 'pipeline.md'), 'utf8'), /Made Up Co/);
    const ok = run(data, [{ url: 'https://example.com/jobs/1', company: 'Made Up Co', title: 'Backend Engineer' }, { url: 'https://example.com/jobs/9', company: 'X', title: 'Y' }]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal(JSON.parse(ok.stdout.trim().split('\n').pop()).added, 1);
    assert.match(readFileSync(join(data, 'data', 'pipeline.md'), 'utf8'), /jobs\/1 \| Made Up Co \| Backend Engineer/);
  } finally { rmSync(data, { recursive: true, force: true }); }
});
