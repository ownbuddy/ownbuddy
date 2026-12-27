// State logic of the background jobs. Facts in, plain states out. Made-up paths only; nothing is run or read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { jobStates, readPlist, readCrontab, reasonOf, labelsOf, JOB_IDS } from '../src/data/own-jobs.mjs';

const ROOT = "/Users/sam/My Apps & <Things> 100%/ownbuddy";
const MODULE = `${ROOT}/career-module`;
const DATA = `${ROOT}/data`;
const [REM, SCAN, WORK] = JOB_IDS;
const at = (s) => Date.parse(s);
const NOW = at('2026-12-26T10:07:00Z');
const ZONE = 'Europe/Berlin';

const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// The same shapes the two installers write (the DOCTYPE line is left out: tests keep web addresses out).
const wrap = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;
const localPlist = (args, data) => wrap(`  <key>Label</key> <string>x</string>
  <key>ProgramArguments</key>
  <array>${args.map((a) => `<string>${x(a)}</string>`).join('')}</array>
  <key>EnvironmentVariables</key>
  <dict><key>JOB_SEARCH_DATA_DIR</key> <string>${x(data)}</string><key>PATH</key> <string>/usr/bin</string></dict>`);
const command = (mod, data, env = true) => `cd '${mod}' && touch '${data}/career/data/scheduled-jobs.json.tick' && ${env ? `JOB_SEARCH_DATA_DIR='${data}/career' OWNBUDDY_DATA_DIR='${data}' ` : ''}'/opt/node/bin/node' 'scheduled-scans-runner.mjs' >/dev/null 2>>'${data}/career/data/scheduled-jobs.log'`;
const scanPlist = (mod, data, env) => wrap(`  <key>Label</key>\n  <string>x</string>
  <key>ProgramArguments</key>
  <array>\n    <string>/bin/sh</string>\n    <string>-c</string>\n    <string>${x(command(mod, data, env))}</string>\n  </array>`);
const plistFor = (id, mod = MODULE, data = DATA) => ({
  [REM]: () => localPlist(['/opt/node/bin/node', `${mod}/local-jobs/interview-reminder.mjs`], `${data}/career`),
  [SCAN]: () => scanPlist(mod, data),
  [WORK]: () => localPlist(['/bin/zsh', '-l', `${mod}/local-jobs/workable-watch.sh`], `${data}/career`),
}[id]());
const cronLine = (mod = MODULE, data = DATA, marker = '# ownbuddy recurring scan') => `*/15 * * * * ${command(mod, data).replace(/%/g, '\\%')} ${marker}`;

const ok = { code: 0, stdout: '', stderr: '' };
const gone = { code: 113, stdout: '', stderr: 'Could not find service' };

// A Mac where nothing is set up. installed: { [id]: { loaded, text, old } }
function facts(installed = {}, extra = {}) {
  const print = {};
  const plists = {};
  for (const id of JOB_IDS) {
    for (const l of labelsOf(id)) { print[l] = gone; plists[l] = null; }
    for (const spec of [installed[id] ?? []].flat()) {
      const label = labelsOf(id)[spec.old ? 1 : 0];
      if (spec.loaded !== false) print[label] = spec.print ?? ok;
      if (spec.text !== false) plists[label] = { text: spec.text === undefined ? plistFor(id, spec.mod, spec.data) : spec.text };
    }
  }
  const present = new Set([MODULE, DATA, ...JOB_IDS.flatMap(() => ['local-jobs/interview-reminder.mjs', 'local-jobs/workable-watch.sh', 'scheduled-scans-runner.mjs'].map((p) => `${MODULE}/${p}`))]);
  return {
    platform: 'darwin', env: {}, now: NOW, zone: ZONE, careerOn: true, alertsOn: true,
    copy: { moduleDir: MODULE, dataDir: DATA, defaultDataDir: DATA },
    exists: (p) => present.has(p), print, plists, disabled: ok, crontab: { code: 1, stdout: '', stderr: 'no crontab for sam' },
    marks: {}, files: {}, scans: { jobs: [{ status: 'active', nextRunAt: '2026-12-26T09:00:00Z' }], runs: [] },
    ...extra,
  };
}
const all = { [REM]: {}, [SCAN]: {}, [WORK]: {} };
const one = (id, f) => jobStates(f).find((s) => s.id === id);
const off = { turnOn: false, turnOff: false, fix: false };
const TURN_ON = { ...off, turnOn: true };
const TURN_OFF = { ...off, turnOff: true };

