// The saved searches on Linux for a person with no data yet: the real installer and the real runner, a temp data folder
// and HOME, and a made-up crontab. The real crontab and launchd cannot be reached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');

test('a new person can turn the saved searches on with cron, and the first check ends well', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cron-new-')));
  try {
    const bin = join(base, 'bin');
    const data = join(base, 'data');
    mkdirSync(bin);
    mkdirSync(data);
    const fake = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
    const real = (name) => spawnSync('/bin/sh', ['-c', `command -pv ${name}`], { encoding: 'utf8' }).stdout.trim();
    for (const t of ['mktemp', 'cat', 'rm', 'dirname', 'mkdir', 'sed', 'grep', 'touch']) symlinkSync(real(t), join(bin, t));
    symlinkSync(process.execPath, join(bin, 'node'));
    fake('id', 'echo 501');
    fake('uname', 'echo Linux');
    fake('launchctl', 'exit 1');
    fake('crontab', `if [ "$1" = -l ]; then echo "no crontab for sam" >&2; exit 1; fi; cat >'${base}/crontab'`);
    const env = { PATH: bin, HOME: base, TMPDIR: base, JOB_SEARCH_DATA_DIR: join(data, 'career'), OWNBUDDY_DATA_DIR: data };
    const r = spawnSync('/bin/sh', [join(JOBS, 'scripts', 'install-scan-schedule.sh')], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(data, 'career', 'data')), true);
    const command = readFileSync(join(base, 'crontab'), 'utf8').replace(/^(\S+ ){5}/, '').replace(/ # ownbuddy recurring scan\n$/, '');
    const run = spawnSync('/bin/sh', ['-c', command], { encoding: 'utf8', env: { PATH: bin, HOME: base } });
    assert.equal(run.status, 0, run.stderr + readFileSync(join(data, 'career', 'data', 'scheduled-jobs.log'), 'utf8'));
  } finally { rmSync(base, { recursive: true, force: true }); }
});
