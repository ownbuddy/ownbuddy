// Tests for job-search/local-jobs/install-launchd.sh on a fake repo. Made-up data only. Nothing real is touched: HOME is a
// temp folder, and every run that could change something has made-up launchctl, plutil and sleep first on PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testEnv } from './test-env.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search', 'local-jobs', 'install-launchd.sh');

function fakeRepo(marker) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'launchd-test-')));
  const jobs = join(tmp, 'ownbuddy', 'job-search', 'local-jobs');
  mkdirSync(jobs, { recursive: true });
  mkdirSync(join(tmp, 'ownbuddy', 'data', 'career'), { recursive: true });
  copyFileSync(SCRIPT, join(jobs, 'install-launchd.sh'));
  if (marker !== null) writeFileSync(join(tmp, 'ownbuddy', 'job-search', '.job-search-data'), marker + '\n');
  return { tmp, jobs, co: join(tmp, 'ownbuddy', 'job-search'), data: join(tmp, 'ownbuddy', 'data', 'career') };
}
// The script reads JOB_SEARCH_DATA_DIR before the marker, so a real one in the
// caller's shell must not leak in.
function cleanEnv(f) {
  const env = { ...testEnv(), HOME: f.tmp };
  for (const k of Object.keys(env)) if (k.startsWith('JOB_SEARCH_') || k.startsWith('OWNBUDDY_')) delete env[k];
  return env;
}
// The installer is a zsh script for macOS launchd; Linux CI runners have no zsh.
const NO_ZSH = spawnSync('zsh', ['-c', 'true']).status !== 0 && 'zsh is not installed (macOS-only installer)';
const dry = (f) => spawnSync('zsh', [join(f.jobs, 'install-launchd.sh'), '--dry-run'], { encoding: 'utf8', env: cleanEnv(f) });

