// A copy of the schedule script in a temp folder, run with a PATH that holds only made-up crontab, launchctl, id, uname
// (and sometimes grep) plus a few harmless tools, and a temp HOME. The real crontab and launchd cannot be reached.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search', 'scripts', 'install-scan-schedule.sh');
const OURS = "*/15 * * * * something # ownbuddy recurring scan";
const OTHER = '0 9 * * * my-own-job';

// o: os, list ('ok' | 'none' | 'broken'), grep ('real' | 'broken'), loaded (launchctl print finds the job), args
function run(o = {}) {
  const { os = 'Linux', list = 'ok', grep = 'real', loaded = false, args = ['remove'], earlier = false, stuck = null } = o;
  const base = mkdtempSync(join(tmpdir(), 'lo-schedule-'));
  const bin = join(base, 'bin');
  const home = join(base, 'home');
  const root = join(base, 'root');
  for (const d of [bin, home, join(root, 'scripts'), join(root, 'lib', 'scheduled')]) mkdirSync(d, { recursive: true });
  copyFileSync(SCRIPT, join(root, 'scripts', 'install.sh'));
  writeFileSync(join(root, 'scheduled-scans-runner.mjs'), '');
  writeFileSync(join(root, 'path-resolver.mjs'), 'export const getJobSearchRoot = () => 1;\n');
  writeFileSync(join(root, 'lib', 'scheduled', 'jobs.mjs'), `export const scheduledStorePath = () => ${JSON.stringify(join(base, 'store', 'jobs.json'))};\n`);
  const fake = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  const real = (name) => spawnSync('/bin/sh', ['-c', `command -pv ${name}`], { encoding: 'utf8' }).stdout.trim();
  for (const t of ['mktemp', 'cat', 'rm', 'dirname', 'mkdir', 'sed', 'cp', 'mv', ...(grep === 'real' ? ['grep'] : [])]) symlinkSync(real(t), join(bin, t));
  symlinkSync(process.execPath, join(bin, 'node'));
  if (grep === 'broken') fake('grep', 'exit 2');
  fake('id', 'echo 501');
  fake('uname', `echo ${os}`);
  fake('sleep', 'exit 0');
  const tab = join(base, 'crontab.txt');
  writeFileSync(tab, earlier ? `${OTHER}\n${OURS.replace('ownbuddy', 'life-ops')}\n` : `${OTHER}\n${OURS}\n`);
  const listing = { ok: `cat '${tab}'`, none: 'echo "no crontab for someone" >&2; exit 1', broken: 'echo "cannot open" >&2; exit 1' }[list];
  fake('crontab', `if [ "$1" = -l ]; then ${listing}; else cat >'${tab}'; echo wrote >>'${base}/writes'; fi`);
  fake('launchctl', `echo "$1" >>'${base}/launchctl'\n${stuck ? `[ "$1" = print ] && case "$2" in *${stuck}*) exit 0 ;; esac\n` : ''}[ "$1" = print ] && exit ${loaded ? 0 : 113}\nexit 0`);
  const plist = join(home, 'Library', 'LaunchAgents', 'io.ownbuddy.scheduled-scan.plist');
  mkdirSync(dirname(plist), { recursive: true });
  const before = join(dirname(plist), 'io.life-ops.scheduled-scan.plist');
  writeFileSync(earlier ? before : plist, 'old');
  const r = spawnSync('/bin/sh', [join(root, 'scripts', 'install.sh'), ...args], { encoding: 'utf8', env: { PATH: bin, HOME: home, TMPDIR: base } });
  const out = {
    status: r.status, err: r.stderr, tab: readFileSync(tab, 'utf8'), wrote: existsSync(join(base, 'writes')), plist: existsSync(plist), before: existsSync(before),
    launchctl: existsSync(join(base, 'launchctl')) ? readFileSync(join(base, 'launchctl'), 'utf8').split('\n').filter(Boolean) : [],
  };
  rmSync(base, { recursive: true, force: true });
  return out;
}

test('Linux remove takes only our line', () => {
  const r = run();
  assert.equal(r.status, 0, r.err);
  assert.equal(r.tab, `${OTHER}\n`);
});

for (const args of [['remove'], []]) {
  const what = args[0] ?? 'install';
  test(`${what}: a failing grep or an unreadable crontab writes nothing`, () => {
    for (const o of [{ grep: 'broken' }, { list: 'broken' }]) {
      const r = run({ ...o, args });
      assert.notEqual(r.status, 0, JSON.stringify(o));
      assert.equal(r.wrote, false, JSON.stringify(o));
      assert.equal(r.tab, `${OTHER}\n${OURS}\n`);
    }
  });
}

test('no crontab is an empty list: install writes our line, remove writes nothing', () => {
  const add = run({ list: 'none', args: [] });
  assert.equal(add.status, 0, add.err);
  assert.match(add.tab, /^\*\/15 [^\n]*# ownbuddy recurring scan\n$/);
  const gone = run({ list: 'none' });
  assert.equal(gone.status, 0, gone.err);
  assert.equal(gone.wrote, false);
});

test('Mac remove: gone from launchd, the file is deleted', () => {
  const r = run({ os: 'Darwin' });
  assert.equal(r.status, 0, r.err);
  assert.deepEqual(r.launchctl, ['bootout', 'print']);
  assert.equal(r.plist, false);
});

test('Mac remove: a job that stays loaded is a failure and keeps the file', () => {
  const r = run({ os: 'Darwin', loaded: true });
  assert.notEqual(r.status, 0);
  assert.match(r.err, /still running/);
  assert.equal(r.plist, true);
});

for (const os of ['Linux', 'Darwin']) {
  test(`${os}: a schedule turned on under the earlier name is replaced by turning on and removed by turning off`, () => {
    const on = run({ os, earlier: true, args: [] });
    assert.equal(on.status, 0, on.err);
    const off = run({ os, earlier: true });
    assert.equal(off.status, 0, off.err);
    if (os === 'Linux') {
      assert.equal(on.tab.match(/recurring scan/g).length, 1);
      assert.match(on.tab, /# ownbuddy recurring scan\n$/);
      assert.equal(off.tab, `${OTHER}\n`);
    } else {
      assert.deepEqual([on.plist, on.before], [true, false]);
      assert.deepEqual([off.plist, off.before], [false, false]);
    }
  });
}

test('Mac remove: a job under the earlier name that launchd keeps stays with its file', () => {
  const r = run({ os: 'Darwin', earlier: true, stuck: 'life-ops' });
  assert.notEqual(r.status, 0);
  assert.equal(r.before, true);
  assert.match(r.err, /still running and was not removed/);
});
