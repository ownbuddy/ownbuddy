// The Mac launcher scripts run with a fake PATH (fake node, npm, git, curl, open, xcode-select) and a temporary data folder.
// Nothing here opens a browser, installs anything or touches the real data folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const START = join(HERE, 'start.sh');
const STOP = join(HERE, 'stop.sh');
const BASH = '/bin/bash';
const REAL_TOOLS = ['dirname', 'mkdir', 'cat', 'tr', 'ps', 'sleep', 'grep', 'rm', 'touch', 'kill', 'bash', 'sed', 'ls'];

function which(name) {
  const r = spawnSync('/usr/bin/env', ['sh', '-c', `command -v ${name}`], { encoding: 'utf8' });
  return r.stdout.trim();
}
function fake(bin, name, body) {
  const p = join(bin, name);
  writeFileSync(p, `#!/bin/bash\n${body}\n`);
  chmodSync(p, 0o755);
}

// opts: node (version, or null for missing), git ('ok' | 'missing' | 'stub'), curl ('ownbuddy' | 'other' | 'none' | 'after'),
// claude (true puts one in the fixed place), claudeInstall ('ok' | 'fail'), used (false: a brand new person, nothing in data)
function world(opts = {}) {
  const o = { node: '22.14.0', git: 'ok', curl: 'after', claude: true, claudeInstall: 'ok', used: true, ...opts };
  const base = mkdtempSync(join(tmpdir(), 'lo-launcher-'));
  const bin = join(base, 'bin');
  const home = join(base, 'home');
  const root = join(base, 'root');
  const data = join(base, 'data');
  for (const d of [bin, home, root]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, 'package.json'), '{}');
  mkdirSync(join(root, 'job-search'));
  writeFileSync(join(root, 'job-search', 'package.json'), '{}');
  if (o.used) { mkdirSync(data); writeFileSync(join(data, 'reminders.md'), ''); }
  for (const t of REAL_TOOLS) { const p = which(t); if (p) symlinkSync(p, join(bin, t)); }
  const calls = join(base, 'calls.log');
  const rec = (n) => `echo "${n} $*" >> "${calls}"`;
  if (o.node) fake(bin, 'node', `${rec('node')}\necho ${o.node}`);
  fake(bin, 'npm', `${rec('npm')}
if [ "$1" = install ]; then mkdir -p job-search/node_modules; touch job-search/node_modules/.package-lock.json; exit 0; fi
if [ "$1" = run ]; then touch "${base}/started"; sleep 300 & wait; fi`);
  if (o.git !== 'missing') fake(bin, 'git', 'echo git version 2');
  fake(bin, 'xcode-select', `${rec('xcode-select')}\n[ "$1" = "-p" ] && exit 2\nexit 0`);
  fake(bin, 'open', rec('open'));
  fake(bin, 'curl', `${rec('curl')}
case "$*" in *install.sh*) ${o.claudeInstall === 'fail' ? 'exit 22' : 'echo "exit 0"; exit 0'};; esac
mode="${o.curl}"
if [ "$mode" = after ]; then [ -e "${base}/started" ] && mode=ownbuddy || mode=none; fi
case "$mode" in
  ownbuddy) echo '<title>Home - Ownbuddy</title>';;
  other) echo '<title>Something else</title>';;
  *) exit 7;;
esac`);
  if (o.claude) { mkdirSync(join(home, '.local', 'bin'), { recursive: true }); fake(join(home, '.local', 'bin'), 'claude', 'exit 0'); }
  const env = { PATH: bin, HOME: home, LAUNCHER_ROOT: root, OWNBUDDY_DATA_DIR: data, LAUNCHER_CLAUDE_PLACES: join(home, '.local', 'bin', 'claude'), PORT: '3199', LAUNCHER_TIMEOUT: '2', LAUNCHER_POLL: '1' };
  const callLog = () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '');
  return { base, bin, root, home, data, env, callLog, pidFile: join(data, 'ui-state', 'launcher.pid'), cleanup: () => rmSync(base, { recursive: true, force: true }) };
}
const run = (script, w, input = '') => spawnSync(BASH, [script], { env: w.env, input, encoding: 'utf8', timeout: 30000 });

