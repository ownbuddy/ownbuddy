// Reading and switching the background jobs. A made-up computer in memory and a temp home: the real launchctl, crontab,
// installers and LaunchAgents folder are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { isChanging, readJobs, runCommand, setJob, READ_TIMEOUT_MS } from '../src/run/jobs-exec.mjs';
import { JOB_IDS, labelsOf } from '../src/data/own-jobs.mjs';
import { guardFolder } from '../src/run/exec.mjs';

const [REM, SCAN, WORK] = JOB_IDS;
const PROGRAM = { [REM]: 'local-jobs/interview-reminder.mjs', [SCAN]: 'scheduled-scans-runner.mjs', [WORK]: 'local-jobs/workable-watch.sh' };
const NOW = Date.parse('2026-12-26T10:07:00Z');
const OK = { code: 0, stdout: '', stderr: '', failed: false };
const NOT_LOADED = { code: 113, stdout: '', stderr: 'Could not find service', failed: false };
const BROKEN = { code: null, stdout: '', stderr: '', failed: true };
const MARKER = 'zebra-marker'; // part of every folder name here: it must never come back in an answer

function computer(t, { platform = 'darwin', on = [] } = {}) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  const home = join(temp.base, `home-${MARKER}`);
  const rootDir = join(temp.base, `root-${MARKER}`);
  const dataDir = join(temp.base, `data-${MARKER}`);
  const moduleDir = join(rootDir, 'job-search'); // the folder name jobs-exec gets from scripts.mjs
  const agents = join(home, 'Library', 'LaunchAgents');
  for (const d of [agents, join(dataDir, 'career', 'data')]) mkdirSync(d, { recursive: true });
  writeFiles(moduleDir, Object.fromEntries(Object.values(PROGRAM).map((p) => [p, ''])));
  const calls = [];
  const loaded = new Set();
  const state = { cron: '', disabled: '', installer: null };
  const command = `cd '${moduleDir}' && JOB_SEARCH_DATA_DIR='${dataDir}/career' '/opt/node' '${PROGRAM[SCAN]}'`;
  const plist = (id, mod = moduleDir, data = dataDir) => {
    const args = id === SCAN ? ['/bin/sh', '-c', command.replace(moduleDir, mod).replace(`${dataDir}/career`, `${data}/career`)] : ['/opt/node', `${mod}/${PROGRAM[id]}`];
    return `<plist><dict><key>ProgramArguments</key><array>${args.map((a) => `<string>${a.replaceAll('&', '&amp;')}</string>`).join('')}</array><key>JOB_SEARCH_DATA_DIR</key> <string>${data}/career</string></dict></plist>`;
  };
  const turn = (id, want, mod) => {
    const label = labelsOf(id)[0];
    if (platform === 'linux') { state.cron = want ? `*/15 * * * * ${command} # ownbuddy recurring scan\n` : ''; return; }
    if (want) { loaded.add(label); writeFileSync(join(agents, `${label}.plist`), plist(id, mod)); return; }
    for (const l of labelsOf(id)) { loaded.delete(l); rmSync(join(agents, `${l}.plist`), { force: true }); }
  };
  const exec = async (program, args, extra) => {
    calls.push({ program, args, ...extra });
    if (program === '/bin/launchctl' && args[0] === 'print') return loaded.has(args[1].split('/').pop()) ? OK : NOT_LOADED;
    if (program === '/bin/launchctl' && args[0] === 'print-disabled') return { ...OK, stdout: state.disabled };
    if (program === '/usr/bin/crontab') return state.cron ? { ...OK, stdout: state.cron } : { ...OK, code: 1, stderr: 'no crontab for sam' };
    const want = !args.includes('remove') && !args.includes('--remove');
    const id = program === '/bin/sh' ? SCAN : args.at(-1);
    if (state.installer) return state.installer({ id, want, turn });
    turn(id, want);
    return OK;
  };
  for (const id of on) turn(id, true);
  const opts = { rootDir, dataDir, home, exec, env: {}, platform, uid: 501, now: () => NOW, zone: 'Europe/Berlin', alive: () => false, runScript: async () => ({ ok: false, stdout: '' }) };
  const installs = () => calls.filter((c) => c.program === '/bin/sh' || c.program === '/bin/zsh');
  return { temp, home, rootDir, dataDir, moduleDir, agents, calls, loaded, state, opts, turn, plist, installs };
}
const one = async (c, id) => (await readJobs(c.opts)).find((s) => s.id === id);
const clean = (value, c) => {
  const text = JSON.stringify(value);
  for (const word of [MARKER, c.temp.base, 'LaunchAgents', 'Could not']) assert.ok(!text.includes(word), `${word} in ${text}`);
};

