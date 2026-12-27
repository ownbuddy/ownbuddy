// Reads and switches the jobs that run by themselves. Only fixed commands: "launchctl print" and "print-disabled" (Mac),
// "crontab -l" (Linux) and the two installers. data/own-jobs.mjs turns the answers into states.
// The text a command writes holds paths: it is read for facts only, never returned, logged or stored.
//
// readJobs(opts) -> [state, state, state] (see own-jobs.mjs)
// setJob(id, on, opts) -> { ok, state: state|null, reason: null|'busy'|'refused'|'not-allowed'|'failed' }
// opts: rootDir, dataDir. For setJob also scheduleBusy(): true while a setup-schedule run is active.
// For tests: exec(program, args, { env, cwd, timeoutMs, killSignal }) -> { code, stdout, stderr, failed }, home, env,
// platform, uid, now(), zone, alive(pid), runScript. While tests run, exec must be given and every folder must be a temp one.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { buildEnv, guardDataFolder, guardFolder, runScript } from './exec.mjs';
import { realOrNull } from './run-support.mjs';
import { JOB_INSTALLERS, jobSearchDirOf } from './scripts.mjs';
import { JOB_IDS, jobStates, labelsOf, reasonOf } from '../data/own-jobs.mjs';
import { readScheduled } from '../data/scan-data.mjs';
import { isOn, readModules } from '../modules.mjs';
import { readAlerts } from '../tasks/alerts.mjs';

export const READ_TIMEOUT_MS = 5000;
const SET_TIMEOUT_MS = 60000; // the installers try a few times, a second apart
const MAX_FILE = 64 * 1024;
const SCAN = 'scheduled-scan';
// The log, tick and state files of each job, inside {DATA}/career/data. The newest one tells when it last ran.
const RUN_FILES = {
  'interview-reminder': ['interview-reminder.log', '.interview-reminder-state.json'],
  [SCAN]: ['scheduled-jobs.json.tick', 'scheduled-jobs.log'],
  'workable-watch': ['workable-watch.log'],
};

// Never rejects. failed: it could not start, was stopped or was too slow, so its exit code says nothing.
export function runCommand(program, args, { env, cwd, timeoutMs = READ_TIMEOUT_MS, killSignal = 'SIGKILL' } = {}) {
  const broken = { code: null, stdout: '', stderr: '', failed: true };
  if (process.env.NODE_TEST_CONTEXT && program !== process.execPath) { // while tests run, the real system is never touched
    const tmp = realOrNull(tmpdir());
    const real = realOrNull(program);
    if (!tmp || !real || !(real + sep).startsWith(tmp + sep)) return Promise.resolve(broken);
  }
  return new Promise((done) => {
    try {
      execFile(program, args, { env, cwd, timeout: timeoutMs, killSignal, maxBuffer: 512 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
        if (err && (err.killed || typeof err.code !== 'number')) return done(broken);
        return done({ code: err ? err.code : 0, stdout, stderr, failed: false });
      });
    } catch { done(broken); }
  });
}

function setUp(opts) {
  const hostEnv = opts.env ?? process.env;
  const home = opts.home ?? (hostEnv.HOME || homedir());
  const { rootDir, dataDir } = opts;
  if (process.env.NODE_TEST_CONTEXT && (!opts.exec || guardFolder(home, process.env) || guardFolder(rootDir, process.env) || guardDataFolder(dataDir, process.env))) {
    throw new Error('Refusing to touch the jobs of this computer while tests run');
  }
  const exec = opts.exec ?? runCommand;
  const env = buildEnv(dataDir, { ...hostEnv, HOME: home }); // the data folder of this copy goes to the installers this way
  const cwd = jobSearchDirOf(rootDir);
  const ask = async (program, args, extra = {}) => {
    try { return await exec(program, args, { env, cwd, timeoutMs: READ_TIMEOUT_MS, killSignal: 'SIGKILL', ...extra }); } catch { return { code: null, stdout: '', stderr: '', failed: true }; }
  };
  return { ...opts, hostEnv, home, ask, moduleDir: cwd, platform: opts.platform ?? process.platform, uid: opts.uid ?? process.getuid?.() };
}

// The real path, through links, also for a folder that is not there: the nearest existing parent, then the rest. A link
// that leads nowhere (a disk that is not plugged in) is followed too, as the job file names where it led.
function real(path, links = 0) {
  const rest = [];
  for (let at = path; at.length <= 4096;) {
    try { return join(realpathSync(at), ...rest); } catch {
      if (links < 8) try { return join(real(resolve(dirname(at), readlinkSync(at)), links + 1), ...rest); } catch { /* not a link */ }
      const up = dirname(at);
      if (up === at) break;
      rest.unshift(basename(at));
      at = up;
    }
  }
  return path;
}

function smallFile(path) {
  const st = statSync(path);
  if (!st.isFile() || st.size > MAX_FILE) throw new Error('not a small file');
  return readFileSync(path, 'utf8');
}

// null: no file. { text: null }: there, but it could not be read.
function readJobFile(path) {
  try { return { text: smallFile(path) }; } catch (e) { return e.code === 'ENOENT' ? null : { text: null }; }
}