test('node missing: one sentence, opens the download page, stops', () => {
  const w = world({ node: null });
  const r = run(START, w);
  assert.match(r.stdout, /Problem: Node\.js is not installed\. I opened the download page in your browser\. Install it, then double-click Start Ownbuddy again\./);
  assert.match(r.stdout, /Press Return to close this window\./);
  assert.match(w.callLog(), /open https:\/\/nodejs\.org\/en\/download/);
  assert.doesNotMatch(w.callLog(), /npm/);
  w.cleanup();
});

test('node too old: says 22.13, opens the download page, stops', () => {
  for (const v of ['20.11.0', '22.12.9', '23.3.0']) {
    const w = world({ node: v });
    const r = run(START, w);
    assert.match(r.stdout, /Problem: Your Node\.js is too old\. Ownbuddy needs version 22\.13 or newer\./, v);
    assert.match(w.callLog(), /open https:\/\/nodejs\.org\/en\/download/);
    w.cleanup();
  }
});

test('git missing: starts the Apple installer and stops', () => {
  const w = world({ git: 'missing' });
  const r = run(START, w);
  assert.match(r.stdout, /Problem: git is not installed\. Apple will now ask to install its developer tools\./);
  assert.match(w.callLog(), /xcode-select --install/);
  assert.doesNotMatch(w.callLog(), /npm/);
  w.cleanup();
});

test('claude missing, answer n: skips and carries on to start', () => {
  const w = world({ claude: false, curl: 'none' });
  const r = run(START, w, 'n\n');
  assert.match(r.stdout, /Install it now\? Type y for yes or n for no, then press Return\./);
  assert.match(r.stdout, /Skipped\. Ownbuddy will still open\./);
  assert.match(r.stdout, /Step 4 of 4/);
  assert.doesNotMatch(r.stdout, /install\.sh/);
  w.cleanup();
});

test('claude missing, answer y: installs, says ready; a failed install carries on', () => {
  let w = world({ claude: false, curl: 'none' });
  let r = run(START, w, 'y\n');
  assert.match(r.stdout, /Installing Claude Code from Anthropic\. This takes about a minute\.\nOK Claude Code is ready\./);
  w.cleanup();
  w = world({ claude: false, curl: 'none', claudeInstall: 'fail' });
  r = run(START, w, 'y\n');
  assert.match(r.stdout, /Problem: Claude Code did not install\. Check your internet and double-click Start Ownbuddy again\. Ownbuddy will still open without it\./);
  assert.match(r.stdout, /Step 4 of 4/);
  w.cleanup();
});

test('port held by another program: port message, nothing started', () => {
  const w = world({ curl: 'other' });
  const r = run(START, w);
  assert.match(r.stdout, /Problem: Another program is using the place Ownbuddy needs\. Restart your Mac, then double-click Start Ownbuddy again\./);
  assert.doesNotMatch(w.callLog(), /npm run/);
  assert.equal(existsSync(w.pidFile), false);
  w.cleanup();
});

test('already running: opens the page, starts no second server', () => {
  const w = world({ curl: 'ownbuddy' });
  const r = run(START, w);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Ownbuddy is already running\. Opening it in your browser now\.\nYou can close this window\./);
  assert.match(w.callLog(), /open http:\/\/localhost:3199/);
  assert.match(w.callLog(), /curl .*http:\/\/localhost:3199\/\?probe=1/); // not counted as a visit
  assert.doesNotMatch(w.callLog(), /npm/);
  w.cleanup();
});

test('all ok: first-time setup, starts, opens the page, stop.sh stops it', async () => {
  const w = world();
  const child = spawn(BASH, [START], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const closed = new Promise((res) => child.on('close', res));
  const t0 = Date.now();
  while (!out.includes('Close this window to stop Ownbuddy.') && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 100));
  assert.match(out, /Step 1 of 4: Checking Node\.js \(the program that runs Ownbuddy\)\nOK Node\.js is ready\.\nStep 2 of 4: Checking git[^\n]*\nOK git is ready\.\nStep 3 of 4: Checking Claude Code[^\n]*\nOK Claude Code is ready\.\nStep 4 of 4: Opening Ownbuddy in your browser\nGetting Ownbuddy ready for the first time\. This takes a few minutes\. You can wait here\.\nOK Ownbuddy is set up\.\nOK Ownbuddy is open at http:\/\/localhost:3199\n\nOwnbuddy is running\. Your browser should show it now\.\nClose this window to stop Ownbuddy\./);
  assert.match(w.callLog(), /npm install/);
  assert.match(w.callLog(), /npm run ui/);
  assert.match(w.callLog(), /open http:\/\/localhost:3199/);
  assert.equal(existsSync(w.pidFile), true);
  const stop = run(STOP, w);
  assert.match(stop.stdout, /Ownbuddy is stopped\. You can close this window\./);
  await closed;
  assert.equal(existsSync(w.pidFile), false);
  w.cleanup();
});