test('opening on a Mac only prints: each label once and print-disabled, five seconds each', async (t) => {
  const c = computer(t, { on: [REM, WORK] });
  const states = await readJobs(c.opts);
  assert.deepEqual(states.map((s) => [s.id, s.on, s.owner]), [[REM, true, 'mine'], [SCAN, false, 'none'], [WORK, true, 'mine']]);
  assert.deepEqual(c.calls.map((x) => [x.program, ...x.args]).sort(), [
    ...JOB_IDS.flatMap(labelsOf).map((l) => ['/bin/launchctl', 'print', `gui/501/${l}`]),
    ['/bin/launchctl', 'print-disabled', 'gui/501'],
  ].sort());
  assert.ok(c.calls.every((x) => x.timeoutMs === READ_TIMEOUT_MS && x.killSignal === 'SIGKILL'));
  clean(states, c);
});

test('opening on Linux only lists the crontab; another system runs nothing', async (t) => {
  const c = computer(t, { platform: 'linux', on: [SCAN] });
  assert.equal((await one(c, SCAN)).on, true);
  assert.deepEqual(c.calls.map((x) => [x.program, ...x.args]), [['/usr/bin/crontab', '-l']]);
  c.calls.length = 0;
  await readJobs({ ...c.opts, platform: 'win32' });
  assert.deepEqual(c.calls, []);
});

test('the commands start at the same time and do not wait for each other', async (t) => {
  const c = computer(t);
  const waiting = [];
  const read = readJobs({ ...c.opts, exec: () => new Promise((done) => waiting.push(done)) });
  assert.equal(waiting.length, 7);
  waiting.forEach((done) => done(NOT_LOADED));
  assert.equal((await read).length, 3);
});

test('marks, run times, saved searches and settings reach the states', async (t) => {
  const c = computer(t, { on: [REM, SCAN] });
  writeFiles(c.dataDir, {
    'ui-state/jobs/interview-reminder.json': JSON.stringify({ pid: 7, start: '2026-12-26T09:00:00Z' }),
    'ui-state/settings.json': JSON.stringify({ alerts: { on: false }, modules: { career: false, home: true, letters: true } }),
    'career/data/workable-watch.log': 'x',
    'career/data/scheduled-jobs.json.tick': '',
  });
  const scans = { ok: true, jobs: [{ status: 'paused', startAt: '2026-12-01T00:00:00Z', name: MARKER }], runs: [{ state: 'failed', at: '2026-12-26T09:00:00Z', message: `Scanner timed out after 25 minutes. /x/${MARKER}` }] };
  const [rem, scan, work] = await readJobs({ ...c.opts, alive: (pid) => pid === 7, runScript: async (o) => {
    assert.equal(o.timeoutMs, READ_TIMEOUT_MS);
    return { ok: true, stdout: JSON.stringify(scans) };
  } });
  assert.equal(rem.lastRun.state, 'running');
  assert.ok(rem.reasons.includes('alerts-off') && rem.reasons.includes('job-hunt-off'));
  assert.ok(scan.reasons.includes('all-paused') && scan.reasons.includes('last-run-failed'));
  assert.equal(scan.lastRun.reason, 'timeout');
  assert.equal(work.shown, true);
  clean([rem, scan, work], c);
});

test('a slow or broken command gives unknown and no switch', async (t) => {
  const c = computer(t);
  for (const exec of [async () => BROKEN, async () => { throw new Error(`no ${MARKER}`); }]) {
    const states = await readJobs({ ...c.opts, exec });
    for (const s of states) {
      assert.equal(s.on, null);
      assert.deepEqual(s.controls, { turnOn: false, turnOff: false, fix: false });
    }
    clean(states, c);
  }
});

test('a job file that cannot be read gives no switch', async (t) => {
  const c = computer(t, { on: [REM] });
  const file = join(c.agents, `${labelsOf(REM)[0]}.plist`);
  rmSync(file);
  mkdirSync(file);
  assert.equal((await one(c, REM)).owner, 'unknown');
  assert.deepEqual(await setJob(REM, false, c.opts).then((r) => [r.ok, r.reason]), [false, 'not-allowed']);
  assert.deepEqual(c.installs(), []);
});