function readMark(dataDir, id, alive) {
  try {
    const m = JSON.parse(smallFile(join(dataDir, 'ui-state', 'jobs', `${id}.json`)));
    return { pid: m.pid, start: m.start, end: m.end, code: m.code, alive: Number.isInteger(m.pid) && m.pid > 0 && alive(m.pid) };
  } catch { return null; }
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function lastTime(dataDir, names) {
  let newest = null;
  for (const name of names) {
    try { newest = Math.max(newest ?? 0, statSync(join(dataDir, 'career', 'data', name)).mtimeMs); } catch { /* not there */ }
  }
  return newest;
}

// The saved searches as the Scan page reads them. A run's message can hold paths and names: only its code is kept.
async function readScans({ rootDir, dataDir, runScript: run = runScript }) {
  try {
    const d = await readScheduled({ rootDir, dataDir }, (o) => run({ ...o, timeoutMs: READ_TIMEOUT_MS }));
    if (!d.ok) return null;
    return { jobs: d.jobs.map((j) => ({ status: j.status, nextRunAt: j.nextRunAt, startAt: j.startAt })), runs: d.runs.map((r) => ({ state: r.state, at: r.at, reason: reasonOf(r.message) })) };
  } catch { return null; }
}

async function read(c) {
  const mac = c.platform === 'darwin';
  const labels = mac ? JOB_IDS.flatMap(labelsOf) : [];
  const [printed, disabled, crontab, scans] = await Promise.all([
    Promise.all(labels.map((l) => c.ask('/bin/launchctl', ['print', `gui/${c.uid}/${l}`]))),
    mac ? c.ask('/bin/launchctl', ['print-disabled', `gui/${c.uid}`]) : null,
    c.platform === 'linux' ? c.ask('/usr/bin/crontab', ['-l']) : null,
    readScans(c),
  ]);
  const alive = c.alive ?? processAlive;
  return jobStates({
    platform: c.platform,
    env: { OWNBUDDY_JOBS: c.hostEnv.OWNBUDDY_JOBS },
    now: c.now ? Number(c.now()) : Date.now(),
    zone: c.zone,
    copy: { moduleDir: real(c.moduleDir), dataDir: real(c.dataDir), defaultDataDir: real(join(c.rootDir, 'data')) },
    exists: existsSync,
    real,
    print: Object.fromEntries(labels.map((l, i) => [l, printed[i]])),
    disabled,
    crontab,
    plists: Object.fromEntries(labels.map((l) => [l, readJobFile(join(c.home, 'Library', 'LaunchAgents', `${l}.plist`))])),
    marks: Object.fromEntries(JOB_IDS.map((id) => [id, readMark(c.dataDir, id, alive)])),
    files: Object.fromEntries(JOB_IDS.map((id) => [id, lastTime(c.dataDir, RUN_FILES[id])])),
    scans,
    careerOn: isOn(readModules(c.dataDir), 'career'),
    alertsOn: readAlerts(c.dataDir),
  });
}

export async function readJobs(opts) {
  return read(setUp(opts));
}

// The installer for this one job, with fixed words only.
function installer(c, id, on) {
  if (id === SCAN) return ['/bin/sh', [join(c.moduleDir, JOB_INSTALLERS.scan), ...(on ? [] : ['remove'])]];
  return ['/bin/zsh', [join(c.moduleDir, JOB_INSTALLERS.local), ...(on ? [] : ['--remove']), id]];
}

const changing = new Set(); // one change at a time per job
export const isChanging = (id) => changing.has(id);

export async function setJob(id, on, opts) {
  const answer = (reason, state = null) => ({ ok: reason === null, state, reason });
  if (!JOB_IDS.includes(id) || typeof on !== 'boolean') return answer('not-allowed');
  const c = setUp(opts);
  const stateNow = async () => (await read(c)).find((s) => s.id === id);
  const busy = () => id === SCAN && c.scheduleBusy?.() === true;
  if (changing.has(id) || busy()) return answer('busy', await stateNow());
  changing.add(id); // before the first await, so a second press sees it
  try {
    const before = await stateNow();
    const { supported, owner, controls } = before;
    if (!supported || before.on === null || owner === 'other' || owner === 'unknown') return answer('not-allowed', before);
    if (before.on === on && (!on || owner === 'mine')) return answer(null, before);
    if (!(on ? controls.turnOn || controls.fix : controls.turnOff)) return answer('not-allowed', before);
    if (busy()) return answer('busy', before);
    // What the installer says is not used: the state read afterwards decides.
    const ran = await c.ask(...installer(c, id, on), { timeoutMs: SET_TIMEOUT_MS, killSignal: 'SIGTERM' }); // TERM lets it put the old job back
    const state = await stateNow();
    if (state.on === on && (!on || state.owner === 'mine')) return answer(null, state);
    const refused = on ? state.reasons.includes('refused') : state.on === true && !ran.failed;
    return answer(refused ? 'refused' : 'failed', state);
  } finally {
    changing.delete(id);
  }
}

// Settings, Backups, "Show in Finder": shows one folder. The caller gives only a folder it has just listed. On a Mac it
// is pointed at, never opened (-R), so an app put in its place is never started.
export async function showFolder(path, { exec = runCommand, platform = process.platform } = {}) {
  const program = { darwin: '/usr/bin/open', linux: 'xdg-open' }[platform];
  if (!program) return false;
  const r = await exec(program, platform === 'darwin' ? ['-R', path] : [path], {});
  return !r.failed && r.code === 0;
}