test('the job files read back with their paths, escaped marks and all', () => {
  for (const id of JOB_IDS) {
    const job = readPlist(id, plistFor(id));
    assert.ok(job.program.startsWith(`${MODULE}/`), id);
    assert.equal(job.data, `${DATA}/career`, id);
  }
  assert.equal(readCrontab(`MAILTO=""\n${cronLine()}\n`)[0].job.program, `${MODULE}/scheduled-scans-runner.mjs`);
  assert.equal(readCrontab(cronLine())[0].job.data, `${DATA}/career`);
  // Set up from a terminal: no data folder in the command, so the tick file tells it.
  assert.equal(readPlist(SCAN, scanPlist(MODULE, DATA, false)).data, `${DATA}/career`);
});

test('J1 nothing set up: all off, each may be turned on, Workable not shown', () => {
  const s = jobStates(facts());
  assert.deepEqual(s.map((r) => r.id), JOB_IDS);
  for (const r of s) {
    assert.deepEqual([r.on, r.owner, r.controls, r.reasons, r.next], [false, 'none', TURN_ON, [], null], r.id);
  }
  assert.deepEqual(s.map((r) => r.shown), [true, true, false]);
  assert.equal(one(WORK, facts({}, { files: { [WORK]: NOW - 1000 } })).shown, true, 'was on before');
});

test('J2 J3 J4 on and mine: may only be turned off; the others stay as they are', () => {
  for (const r of jobStates(facts(all))) {
    assert.deepEqual([r.on, r.owner, r.oldName, r.controls, r.shown], [true, 'mine', false, TURN_OFF, true], r.id);
  }
  assert.deepEqual(jobStates(facts({ [REM]: {} })).map((r) => r.on), [true, false, false]);
  const unloaded = one(REM, facts({ [REM]: { loaded: false } }));
  assert.deepEqual([unloaded.on, unloaded.owner, unloaded.controls], [false, 'mine', TURN_ON]);
});

test('J5 old name, alone and together with the new one', () => {
  for (const id of JOB_IDS) {
    for (const installed of [{ old: true }, [{}, { old: true }]]) {
      const r = one(id, facts({ [id]: installed }));
      assert.deepEqual([r.on, r.owner, r.oldName, r.controls], [true, 'mine', true, TURN_OFF], id);
      assert.ok(r.reasons.includes('old-name'));
    }
  }
  const mixed = one(REM, facts({ [REM]: [{}, { old: true, mod: '/Users/sam/other/m', data: '/Users/sam/other/data' }] }, { exists: () => true }));
  assert.deepEqual([mixed.owner, mixed.controls], ['other', off], 'another copy under the old name: hands off');
});

test('J6 moved folder: needs a fix', () => {
  const was = '/Users/sam/old place/ownbuddy';
  for (const id of JOB_IDS) {
    const r = one(id, facts({ [id]: { mod: `${was}/m`, data: `${was}/data` } }));
    assert.deepEqual([r.on, r.owner, r.next, r.controls], [true, 'moved', null, { turnOn: false, turnOff: true, fix: true }], id);
    assert.ok(r.reasons.includes('moved'));
  }
  const unloaded = one(REM, facts({ [REM]: { loaded: false, mod: `${was}/m`, data: DATA } }));
  assert.deepEqual(unloaded.controls, { turnOn: false, turnOff: false, fix: true });
  // With a data folder of its own, a missing data folder elsewhere is not ours to take.
  const own = facts({ [REM]: { mod: `${was}/m`, data: `${was}/data` } }, { copy: { moduleDir: MODULE, dataDir: '/Users/sam/mine', defaultDataDir: DATA } });
  assert.equal(one(REM, own).owner, 'other');
});

test('J7 last run: never, running, ok, failed, and before the first mark', () => {
  const start = NOW - 3600000;
  const cases = [
    [{}, { state: 'never', at: null, code: null }],
    [{ marks: { [REM]: { pid: 9, start, end: start + 5, code: 0 } } }, { state: 'ok', at: start, code: 0 }],
    [{ marks: { [REM]: { pid: 9, start: new Date(start).toISOString(), end: start + 5, code: 1 } } }, { state: 'failed', at: start, code: 1 }],
    [{ marks: { [REM]: { pid: 9, start, alive: true } } }, { state: 'running', at: start, code: null }],
    [{ marks: { [REM]: { pid: 9, start, alive: false } } }, { state: 'failed', at: start, code: null }],
    [{ marks: { [REM]: { pid: 9, start: NOW - 3 * 3600000, alive: true } } }, { state: 'failed', at: NOW - 3 * 3600000, code: null }],
    [{ files: { [REM]: start } }, { state: 'unknown', at: start, code: null }],
  ];
  for (const [extra, want] of cases) assert.deepEqual(one(REM, facts({ [REM]: {} }, extra)).lastRun, { ...want, reason: '' });
  const printed = (code) => one(REM, facts({ [REM]: { print: { ...ok, stdout: `\tstate = waiting\n\tlast exit code = ${code}\n` } } }));
  assert.equal(printed(0).lastRun.state, 'ok');
  assert.deepEqual([printed(2).lastRun.state, printed(2).lastRun.code], ['failed', 2]);
  assert.equal(printed('(never exited)').lastRun.state, 'never');
  assert.ok(printed(2).reasons.includes('last-run-failed'));
  assert.ok(one(REM, facts({ [REM]: {} })).reasons.includes('never-ran'));
});