test('a relative marker is resolved against the module folder', { skip: NO_ZSH }, () => {
  const f = fakeRepo('../data/career');
  try {
    const r = dry(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`<string>${f.data}</string>`), 'data folder is absolute');
    assert.ok(r.stdout.includes(`${f.data}/data/workable-watch.log`));
    assert.ok(r.stdout.includes(`${f.data}/data/interview-reminder.log`));
    assert.ok(r.stdout.includes(`<key>WorkingDirectory</key> <string>${f.co}</string>`));
    assert.ok(!r.stdout.includes('..'), 'no relative parts are left');
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('an absolute marker still works', { skip: NO_ZSH }, () => {
  const f = fakeRepo(null);
  try {
    writeFileSync(join(f.co, '.job-search-data'), f.data + '\n');
    const r = dry(f);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(`${f.data}/data/workable-watch.log`));
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

test('a marker that points nowhere stops with a clear message', { skip: NO_ZSH }, () => {
  const f = fakeRepo('../data/missing');
  try {
    const r = dry(f);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /Data folder not found/);
  } finally { rmSync(f.tmp, { recursive: true, force: true }); }
});

// A fake repo plus a PATH folder of made-up commands. launchctl writes each call to a log; `bootstrap` fails for the first
// `fails` calls. The login shell that looks for node gets the folder first too, through .zprofile in the temp HOME.
function fakeMac({ fails = 0, files = {}, stuck = null, letsGoAfter = 99, noNode = false } = {}) {
  const f = fakeRepo('../data/career');
  const bin = join(f.tmp, 'bin');
  const agents = join(f.tmp, 'Library', 'LaunchAgents');
  const log = join(f.tmp, 'calls');
  mkdirSync(bin);
  const fake = (name, body) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  const real = (name) => spawnSync('/bin/sh', ['-c', `command -pv ${name}`], { encoding: 'utf8' }).stdout.trim();
  for (const t of ['zsh', 'cat', 'cp', 'mv', 'rm', 'mkdir', 'mktemp', 'head', 'grep']) symlinkSync(real(t), join(bin, t));
  symlinkSync(process.execPath, join(bin, 'node'));
  fake('id', 'echo 501');
  fake('plutil', 'exit 0');
  fake('sleep', `echo sleep >>'${log}'`);
  fake('launchctl', `echo "$*" >>'${log}'
if [ "$1" = print ]; then
  [ -f '${f.tmp}/stuck' ] || exit 113
  case "$2" in *"$(cat '${f.tmp}/stuck')") : ;; *) exit 113 ;; esac
  n=$(cat '${f.tmp}/asked' 2>/dev/null || echo 0); n=$((n+1)); echo $n >'${f.tmp}/asked'
  [ $n -le ${letsGoAfter} ] && exit 0
  exit 113
fi
[ "$1" = bootstrap ] || exit 0
n=$(cat '${f.tmp}/tries' 2>/dev/null || echo 0); n=$((n+1)); echo $n >'${f.tmp}/tries'
[ $n -gt ${fails} ]`);
  if (stuck) writeFileSync(join(f.tmp, 'stuck'), stuck);
  // noNode: the login shell that looks for node sees an empty folder only.
  if (noNode) mkdirSync(join(f.tmp, 'empty'));
  writeFileSync(join(f.tmp, '.zprofile'), noNode ? `export PATH='${join(f.tmp, 'empty')}'\n` : `export PATH='${bin}':"$PATH"\n`);
  if (Object.keys(files).length) mkdirSync(agents, { recursive: true });
  for (const [label, text] of Object.entries(files)) writeFileSync(join(agents, `${label}.plist`), text);
  const env = { PATH: bin, HOME: f.tmp, TMPDIR: f.tmp };
  const zsh = spawnSync('/bin/sh', ['-c', 'command -v zsh'], { encoding: 'utf8' }).stdout.trim();
  const found = spawnSync(zsh, ['-c', 'command -v launchctl'], { encoding: 'utf8', env }).stdout.trim();
  assert.equal(found, join(bin, 'launchctl'), 'the made-up launchctl must win, or nothing is run');
  return {
    ...f, bin, agents,
    run: (...args) => spawnSync(zsh, [join(f.jobs, 'install-launchd.sh'), ...args], { encoding: 'utf8', env }),
    // As the app runs it: the data folder is named.
    runWith: (folder, ...args) => spawnSync(zsh, [join(f.jobs, 'install-launchd.sh'), ...args], { encoding: 'utf8', env: { ...env, JOB_SEARCH_DATA_DIR: folder, OWNBUDDY_DATA_DIR: dirname(folder) } }),
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
    files: () => (existsSync(agents) ? Object.fromEntries(readdirSync(agents).sort().map((n) => [n.replace(/\.plist$/, ''), readFileSync(join(agents, n), 'utf8')])) : {}),
    done: () => rmSync(f.tmp, { recursive: true, force: true }),
  };
}
const withMac = (o, body) => () => { const m = fakeMac(o); try { body(m); } finally { m.done(); } };

// The job files as the installer wrote them before it could handle one job. They must stay the same, byte for byte.
function expected(m) {
  const jobPath = `${m.bin}:/usr/bin:/bin:/usr/sbin:/sbin`;
  const plist = (label, args, schedule, log) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key> <string>${label}</string>
  <key>ProgramArguments</key>
  <array>${args}</array>
  <key>WorkingDirectory</key> <string>${m.co}</string>
  <key>EnvironmentVariables</key>
  <dict><key>JOB_SEARCH_DATA_DIR</key> <string>${m.data}</string><key>PATH</key> <string>${jobPath}</string></dict>
  ${schedule}
  <key>RunAtLoad</key> <true/>
  <key>StandardOutPath</key> <string>${log}</string>
  <key>StandardErrorPath</key> <string>${log}</string>
</dict>
</plist>`;
  return {
    W: plist(W, `<string>/bin/zsh</string><string>-l</string><string>${m.co}/local-jobs/workable-watch.sh</string>`,
      '<key>StartInterval</key> <integer>7200</integer>', `${m.data}/data/workable-watch.log`),
    R: plist(R, `<string>${m.bin}/node</string><string>${m.co}/local-jobs/interview-reminder.mjs</string>`,
      `<key>StartCalendarInterval</key>
  <array>
    <dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
    <dict><key>Hour</key><integer>18</integer><key>Minute</key><integer>0</integer></dict>
  </array>`, `${m.data}/data/interview-reminder.log`),
  };
}
const W = 'io.ownbuddy.workable-watch';
const R = 'io.ownbuddy.interview-reminder';
const W0 = 'io.life-ops.workable-watch';
const R0 = 'io.life-ops.interview-reminder';
const out = (m, l) => `bootout gui/501/${l}`;
const boot = (m, l) => `bootstrap gui/501 ${m.agents}/${l}.plist`;
const ask = (l) => `print gui/501/${l}`;
const all = () => ({ [W]: 'old W', [R]: 'old R', [W0]: 'earlier W', [R0]: 'earlier R' });

test('no word: --dry-run prints the two job files exactly as before', { skip: NO_ZSH }, withMac({}, (m) => {
  const r = m.run('--dry-run');
  assert.equal(r.status, 0, r.stderr);
  const e = expected(m);
  assert.equal(r.stdout, `${e.W}\n\n${e.R}\n`);
  assert.deepEqual(m.calls(), []);
}));

test('no word: install does the same calls and output as before', { skip: NO_ZSH }, withMac({ files: all() }, (m) => {
  const r = m.run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `loaded ${W}\nremoved ${W0}\nloaded ${R}\nremoved ${R0}\n`);
  assert.deepEqual(m.calls(), [out(m, W), boot(m, W), out(m, W0), out(m, R), boot(m, R), out(m, R0)]);
  const e = expected(m);
  assert.deepEqual(m.files(), { [R]: `${e.R}\n`, [W]: `${e.W}\n` });
}));

test('no word: --remove does the same calls and output as before', { skip: NO_ZSH }, withMac({ files: all() }, (m) => {
  const r = m.run('--remove');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `removed ${W}\nremoved ${W0}\nremoved ${R}\nremoved ${R0}\n`);
  assert.deepEqual(m.calls(), [out(m, W), out(m, W0), out(m, R), out(m, R0)]);
  assert.deepEqual(m.files(), {});
}));

for (const [word, key, label, earlier, other, otherEarlier] of [['workable-watch', 'W', W, W0, R, R0], ['interview-reminder', 'R', R, R0, W, W0]]) {
  const rest = { [other]: all()[other], [otherEarlier]: all()[otherEarlier] };

  test(`${word}: --dry-run prints that job only`, { skip: NO_ZSH }, withMac({}, (m) => {
    const r = m.run('--dry-run', word);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `${expected(m)[key]}\n`);
    assert.deepEqual(m.calls(), []);
  }));

  test(`${word}: install loads that job and its earlier name goes`, { skip: NO_ZSH }, withMac({ files: all() }, (m) => {
    const r = m.run(word);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `loaded ${label}\nremoved ${earlier}\n`);
    assert.deepEqual(m.calls(), [out(m, label), boot(m, label), out(m, earlier)]);
    assert.deepEqual(m.files(), { ...rest, [label]: `${expected(m)[key]}\n` });
  }));

  test(`${word}: --remove takes that job only`, { skip: NO_ZSH }, withMac({ files: all() }, (m) => {
    const r = m.run('--remove', word);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `removed ${label}\nremoved ${earlier}\n`);
    assert.deepEqual(m.calls(), [out(m, label), ask(label), out(m, earlier), ask(earlier)]);
    assert.deepEqual(m.files(), rest);
  }));
}

test('one job: bootstrap is tried again until it works', { skip: NO_ZSH }, withMac({ fails: 4 }, (m) => {
  const r = m.run('workable-watch');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `loaded ${W}\n`);
  assert.deepEqual(m.calls(), [out(m, W), ...Array(4).fill([boot(m, W), 'sleep']).flat(), boot(m, W)]);
}));

test('one job: after 5 failed tries the old file is put back and loaded again', { skip: NO_ZSH }, withMac({ fails: 5, files: all() }, (m) => {
  const r = m.run('workable-watch');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /bootstrap failed/);
  assert.equal(r.stdout, '');
  const five = [...Array(4).fill([boot(m, W), 'sleep']).flat(), boot(m, W)];
  assert.deepEqual(m.calls(), [out(m, W), ...five, boot(m, W)]);
  assert.deepEqual(m.files(), all(), 'nothing changed, and the earlier name stays');
}));

test('one job: a new job that cannot be loaded leaves no file', { skip: NO_ZSH }, withMac({ fails: 99 }, (m) => {
  const r = m.run('interview-reminder');
  assert.equal(r.status, 1);
  assert.deepEqual(m.files(), {});
  assert.equal(m.calls().filter((c) => c.startsWith('bootstrap')).length, 5);
}));

test('an unknown word is an error and nothing changes', { skip: NO_ZSH }, withMac({ files: all() }, (m) => {
  for (const args of [['scans'], ['--remove', 'scans'], ['--dry-run', 'scans'], ['workable-watch', 'scans'], ['--remove', 'workable-watch', 'scans'], ['scans', 'workable-watch']]) {
    const r = m.run(...args);
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stdout, /^unknown option (scans|workable-watch)\n$/, args.join(' '));
    assert.deepEqual(m.calls(), [], args.join(' '));
    assert.deepEqual(m.files(), all(), args.join(' '));
  }
}));

// ---- turning off waits until launchd has let go ----
test('one job: a refused turn off keeps the job file and says so', { skip: NO_ZSH }, withMac({ files: all(), stuck: W }, (m) => {
  const r = m.run('--remove', 'workable-watch');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /still running and was not removed/);
  assert.deepEqual(m.files(), all());
  assert.deepEqual(m.calls(), [out(m, W), ...Array(4).fill([ask(W), 'sleep']).flat(), ask(W)]);
}));

test('one job: the file goes once launchd lets go, on a later try', { skip: NO_ZSH }, withMac({ files: all(), stuck: W, letsGoAfter: 2 }, (m) => {
  const r = m.run('--remove', 'workable-watch');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(m.files(), { [R]: all()[R], [R0]: all()[R0] });
}));

test('one job: the earlier name is kept too when launchd does not let go of it', { skip: NO_ZSH }, withMac({ files: all(), stuck: R0 }, (m) => {
  const r = m.run('--remove', 'interview-reminder');
  assert.equal(r.status, 1);
  assert.deepEqual(m.files(), { [R0]: all()[R0], [W]: all()[W], [W0]: all()[W0] });
}));

// ---- a new person has no career folder yet ----
const usual = (m) => join(m.tmp, 'ownbuddy', 'data', 'career');

test('a new person: the missing career folder is made inside the data folder and the job goes on', { skip: NO_ZSH }, () => {
  for (const where of ['usual', 'set elsewhere']) {
    withMac({}, (m) => {
      const folder = where === 'usual' ? usual(m) : join(m.tmp, 'elsewhere', 'career');
      if (where === 'usual') rmSync(folder, { recursive: true }); else mkdirSync(dirname(folder));
      for (const args of [['--dry-run', 'interview-reminder'], ['--remove', 'interview-reminder'], ['nope']]) m.runWith(folder, ...args);
      assert.equal(existsSync(folder), false, 'only turning on makes it');
      const r = m.runWith(folder, 'interview-reminder');
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.equal(existsSync(join(folder, 'data')), true, 'the log has a folder to go to');
      assert.ok(m.files()[R].includes(`<string>${folder}</string>`));
    })();
  }
});

test('the data folder itself is never made', { skip: NO_ZSH }, withMac({}, (m) => {
  rmSync(join(m.tmp, 'ownbuddy', 'data'), { recursive: true });
  mkdirSync(join(m.tmp, 'other'));
  for (const folder of [usual(m), join(m.tmp, 'unplugged', 'career'), join(m.tmp, 'other', 'deeper', 'career')]) {
    const r = m.runWith(folder, 'interview-reminder');
    assert.equal(r.status, 1, folder);
    assert.match(r.stdout, /Data folder not found/);
    assert.equal(existsSync(dirname(folder)), false, folder);
  }
  assert.deepEqual(m.calls(), []);
}));

test('data or data/career that is a link leading nowhere stays a refusal', { skip: NO_ZSH }, () => {
  for (const which of ['data', 'career']) {
    withMac({}, (m) => {
      const data = join(m.tmp, 'ownbuddy', 'data');
      const link = which === 'data' ? data : usual(m);
      rmSync(link, { recursive: true });
      symlinkSync(join(m.tmp, 'unplugged', which), link);
      const r = m.runWith(usual(m), 'interview-reminder');
      assert.equal(r.status, 1, which);
      assert.match(r.stdout, /Data folder not found/);
      assert.equal(existsSync(join(m.tmp, 'unplugged')), false);
      assert.deepEqual(m.calls(), []);
    })();
  }
});

test('a data/career that is a good link still works', { skip: NO_ZSH }, withMac({}, (m) => {
  mkdirSync(join(m.tmp, 'disk'));
  rmSync(usual(m), { recursive: true });
  symlinkSync(join(m.tmp, 'disk'), usual(m));
  assert.equal(m.runWith(usual(m), 'interview-reminder').status, 0);
}));

// ---- turning off needs neither the data folder nor node ----
for (const [what, o, lose] of [
  ['no data folder', {}, (m) => rmSync(join(m.tmp, 'ownbuddy', 'data'), { recursive: true })],
  ['a career link that leads nowhere', {}, (m) => { rmSync(usual(m), { recursive: true }); symlinkSync(join(m.tmp, 'unplugged'), usual(m)); }],
  ['no node', { noNode: true }, () => {}],
]) {
  test(`turning off works with ${what}, for one job and for both, and makes no folder`, { skip: NO_ZSH }, () => {
    for (const [args, left] of [[['--remove', 'interview-reminder'], [W0, W]], [['--remove'], []]]) {
      withMac({ ...o, files: all() }, (m) => {
        lose(m);
        const before = readdirSync(join(m.tmp, 'ownbuddy'), { recursive: true }).sort();
        for (const r of [m.run(...args)]) assert.equal(r.status, 0, r.stdout + r.stderr);
        assert.deepEqual(Object.keys(m.files()).sort(), left.sort());
        assert.deepEqual(readdirSync(join(m.tmp, 'ownbuddy'), { recursive: true }).sort(), before);
        assert.equal(existsSync(join(m.tmp, 'unplugged')), false);
      })();
    }
  });
}

test('without node, turning on is still refused', { skip: NO_ZSH }, withMac({ noNode: true }, (m) => {
  const r = m.run('interview-reminder');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /node not found/);
  assert.deepEqual(m.calls(), []);
}));