test('turning on and off names one job only, with the data folder of this copy', async (t) => {
  for (const [id, program, on, off] of [
    [REM, '/bin/zsh', ['local-jobs/install-launchd.sh', REM], ['local-jobs/install-launchd.sh', '--remove', REM]],
    [WORK, '/bin/zsh', ['local-jobs/install-launchd.sh', WORK], ['local-jobs/install-launchd.sh', '--remove', WORK]],
    [SCAN, '/bin/sh', ['scripts/install-scan-schedule.sh'], ['scripts/install-scan-schedule.sh', 'remove']],
  ]) {
    const c = computer(t);
    for (const [want, words] of [[true, on], [false, off]]) {
      c.calls.length = 0;
      const r = await setJob(id, want, c.opts);
      assert.deepEqual([r.ok, r.reason, r.state.on], [true, null, want], `${id} ${want}`);
      const [run, ...more] = c.installs();
      assert.equal(more.length, 0);
      assert.deepEqual([run.program, ...run.args], [program, join(c.moduleDir, words[0]), ...words.slice(1)]);
      assert.equal(run.env.HOME, c.home);
      assert.equal(run.env.OWNBUDDY_DATA_DIR, c.dataDir);
      assert.equal(run.env.JOB_SEARCH_DATA_DIR, join(c.dataDir, 'career'));
      assert.equal(run.killSignal, 'SIGTERM');
      clean(r, c);
    }
  }
});

test('already as wanted: nothing is started, also under the old name', async (t) => {
  const c = computer(t, { on: [REM] });
  assert.equal((await setJob(REM, true, c.opts)).ok, true);
  assert.equal((await setJob(WORK, false, c.opts)).ok, true);
  const old = labelsOf(WORK)[1];
  c.loaded.add(old);
  writeFileSync(join(c.agents, `${old}.plist`), c.plist(WORK));
  assert.equal((await setJob(WORK, true, c.opts)).ok, true);
  assert.deepEqual(c.installs(), []);
});

test('a moved job is fixed by turning it on again', async (t) => {
  const c = computer(t);
  c.turn(REM, true, join(c.temp.base, 'gone'));
  assert.equal((await one(c, REM)).controls.fix, true);
  const r = await setJob(REM, true, c.opts);
  assert.deepEqual([r.ok, r.state.owner, c.installs().length], [true, 'mine', 1]);
});

test('not allowed: unknown words, another copy, a test copy, a system without the job', async (t) => {
  const c = computer(t);
  for (const [id, on] of [['nope', true], ['../x', true], [REM, 'yes']]) assert.deepEqual(await setJob(id, on, c.opts), { ok: false, state: null, reason: 'not-allowed' });
  assert.deepEqual(c.calls, []);
  writeFiles(c.temp.base, { [`other/${PROGRAM[REM]}`]: '' });
  c.turn(REM, true, join(c.temp.base, 'other'));
  for (const [id, on, extra] of [[REM, false, {}], [WORK, true, { env: { OWNBUDDY_JOBS: '0' } }], [WORK, true, { platform: 'linux' }]]) {
    const r = await setJob(id, on, { ...c.opts, ...extra });
    assert.deepEqual([r.ok, r.reason], [false, 'not-allowed']);
    clean(r, c);
  }
  assert.deepEqual(c.installs(), []);
});

test('a double press, or two tabs: one change, the other hears busy', async (t) => {
  const c = computer(t);
  const [first, second] = await Promise.all([setJob(REM, true, c.opts), setJob(REM, true, c.opts)]);
  assert.deepEqual([first.ok, second.ok, second.reason, c.installs().length], [true, false, 'busy', 1]);
  assert.equal(isChanging(REM), false);
});

test('busy while the schedule is being set up, for the saved searches only', async (t) => {
  const c = computer(t);
  const opts = { ...c.opts, scheduleBusy: () => true };
  assert.equal((await setJob(SCAN, true, opts)).reason, 'busy');
  assert.deepEqual(c.installs(), []);
  assert.equal((await setJob(REM, true, opts)).ok, true);
});

test('a script that says success while the state says off is reported as failed', async (t) => {
  const c = computer(t);
  c.state.installer = () => ({ ...OK, stdout: 'loaded' });
  const r = await setJob(REM, true, c.opts);
  assert.deepEqual([r.ok, r.reason, r.state.on], [false, 'failed', false]);
});

test('the state decides also when the script reports a problem', async (t) => {
  const c = computer(t);
  c.state.installer = ({ id, want, turn }) => { turn(id, want); return { ...OK, code: 1 }; };
  assert.equal((await setJob(REM, true, c.opts)).ok, true);
});