test('J7 a saved search that failed shows, although the later check ended well', () => {
  const scans = { jobs: [{ status: 'active' }], runs: [{ state: 'success', at: '2026-12-25T08:00:00Z' }, { state: 'failed', at: '2026-12-26T08:00:00Z', reason: 'timeout' }] };
  const r = one(SCAN, facts({ [SCAN]: {} }, { scans, marks: { [SCAN]: { start: NOW - 60000, end: NOW - 59000, code: 0 } } }));
  assert.deepEqual(r.lastRun, { state: 'failed', at: at('2026-12-26T08:00:00Z'), code: null, reason: 'timeout' });
});

test('J9 J13 J14 reasons only while on', () => {
  const extra = { alertsOn: false, careerOn: false, scans: { jobs: [], runs: [] } };
  const on = jobStates(facts(all, extra));
  assert.ok(on[0].reasons.includes('alerts-off'));
  assert.ok(on.every((r) => r.reasons.includes('job-hunt-off')));
  assert.ok(on[1].reasons.includes('no-saved-searches'));
  assert.equal(on[1].next, null);
  assert.deepEqual(on[0].controls, TURN_OFF);
  assert.deepEqual(jobStates(facts({}, extra)).flatMap((r) => r.reasons), []);
  const paused = one(SCAN, facts({ [SCAN]: {} }, { scans: { jobs: [{ status: 'paused' }, { status: 'deleted' }], runs: [] } }));
  assert.ok(paused.reasons.includes('all-paused'));
});

test('J10 a job the Mac has switched off is named, for words only', () => {
  const disabled = { code: 0, stdout: `\t"${labelsOf(REM)[0]}" => disabled\n`, stderr: '' };
  const r = one(REM, facts({}, { disabled }));
  assert.deepEqual([r.reasons, r.controls], [['refused'], TURN_ON]);
});

test('J11 a command that fails or is slow, and odd files: unknown, no switch, no throw', () => {
  for (const print of [{ failed: 'timeout' }, { code: 1, stdout: '', stderr: 'boom' }]) {
    const r = one(REM, facts({ [REM]: { print } }));
    assert.deepEqual([r.on, r.controls], [null, off]);
    assert.ok(r.reasons.includes('unreadable'));
  }
  for (const text of [null, '', 'bplist00\u0000', '<plist></plist>', `<plist>${'<array>'.repeat(5)}</plist>`, 'x'.repeat(70000)]) {
    for (const id of JOB_IDS) {
      const r = one(id, facts({ [id]: { text } }));
      assert.deepEqual([r.owner, r.controls], ['unknown', off], `${id}: ${String(text).slice(0, 20)}`);
    }
  }
  assert.deepEqual(one(REM, facts({ [REM]: { text: false } })).controls, off, 'running without a file');
});

test('J12 Linux: Mac jobs have no switch, saved searches work from the crontab', () => {
  const linux = (stdout, extra = {}) => jobStates(facts({}, { platform: 'linux', print: {}, plists: {}, crontab: { code: 0, stdout, stderr: '' }, ...extra }));
  const [rem, scan, work] = linux(`5 4 * * * /usr/bin/true\n${cronLine()}\n`);
  for (const r of [rem, work]) assert.deepEqual([r.supported, r.on, r.controls, r.reasons], [false, false, off, ['mac-only']]);
  assert.deepEqual([scan.on, scan.owner, scan.controls], [true, 'mine', TURN_OFF]);
  assert.equal(scan.next, at('2026-12-26T10:15:00Z'));
  const old = linux(cronLine(MODULE, DATA, '# life-ops recurring scan'))[1];
  assert.deepEqual([old.on, old.oldName], [true, true]);
  const both = linux(`${cronLine(MODULE, DATA, '# life-ops recurring scan')}\n${cronLine()}`)[1];
  assert.deepEqual([both.owner, both.oldName], ['mine', true]);
  assert.equal(linux(`# ${cronLine()}`)[1].on, false, 'commented out');
  assert.deepEqual(linux('', { crontab: { code: 1, stdout: '', stderr: 'no crontab for sam' } })[1].controls, TURN_ON);
  assert.deepEqual(linux('', { crontab: { code: 1, stdout: '', stderr: 'permission denied' } })[1].controls, off);
  assert.equal(linux('', { crontab: { failed: 'error' } })[1].on, null);
  assert.equal(linux('*/15 * * * * something else # ownbuddy recurring scan')[1].owner, 'unknown');
  assert.equal(linux(`${'x'.repeat(9000)} # ownbuddy recurring scan`)[1].owner, 'unknown');
  assert.equal(linux(cronLine('/Users/sam/gone/m', '/Users/sam/gone/data'))[1].owner, 'moved');
  assert.deepEqual(jobStates(facts({}, { platform: 'win32' })).map((r) => r.reasons), [['unsupported'], ['unsupported'], ['unsupported']]);
});

