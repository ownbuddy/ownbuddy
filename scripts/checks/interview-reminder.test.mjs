// The job hunt's own jobs alert through Ownbuddy or not at all (job-search/local-jobs and scripts/followup-sweep.sh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');

test('interview reminder with OWNBUDDY_ALERTS=0: no alert, no app, and it is not counted as reminded', () => {
  const data = mkdtempSync(join(tmpdir(), 'interview-reminder-'));
  try {
    const career = join(data, 'career');
    mkdirSync(join(career, 'data'), { recursive: true });
    const d = new Date(); d.setDate(d.getDate() + 1);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    writeFileSync(join(career, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n| 1 | ${day} | Examplia | Dev | 4.0 | Interview | interview booked ${day} 10:00 |\n`);
    const r = spawnSync(process.execPath, [join(JOBS, 'local-jobs', 'interview-reminder.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, OWNBUDDY_ALERTS: '0', OWNBUDDY_DATA_DIR: data, JOB_SEARCH_DATA_DIR: career } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, ''); // the Ownbuddy modules it reuses were found
    assert.doesNotMatch(r.stdout, /reminded/);
    assert.equal(readFileSync(join(career, 'data', '.interview-reminder-state.json'), 'utf8'), '{}');
    assert.equal(existsSync(join(data, 'ui-state')), false);
  } finally { rmSync(data, { recursive: true, force: true }); }
});

// A data folder somewhere else, named only by the job file's JOB_SEARCH_DATA_DIR. The alert settings are stood in for,
// so no alert can be sent: the stand-in only notes which folder was asked about.
test('interview reminder looks for the alert settings in the data folder it was set up with', () => {
  const base = mkdtempSync(join(tmpdir(), 'interview-reminder-'));
  try {
    const data = join(base, 'elsewhere');
    const career = join(data, 'career');
    mkdirSync(join(career, 'data'), { recursive: true });
    const d = new Date(); d.setDate(d.getDate() + 1);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    writeFileSync(join(career, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n| 1 | ${day} | Examplia | Dev | 4.0 | Interview | interview booked ${day} 10:00 |\n`);
    const asked = join(base, 'asked.txt');
    const fake = `import { writeFileSync } from 'node:fs'; export const mayAlert = () => true; export const readAlerts = (d) => { writeFileSync(${JSON.stringify(asked)}, d); return false; };`;
    const hooks = `export const resolve = (s, c, next) => (s.endsWith('/tasks/alerts.mjs') ? { url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(fake)}`)}, shortCircuit: true } : next(s, c));`;
    writeFileSync(join(base, 'hooks.mjs'), hooks);
    writeFileSync(join(base, 'stand-in.mjs'), "import { register } from 'node:module'; register('./hooks.mjs', import.meta.url);");
    const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(base, 'stand-in.mjs')).href, join(JOBS, 'local-jobs', 'interview-reminder.mjs')], { encoding: 'utf8', env: { PATH: process.env.PATH, OWNBUDDY_ALERTS: '0', JOB_SEARCH_DATA_DIR: career } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(asked, 'utf8'), data);
    assert.doesNotMatch(r.stdout, /reminded/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('no job hunt job pops an alert of its own (a click on one would open Script Editor)', () => {
  for (const f of ['local-jobs/interview-reminder.mjs', 'local-jobs/workable-watch.sh', 'scripts/followup-sweep.sh']) {
    assert.doesNotMatch(readFileSync(join(JOBS, f), 'utf8'), /osascript|display notification/, f);
  }
});