test('stop without a pid file: nothing to stop', () => {
  const w = world();
  const r = run(STOP, w);
  assert.match(r.stdout, /Ownbuddy was not running\. Nothing to stop\./);
  w.cleanup();
});

test('stop with a pid: stops that group; a pid that is not ours is left alone', async () => {
  const w = world();
  const ours = spawn(BASH, [join(w.bin, 'npm'), 'run', 'ui'], { detached: true, stdio: 'ignore', env: w.env });
  mkdirSync(join(w.data, 'ui-state'), { recursive: true });
  writeFileSync(w.pidFile, `${ours.pid}\n`);
  // async, so this process can reap the stopped child (a zombie would look alive)
  const stopper = spawn(BASH, [STOP], { env: w.env, stdio: ['ignore', 'pipe', 'ignore'] });
  let sout = '';
  stopper.stdout.on('data', (d) => { sout += d; });
  await Promise.all([new Promise((res) => ours.on('exit', res)), new Promise((res) => stopper.on('close', res))]);
  assert.match(sout, /Ownbuddy is stopped\./);
  // this test process is not a group leader we started: stop.sh must not kill it
  writeFileSync(w.pidFile, `${process.pid}\n`);
  const r2 = run(STOP, w);
  assert.match(r2.stdout, /Nothing to stop/);
  assert.doesNotThrow(() => process.kill(process.pid, 0));
  // a stale pid reused by another program that leads its own group: left alone too
  const stranger = spawn('/bin/sleep', ['300'], { detached: true, stdio: 'ignore' });
  writeFileSync(w.pidFile, `${stranger.pid}\n`);
  const r3 = run(STOP, w);
  assert.match(r3.stdout, /Nothing to stop/);
  assert.doesNotThrow(() => process.kill(stranger.pid, 0));
  stranger.kill('SIGKILL');
  w.cleanup();
});