test('a refusal leaves the switch off, or on, and says refused', async (t) => {
  const c = computer(t);
  c.state.installer = () => ({ ...OK, code: 1, stderr: `Operation not permitted: ${c.home}` });
  c.state.disabled = `disabled services = {\n\t"${labelsOf(REM)[0]}" => disabled\n}`;
  const on = await setJob(REM, true, c.opts);
  assert.deepEqual([on.ok, on.reason, on.state.on], [false, 'refused', false]);
  clean(on, c);
  c.turn(WORK, true);
  const off = await setJob(WORK, false, c.opts);
  assert.deepEqual([off.ok, off.reason, off.state.on], [false, 'refused', true]);
  c.state.installer = () => BROKEN;
  assert.equal((await setJob(WORK, false, c.opts)).reason, 'failed');
});

test('while tests run: no exec or a real folder is refused before anything starts', async (t) => {
  const c = computer(t);
  const { exec, ...without } = c.opts;
  await assert.rejects(readJobs(without), /Refusing/);
  await assert.rejects(setJob(REM, true, without), /Refusing/);
  // The check that copies GitHub gives a home folder inside the temporary folder, so homedir() counts only when it is real.
  const real = guardFolder(homedir(), process.env) ? [{ home: homedir() }, { home: undefined, env: {} }] : [];
  for (const extra of [...real, { home: process.cwd() }, { rootDir: process.cwd() }, { dataDir: process.cwd() }]) {
    await assert.rejects(setJob(REM, true, { ...c.opts, ...extra }), /Refusing/);
  }
  assert.deepEqual(c.calls, []);
  assert.equal(isChanging(REM), false);
});

test('the real command runner never starts a system program in tests, and maps its ends', async (t) => {
  assert.equal((await runCommand('/bin/sh', ['-c', 'true'])).failed, true);
  assert.equal((await runCommand(process.execPath, ['-e', 'process.exit(113)'], { timeoutMs: 20000 })).code, 113);
  assert.equal((await runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 100 })).failed, true);
  const c = computer(t);
  const made = join(c.temp.base, 'made-up');
  writeFileSync(made, '#!/bin/sh\necho hello\n');
  chmodSync(made, 0o755);
  assert.equal((await runCommand(made, [], { timeoutMs: 20000 })).stdout, 'hello\n');
  assert.equal((await runCommand(join(c.temp.base, 'none'), [])).failed, true);
});

test('a data folder reached through a link, with no career folder yet, is still ours after turning a job on', async (t) => {
  for (const id of JOB_IDS) {
    for (const named of ['the link', 'the real folder']) { // an installer may write either
      const c = computer(t);
      rmSync(join(c.dataDir, 'career'), { recursive: true });
      const link = join(c.temp.base, 'linked-data');
      symlinkSync(c.dataDir, link);
      c.state.installer = () => {
        c.loaded.add(labelsOf(id)[0]);
        writeFileSync(join(c.agents, `${labelsOf(id)[0]}.plist`), c.plist(id, c.moduleDir, named === 'the link' ? link : realpathSync(c.dataDir)));
        return OK;
      };
      const r = await setJob(id, true, { ...c.opts, dataDir: link });
      assert.deepEqual([r.ok, r.state.owner], [true, 'mine'], `${id}, ${named}`);
    }
  }
});

test('a module folder named through a link is ours, also when the program is not there', async (t) => {
  for (const id of JOB_IDS) {
    const c = computer(t);
    const link = join(c.temp.base, 'linked-root');
    symlinkSync(c.rootDir, link);
    c.loaded.add(labelsOf(id)[0]);
    writeFileSync(join(c.agents, `${labelsOf(id)[0]}.plist`), c.plist(id, join(link, 'job-search')));
    assert.equal((await one(c, id)).owner, 'mine', id);
    rmSync(join(c.moduleDir, PROGRAM[id]));
    assert.equal((await one(c, id)).owner, 'mine', `${id}, no program`);
  }
});

test('a career folder on a disk that is not plugged in: the job is still ours and can be turned off', async (t) => {
  for (const id of JOB_IDS) {
    const c = computer(t);
    rmSync(join(c.dataDir, 'career'), { recursive: true });
    const disk = join(realpathSync(c.temp.base), 'unplugged'); // the job file names where the link led
    symlinkSync(join(disk, 'career'), join(c.dataDir, 'career'));
    c.loaded.add(labelsOf(id)[0]);
    writeFileSync(join(c.agents, `${labelsOf(id)[0]}.plist`), c.plist(id, c.moduleDir, disk));
    const before = await one(c, id);
    assert.deepEqual([before.owner, before.controls.turnOff], ['mine', true], id);
    const r = await setJob(id, false, c.opts);
    assert.deepEqual([r.ok, r.state.on, c.installs().length], [true, false, 1], id);
  }
});