test('J16 another copy and a test copy: no switch', () => {
  const elsewhere = { mod: '/Users/sam/real/m', data: '/Users/sam/real/data' };
  for (const id of JOB_IDS) {
    const r = one(id, facts({ [id]: elsewhere }, { exists: () => true }));
    assert.deepEqual([r.on, r.owner, r.controls, r.next, r.lastRun.state], [true, 'other', off, null, 'unknown'], id);
    assert.deepEqual(r.reasons.filter((c) => c === 'other-copy'), ['other-copy']);
    const sameProgram = one(id, facts({ [id]: { data: '/Users/sam/real/data' } }));
    assert.equal(sameProgram.owner, 'other', `${id}: my program, other data`);
  }
  for (const installed of [all, {}]) {
    for (const r of jobStates(facts(installed, { env: { OWNBUDDY_JOBS: '0' } }))) {
      assert.deepEqual([r.owner, r.controls], ['other', off]);
      assert.ok(r.reasons.includes('test-copy'));
    }
  }
});

test('next reminder time: around 9:00, 18:00, midnight and both clock changes', () => {
  const next = (now, zone = ZONE) => new Date(one(REM, facts({ [REM]: {} }, { now: at(now), zone })).next).toISOString();
  const table = [
    ['2026-12-26T07:59:00Z', '2026-12-26T08:00:00.000Z'],
    ['2026-12-26T08:00:00Z', '2026-12-26T17:00:00.000Z'],
    ['2026-12-26T17:00:00Z', '2026-12-27T08:00:00.000Z'],
    ['2026-12-26T22:59:00Z', '2026-12-27T08:00:00.000Z'], // 23:59 in Berlin
    ['2026-12-26T23:00:00Z', '2026-12-27T08:00:00.000Z'], // midnight
    ['2026-12-31T20:00:00Z', '2027-01-01T08:00:00.000Z'],
    ['2027-03-27T20:00:00Z', '2027-03-28T07:00:00.000Z'], // summer time starts that night
    ['2026-10-24T20:00:00Z', '2026-10-25T08:00:00.000Z'], // and ends
  ];
  for (const [now, want] of table) assert.equal(next(now), want, now);
  assert.equal(next('2026-12-26T12:00:00Z', 'Asia/Kolkata'), '2026-12-26T12:30:00.000Z');
});

test('next saved search and next Workable run', () => {
  const scanNext = (nextRunAt) => one(SCAN, facts({ [SCAN]: {} }, { scans: { jobs: [{ status: 'active', nextRunAt }], runs: [] } })).next;
  assert.equal(scanNext('2026-12-26T09:00:00Z'), at('2026-12-26T10:15:00Z'), 'overdue: the next check');
  assert.equal(scanNext('2026-12-26T23:50:00Z'), at('2026-12-27T00:00:00Z'));
  assert.equal(scanNext('2026-12-27T06:30:00Z'), at('2026-12-27T06:30:00Z'));
  assert.equal(one(SCAN, facts({ [SCAN]: {} }, { scans: null })).next, at('2026-12-26T10:15:00Z'));
  const workNext = (start) => one(WORK, facts({ [WORK]: {} }, { marks: { [WORK]: { start, end: start, code: 0 } } })).next;
  assert.equal(workNext(NOW - 3600000), NOW + 3600000);
  assert.equal(workNext(NOW - 3 * 3600000), null, 'slept through it: not known');
});