test('scripts pass bash -n', () => {
  for (const f of ['start.sh', 'stop.sh', 'common.sh', 'app.sh']) {
    const r = spawnSync(BASH, ['-n', join(HERE, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
});

// The start script knows the app by the page title. When the app was renamed, a new person saw "Ownbuddy did not start".
test('the title the start script looks for is the title the app really sends', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const title = /<title>\$\{title\}( - [^<]+<\/title>)/.exec(readFileSync(join(root, 'ui', 'src', 'shell.mjs'), 'utf8'))?.[1];
  assert.ok(title, 'the page title line in ui/src/shell.mjs');
  assert.ok(readFileSync(join(root, 'scripts', 'launcher', 'common.sh'), 'utf8').includes(`*"${title.slice(1)}"*`), `common.sh looks for "${title.slice(1)}"`);
});

// A brand new person on a Mac gets the app. The made-up node plays the maker: "make" answers, "open" starts a real server
// (what the app would do), so that the real app.sh can find it. Everything else it is asked runs on the real node.
function newWorld(t, { make = 0, open = 'server', used = false, port = 3160 } = {}) {
  const w = world({ used, curl: 'none' });
  const root = realpathSync(w.root);
  const calls = join(w.base, 'calls.log');
  const serverPid = join(w.base, 'server.pid');
  mkdirSync(join(root, 'ui'));
  writeFileSync(join(root, 'ui', 'server.mjs'), LISTEN.replace("require('node:http')", "(await import('node:http'))"));
  const serve = `cd "${root}" && { "${process.execPath}" ui/server.mjs </dev/null >/dev/null 2>&1 & echo $! >"${serverPid}"; }`;
  fake(w.bin, 'node', `echo "node $*" >> "${calls}"
case "$*" in
  "-p process.versions.node") echo 22.14.0 ;;
  *"make.mjs make"*) echo "PORT=$PORT make" >> "${calls}"; echo '{"ok":${make === 0},"reason":"${make ? 'tools' : ''}"}'; exit ${make} ;;
  *"make.mjs open"*) ${{ server: serve, nothing: ':', fails: 'exit 1' }[open]} ;;
  *) exec "${process.execPath}" "$@" ;;
esac`);
  t.after(() => {
    if (existsSync(serverPid)) { try { process.kill(Number(readFileSync(serverPid, 'utf8')), 'SIGKILL'); } catch { /* gone */ } }
    w.cleanup();
  });
  Object.assign(w.env, { PORT: String(port), LAUNCHER_ROOT: root });
  w.settings = () => JSON.parse(readFileSync(join(w.data, 'ui-state', 'settings.json'), 'utf8'));
  return w;
}
const onMac = { skip: process.platform !== 'darwin' };
// Start and, when it goes the browser way and keeps running, end it by its pid once it has said its last line.
async function startToEnd(w) {
  const child = spawn(BASH, [START], { env: w.env, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; if (out.includes('Close this window to stop Ownbuddy.')) child.kill('SIGTERM'); });
  const timer = setTimeout(() => child.kill('SIGKILL'), 20000);
  const status = await new Promise((res) => child.on('close', res));
  clearTimeout(timer);
  return { status, out };
}
// The browser way of a new person after the app did not work: exactly today's lines.
const BROWSER_WAY = 'Step 4 of 4: Opening Ownbuddy in your browser\nOK Ownbuddy is open at http://localhost:3199\n\nOwnbuddy is running. Your browser should show it now.\nClose this window to stop Ownbuddy.\n';
const SET_UP = 'OK Claude Code is ready.\nGetting Ownbuddy ready for the first time. This takes a few minutes. You can wait here.\nOK Ownbuddy is set up.\nStep 4 of 4: Making your Ownbuddy app\nThis takes less than a minute. You can wait here.\n';
const again = 'That is fine. Ownbuddy will open in your browser.\nYou can try again later in Settings, under Mac app.\n';

test('new person on a Mac: installs, makes and opens the app, waits for it, keeps other settings', onMac, async (t) => {
  const w = newWorld(t);
  mkdirSync(join(w.data, 'ui-state'), { recursive: true });
  writeFileSync(join(w.data, 'ui-state', 'launcher.log'), ''); // the launcher's own files do not count
  writeFileSync(join(w.data, '.DS_Store'), '');
  const r = await startToEnd(w);
  assert.equal(r.status, 0);
  assert.ok(r.out.endsWith(`${SET_UP}OK The app is made.\nOpening Ownbuddy in its own window.\n\nOK Ownbuddy is open.\nNext time, open Ownbuddy from the Applications folder inside your home folder.\nYou can also find it with Spotlight, the magnifying glass at the top right of your screen.\nYou can close this window.\n`), r.out);
  assert.match(w.callLog(), /make\.mjs make --first-setup --json\nPORT=3160 make\n/);
  assert.doesNotMatch(w.callLog(), /npm run|^open /m); // the app starts the server, no browser
  assert.equal(w.settings().macAppNotice, true);
  assert.equal(existsSync(w.pidFile), false);
});

test('new person: the app cannot be made, is not opened, or no Ownbuddy answers: the browser way', onMac, async (t) => {
  for (const [options, first, made] of [
    [{ make: 1 }, 'The app could not be made this time.', ''],
    [{ open: 'fails' }, 'The app did not open.', 'OK The app is made.\nOpening Ownbuddy in its own window.\n'],
    [{ open: 'nothing' }, 'The app did not open.', 'OK The app is made.\nOpening Ownbuddy in its own window.\n'],
  ]) {
    const w = newWorld(t, { ...options, port: 3199 });
    fake(w.bin, 'curl', `[ -e "${w.base}/started" ] && echo '<title>Home - Ownbuddy</title>' || exit 7`);
    w.env.LAUNCHER_TIMEOUT = '3';
    const r = await startToEnd(w);
    assert.ok(r.out.endsWith(`${SET_UP}${made}${first}\n${again}${BROWSER_WAY}`), r.out);
    assert.match(w.callLog(), /npm run ui/);
    assert.equal(w.settings().macAppNotice, true);
  }
});

test('a settings file that is there keeps its other keys', onMac, async (t) => {
  const w = newWorld(t, { make: 1, port: 3199 });
  // the mark of a cut off first set-up: still a new person, also with packages half there
  mkdirSync(join(w.data, 'ui-state'), { recursive: true });
  mkdirSync(join(w.root, 'job-search', 'node_modules'));
  writeFileSync(join(w.data, 'ui-state', 'launcher.installing'), '');
  const r = await startToEnd(w);
  assert.match(r.out, /Making your Ownbuddy app/);
  const { writeSettings } = await import('../../ui/src/run/claude.mjs');
  writeSettings(join(w.data, 'ui-state'), { other: 1 });
  writeSettings(join(w.data, 'ui-state'), { macAppNotice: true });
  assert.deepEqual(w.settings(), { macAppNotice: true, other: 1 });
});

test('earlier use (data, packages or not a Mac): today\'s lines, no app', async (t) => {
  for (const what of ['data', 'ui-state', 'packages', 'linux']) {
    const w = newWorld(t, { port: 3199 });
    fake(w.bin, 'curl', `[ -e "${w.base}/started" ] && echo '<title>Home - Ownbuddy</title>' || exit 7`);
    if (what === 'data') { mkdirSync(w.data); writeFileSync(join(w.data, 'reminders.md'), ''); }
    if (what === 'ui-state') { mkdirSync(join(w.data, 'ui-state'), { recursive: true }); writeFileSync(join(w.data, 'ui-state', 'settings.json'), '{}'); }
    if (what === 'packages') mkdirSync(join(w.root, 'job-search', 'node_modules'));
    if (what === 'linux') w.env.OSTYPE = 'linux-gnu';
    const r = await startToEnd(w);
    assert.match(r.out, /OK Claude Code is ready\.\nStep 4 of 4: Opening Ownbuddy in your browser\n/, what);
    assert.doesNotMatch(r.out, /app/i, what);
    assert.doesNotMatch(w.callLog(), /make\.mjs/, what);
  }
});

// The check for packages, with the real npm in a temporary folder and small made-up packages. Nothing is downloaded.
const NPM = join(dirname(process.execPath), 'npm');
test('packages with real npm: nothing on a second start, a change once, a cut off install again, an old copy left alone', { skip: !existsSync(NPM) }, async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'lo-npm-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'root');
  const js = join(root, 'job-search');
  mkdirSync(js, { recursive: true });
  const env = {
    PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: base, LAUNCHER_ROOT: root, OWNBUDDY_DATA_DIR: join(base, 'data'),
    npm_config_offline: 'true', npm_config_cache: join(base, 'cache'), npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
  };
  for (const name of ['made-a', 'made-b']) {
    mkdirSync(join(base, name));
    writeFileSync(join(base, name, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
    assert.equal(spawnSync(NPM, ['pack', '--pack-destination', base], { cwd: join(base, name), env }).status, 0);
  }
  const rootPackage = JSON.stringify({ name: 'root', private: true, scripts: { postinstall: 'npm install --prefix job-search' } });
  const jsPackage = (names) => JSON.stringify({ name: 'js', private: true, scripts: { postinstall: 'if [ -e ../../slow ]; then touch ../../waiting; sleep 30; fi' }, dependencies: Object.fromEntries(names.map((n) => [n, `file:../../${n}-1.0.0.tgz`])) });
  writeFileSync(join(root, 'package.json'), rootPackage);
  writeFileSync(join(js, 'package.json'), jsPackage(['made-a']));
  const common = `. "${join(HERE, 'common.sh')}"; cd "$ROOT"; `;
  const sh = (body) => spawnSync(BASH, ['-c', common + body], { env, encoding: 'utf8', timeout: 60000 });
  const needs = () => sh('needs_packages').status === 0;
  const install = () => assert.equal(sh('install_packages').status, 0);
  const later = () => new Promise((r) => setTimeout(r, 1100)); // bash 3.2 compares whole seconds

  assert.equal(needs(), true);
  install();
  assert.equal(existsSync(join(root, 'node_modules')), false); // the reason for this check: the root never gets one
  assert.equal(needs(), false);

  for (const [file, text] of [[join(root, 'package.json'), rootPackage], [join(js, 'package.json'), jsPackage(['made-a', 'made-b'])]]) {
    await later();
    writeFileSync(file, text);
    assert.equal(needs(), true, file);
    install();
    assert.equal(needs(), false, file);
  }
  assert.equal(existsSync(join(js, 'node_modules', 'made-b', 'package.json')), true);

  // An old copy: installed by plain npm (no mark), then updated, and the updater ran npm install.
  await later();
  writeFileSync(join(root, 'package.json'), rootPackage);
  assert.equal(spawnSync(NPM, ['install'], { cwd: root, env }).status, 0);
  assert.equal(needs(), false);

  // Cut off: the install is killed while it runs, so the mark stays.
  writeFileSync(join(base, 'slow'), '');
  const cut = spawn(BASH, ['-c', `${common}install_packages`], { env, detached: true, stdio: 'ignore' });
  const closed = new Promise((res) => cut.on('close', res));
  const end = Date.now() + 30000;
  while (!existsSync(join(base, 'waiting')) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  assert.equal(existsSync(join(base, 'waiting')), true);
  process.kill(-cut.pid, 'SIGKILL'); // the group this test started
  await closed;
  assert.equal(needs(), true);
  rmSync(join(base, 'slow'));
  install();
  assert.equal(needs(), false);
  // and a first install that never got as far as npm's own file is done again, also without the mark
  rmSync(join(js, 'node_modules', '.package-lock.json'));
  assert.equal(needs(), true);
});

// After Update now the app restarts itself: a new process, not in the pid file. These use a real node that really
// listens on a real port; stop.sh finds it with lsof and ps. Ports 3161 to 3165 only.
const LISTEN = "require('node:http').createServer((q, r) => r.end()).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('up'));\n";
function restarted(t, { folder, port, script = 'ui/server.mjs', absolute = true }) {
  mkdirSync(join(folder, dirname(script)), { recursive: true });
  writeFileSync(join(folder, script), LISTEN.replace("require('node:http')", "(await import('node:http'))"));
  const child = spawn(process.execPath, [absolute ? join(folder, script) : script], { cwd: folder, detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, PORT: String(port) } });
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } });
  const gone = new Promise((res) => child.on('exit', res));
  return new Promise((ok, fail) => { child.stdout.once('data', () => ok({ child, gone })); child.once('exit', (c) => fail(new Error(`server ended ${c}`))); });
}
const alive = (c) => c.exitCode === null && c.signalCode === null;
function stopAsync(env) {
  const p = spawn(BASH, [STOP], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  return new Promise((res) => p.on('close', () => res(out)));
}

test('stop.sh stops the app that restarted itself after an update (no pid file, or a stale one)', async (t) => {
  for (const [port, absolute, stale] of [[3161, true, false], [3162, false, true]]) {
    const w = world();
    t.after(w.cleanup);
    const root = join(w.base, 'root with space');
    const { child, gone } = await restarted(t, { folder: root, port, absolute });
    if (stale) { mkdirSync(join(w.data, 'ui-state'), { recursive: true }); writeFileSync(w.pidFile, '999999\n'); }
    const out = await stopAsync({ ...w.env, LAUNCHER_ROOT: root, PORT: String(port) });
    assert.match(out, /Ownbuddy is stopped\./);
    await gone;
    assert.equal(alive(child), false);
  }
});

test('stop.sh leaves another copy, a copy inside this folder, another program and another port alone', async (t) => {
  const w = world();
  t.after(w.cleanup);
  const root = join(w.base, 'root');
  const env = (port) => ({ ...w.env, PORT: String(port) });
  const others = [
    await restarted(t, { folder: join(w.base, 'other-copy'), port: 3163 }),
    await restarted(t, { folder: join(root, 'nested-copy'), port: 3164 }),
    await restarted(t, { folder: root, port: 3165, script: 'ui/other.mjs' }),
    await restarted(t, { folder: root, port: 3161 }), // this copy, but on a port stop.sh was not asked about
  ];
  for (const port of [3163, 3164, 3165]) assert.match(await stopAsync(env(port)), /Nothing to stop/, `port ${port}`);
  for (const o of others) assert.equal(alive(o.child), true);
});