test('hostile text is read fast and never throws', () => {
  const n = 60000;
  const shapes = [' '.repeat(n), '<string>'.repeat(n / 8), "cd '".repeat(n / 4), " cd 'a".repeat(n / 6), '&'.repeat(n), "touch '".repeat(n / 7),
    'last exit code = '.repeat(n / 17), '\n'.repeat(n), " JOB_SEARCH_ROOT='".repeat(n / 18)];
  for (const s of shapes) {
    const t0 = performance.now();
    const plist = `<plist><key>ProgramArguments</key><array><string>-c</string><string>cd '/a' 'scheduled-scans-runner.mjs' ${s}</string></array></plist>`;
    for (const id of JOB_IDS) { readPlist(id, plist); readPlist(id, `<plist>${s}</plist>`); }
    readCrontab(`${s} # ownbuddy recurring scan`);
    readCrontab(`${s}\n`.repeat(4));
    jobStates(facts({ [REM]: { print: { ...ok, stdout: s }, text: s } }, { disabled: { ...ok, stdout: s } }));
    assert.ok(performance.now() - t0 < 1500, s.slice(0, 20));
  }
});

test('the reason of a failed search is one of a few known codes, never its text', () => {
  const known = {
    'Scanner timed out after 25 minutes.': 'timeout', 'Scanner stopped by SIGTERM.': 'stopped',
    'Scheduled scans require title keywords in the job or portals.yml title_filter.positive.': 'no-words',
    'Fatal: TypeError: fetch failed': 'network', 'Error: getaddrinfo ENOTFOUND example.test': 'network',
    'ENOSPC: no space left on device, write': 'disk-full', "EACCES: permission denied, open '/Users/sam/x'": 'not-allowed',
    "ENOENT: no such file or directory, open '/Users/sam/career/portals.yml'": 'no-settings', 'portals.yml must contain a mapping': 'bad-settings',
  };
  for (const [message, code] of Object.entries(known)) assert.equal(reasonOf(message), code, message);
  for (const odd of ['Scan failed', 'scanner exit 2', '/Users/sam/secret', '', null, undefined, 7]) assert.equal(reasonOf(odd), '', String(odd));
});

test('a search that failed and ended the runner with a code still gets its date and reason', () => {
  const start = NOW - 60000;
  const scans = (when) => ({ jobs: [{ status: 'active' }], runs: [{ state: 'failed', at: new Date(when).toISOString(), reason: 'network' }] });
  const mark = { [SCAN]: { start, end: start + 5000, code: 1 } };
  assert.deepEqual(one(SCAN, facts({ [SCAN]: {} }, { marks: mark, scans: scans(start + 4000) })).lastRun, { state: 'failed', at: start + 4000, code: 1, reason: 'network' });
  // A saved failure from before this run is not why this run failed.
  assert.deepEqual(one(SCAN, facts({ [SCAN]: {} }, { marks: mark, scans: scans(start - 3600000) })).lastRun, { state: 'failed', at: start, code: 1, reason: '' });
});

test('a row of another copy has that reason only, none of this copy\'s warnings', () => {
  const extra = { alertsOn: false, careerOn: false, scans: { jobs: [], runs: [] } };
  const theirs = facts({ [REM]: { mod: '/Users/sam/other/career-module', data: '/Users/sam/other/data' }, [SCAN]: { mod: '/Users/sam/other/career-module', data: '/Users/sam/other/data' } }, extra);
  theirs.exists = () => true;
  for (const id of [REM, SCAN]) assert.deepEqual(one(id, theirs).reasons, ['other-copy'], id);
  for (const s of jobStates(facts(all, { ...extra, env: { OWNBUDDY_JOBS: '0' } }))) assert.deepEqual(s.reasons, ['test-copy'], s.id);
});

test('a good mark does not hide that launchd\'s last run failed', () => {
  const printed = (code) => ({ print: { ...ok, stdout: `\tlast exit code = ${code}\n` } });
  const good = (id, age, files) => {
    const start = NOW - age;
    return one(id, facts({ [id]: printed(78) }, { marks: { [id]: { start, end: start + 1000, code: 0 } }, files: files === undefined ? {} : { [id]: start + files } })).lastRun;
  };
  const hour = 3600000;
  // The mark is older than the time between two runs: launchd has run since, and that run failed.
  for (const [id, age] of [[REM, 10 * hour], [WORK, 3 * hour], [SCAN, 20 * 60000]]) assert.deepEqual([good(id, age).state, good(id, age).code], ['failed', 78], id);
  // Something was written to the job's files after the good run ended: a later run.
  assert.equal(good(WORK, 60000, 30000).state, 'failed');
  // A young mark with nothing written after it: a run by hand after the failure. The old code does not count.
  for (const id of JOB_IDS) assert.equal(good(id, 60000, 500).state, 'ok', id);
});
