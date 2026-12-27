// app.sh, the launcher of the Mac app: the same kind of made-up world as launcher.test.mjs (temporary home, folder and
// data, fake node and npm). Servers really listen, on ports 3166 to 3175 only, and every one is stopped by its pid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, 'app.sh');
const BASH = '/bin/bash';

// A real server, or with WAIT_ONLY one that has not opened its port yet. It notes the environment it got.
const SERVER = `const { writeFileSync } = await import('node:fs');
const { createServer } = await import('node:http');
if (process.env.ENV_FILE) writeFileSync(process.env.ENV_FILE, JSON.stringify(process.env));
if (process.env.WAIT_ONLY) setInterval(() => {}, 1000);
else createServer((q, r) => r.end()).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('up'));
`;

const script = (path, body) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!/bin/bash\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
async function until(check, what, ms = 10000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function world(t, port) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lo-app-')));
  const home = join(base, 'home');
  const root = join(base, 'Own büddy'); // a space and an accent, as in a person's folders
  const data = join(base, 'data');
  const calls = join(base, 'calls.log');
  const pids = [];
  t.after(() => { pids.forEach(kill); rmSync(base, { recursive: true, force: true }); });
  mkdirSync(home);
  mkdirSync(join(root, 'ui'), { recursive: true });
  mkdirSync(join(root, 'job-search', 'node_modules'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'job-search', 'package.json'), '{}');
  writeFileSync(join(root, 'job-search', 'node_modules', '.package-lock.json'), '{}');
  writeFileSync(join(root, 'ui', 'server.mjs'), SERVER);
  const env = { PATH: '/usr/bin:/bin', HOME: home, SHELL: '/nowhere', LAUNCHER_ROOT: root, OWNBUDDY_DATA_DIR: data, LAUNCHER_NODE_PLACES: '/nowhere/node', PORT: String(port) };
  // A fake node: it says its version, and runs a script with the real node.
  const node = (dir, version = '22.14.0') => script(join(base, dir, 'node'), `if [ "$1" = -p ]; then echo ${version}; else exec "${process.execPath}" "$@"; fi`);
  const npm = (dir, body) => script(join(base, dir, 'npm'), `echo "npm $*" >> "${calls}"\n${body}`);
  const w = { base, home, root, data, env, node, npm, pids, mark: join(data, 'ui-state', 'launcher.installing'), calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '') };

  // app.sh, run to the end. "close" comes only when nothing holds its output any more.
  w.app = (args, extra = {}) => new Promise((res, rej) => {
    const p = spawn(BASH, [APP, ...args], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { p.kill('SIGKILL'); rej(new Error(`app.sh ${args} did not end: ${out}`)); }, 20000);
    p.on('close', () => {
      clearTimeout(timer);
      const started = /^started (\d+)$/m.exec(out);
      if (started) pids.push(Number(started[1]));
      res(out.trim().split('\n'));
    });
  });
  // A program started by this test, standing for one that was there before.
  w.run = async (folder, { at = port, file = 'ui/server.mjs', absolute = true, extra = {} } = {}) => {
    mkdirSync(join(folder, dirname(file)), { recursive: true });
    writeFileSync(join(folder, file), SERVER);
    const child = spawn(process.execPath, [absolute ? join(folder, file) : file], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ENV_FILE: '', PORT: String(at), ...extra } });
    pids.push(child.pid);
    if (!extra.WAIT_ONLY) await new Promise((ok, no) => { child.stdout.once('data', ok); child.once('exit', (c) => no(new Error(`server ended ${c}`))); });
    return child.pid;
  };
  return w;
}

test('state and stop: nothing, ours, coming, and stop only for the pid that is ours', async (t) => {
  const w = world(t, 3166);
  assert.deepEqual(await w.app(['state']), ['none']);
  const elsewhere = await w.run(w.root, { at: 3167 }); // this folder, another port
  assert.deepEqual(await w.app(['state']), ['none']);
  const coming = await w.run(w.root, { absolute: false, extra: { WAIT_ONLY: '1' } });
  await until(async () => (await w.app(['state']))[0] === `coming ${coming}`, 'coming');
  assert.deepEqual(await w.app(['start']), [`ours ${coming}`]); // joined, not started twice
  // Quit right after a start: the pid that is on its way is stopped too, so no server is left behind.
  const other = await w.run(join(w.base, 'Other copy'), { at: 3167 + 100, extra: { WAIT_ONLY: '1' } }); // another folder, not listening
  for (const wrong of [String(other), String(process.pid), '', 'x', `${coming}0`]) assert.deepEqual(await w.app(['stop', wrong]), ['not-ours'], wrong);
  assert.equal(alive(coming), true);
  assert.deepEqual(await w.app(['stop', String(coming)]), ['stopped']);
  await until(() => !alive(coming), 'stopped while coming');
  assert.equal(alive(other), true);
  for (const absolute of [true, false]) {
    const ours = await w.run(w.root, { absolute });
    assert.deepEqual(await w.app(['state']), [`ours ${ours}`]);
    assert.deepEqual(await w.app(['start']), [`ours ${ours}`]);
    for (const wrong of [String(elsewhere), String(process.pid), '', 'x']) assert.deepEqual(await w.app(['stop', wrong]), ['not-ours'], wrong);
    assert.equal(alive(ours), true);
    assert.deepEqual(await w.app(['stop', String(ours)]), ['stopped']);
    await until(() => !alive(ours), 'stopped');
  }
  assert.equal(alive(elsewhere), true);
});

test('another copy and a stranger on the port are named and survive every call', async (t) => {
  const w = world(t, 3168);
  for (const [folder, file, says] of [
    [join(w.base, 'Other copy'), 'ui/server.mjs', 'copy Other copy'],
    [join(w.root, 'nested'), 'ui/server.mjs', 'copy nested'],
    [w.root, 'ui/other.mjs', 'other'], // this folder, another program
    [join(w.base, 'site'), 'web.mjs', 'other'],
  ]) {
    const pid = await w.run(folder, { file });
    assert.deepEqual(await w.app(['state']), [says]);
    for (const args of [['start'], ['start', 'again']]) assert.deepEqual(await w.app(args), [`fail ${says}`]);
    assert.deepEqual(await w.app(['stop', String(pid)]), ['not-ours']);
    assert.equal(alive(pid), true, says);
    kill(pid);
    await until(() => !alive(pid), 'gone');
  }
  assert.equal(w.calls(), '');
});

test('start: node line, started, output closed, own process group, small PATH; stop ends it', async (t) => {
  const w = world(t, 3169);
  const node = w.node('saved');
  const seen = join(w.base, 'env.json');
  const lines = await w.app(['start'], { OWNBUDDY_APP_NODE: node, OWNBUDDY_APP_TOKEN: 'token-for-test', ENV_FILE: seen });
  assert.equal(lines.length, 2, lines.join('|'));
  assert.equal(lines[0], `node ${node}`);
  const pid = Number(/^started (\d+)$/.exec(lines[1])[1]);
  await until(async () => (await w.app(['state']))[0] === `ours ${pid}`, 'ours');
  const got = JSON.parse(readFileSync(seen, 'utf8'));
  assert.equal(got.PATH, `${dirname(node)}:${w.home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`);
  assert.equal(got.PORT, '3169');
  assert.equal(got.LANG, 'en_US.UTF-8');
  assert.equal(got.OWNBUDDY_APP_TOKEN, 'token-for-test');
  assert.equal(got.OWNBUDDY_APP_NODE, undefined);
  assert.match(readFileSync(join(w.data, 'ui-state', 'launcher.log'), 'utf8'), /^up$/m);
  assert.equal(existsSync(join(w.data, 'ui-state', 'launcher.pid')), false);
  process.kill(-pid, 0); // it leads its own group
  assert.deepEqual(await w.app(['stop', String(pid)]), ['stopped']);
  await until(() => !alive(pid), 'stopped');
});

test('node: the saved one, then fixed places, nvm (newest), volta, the login shell; old or none', async (t) => {
  const w = world(t, 3170);
  writeFileSync(join(w.root, 'ui', 'server.mjs'), ''); // ends at once: only the choice of node is looked at
  const first = async (extra) => (await w.app(['start'], extra))[0];
  const marked = (body) => script(join(w.base, 'shell'), body);
  assert.equal(await first(), 'fail node-missing');

  const fromShell = w.node('shellbin');
  const SHELL = marked(`[ "$1" = -lic ] || exit 1\necho "a greeting from the profile"\nPATH="${dirname(fromShell)}:$PATH"\neval "$2"`);
  assert.equal(await first({ SHELL }), `node ${fromShell}`);
  const volta = w.node('home/.volta/bin');
  assert.equal(await first({ SHELL }), `node ${volta}`);
  w.node('home/.nvm/versions/node/v9.11.0/bin', '9.11.0');
  const nvm = w.node('home/.nvm/versions/node/v22.14.0/bin');
  assert.equal(await first({ SHELL }), `node ${nvm}`);
  const fixed = w.node('brew');
  const places = { SHELL, LAUNCHER_NODE_PLACES: `/nowhere/node:${fixed}` };
  assert.equal(await first(places), `node ${fixed}`);
  const saved = w.node('saved', '23.4.0');
  assert.equal(await first({ ...places, OWNBUDDY_APP_NODE: saved }), `node ${saved}`);
  assert.equal(await first({ ...places, OWNBUDDY_APP_NODE: w.node('old-saved', '23.3.0') }), `node ${fixed}`);

  rmSync(w.home, { recursive: true });
  for (const v of ['20.11.0', '22.12.9', '23.3.0']) assert.equal(await first({ OWNBUDDY_APP_NODE: w.node(`old-${v}`, v) }), 'fail node-old', v);
});

test('a login shell that hangs is given up on, and leaves nothing behind', async (t) => {
  const w = world(t, 3171);
  const pidFile = join(w.base, 'hang.pid');
  const SHELL = script(join(w.base, 'shell'), `sleep 60 &\necho $! > "${pidFile}"\nwait`);
  assert.deepEqual(await w.app(['start'], { SHELL, LAUNCHER_SHELL_SECONDS: '1' }), ['fail node-missing']);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  w.pids.push(pid);
  await until(() => !alive(pid), 'the sleep of the shell ended');
});

test('packages: a set-up that failed or was cut off is done again', async (t) => {
  const w = world(t, 3172);
  const OWNBUDDY_APP_NODE = w.node('bin');
  writeFileSync(join(w.root, 'ui', 'server.mjs'), '');
  mkdirSync(dirname(w.mark), { recursive: true });
  writeFileSync(w.mark, ''); // node_modules looks complete, but the mark says the last set-up did not end
  w.npm('bin', 'exit 1');
  assert.deepEqual(await w.app(['start'], { OWNBUDDY_APP_NODE }), [`node ${OWNBUDDY_APP_NODE}`, 'packages', 'fail packages']);
  assert.equal(existsSync(w.mark), true);
  w.npm('bin', `[ -e "${w.mark}" ] && echo "mark is there" >> "${join(w.base, 'calls.log')}"\necho noise`);
  const lines = await w.app(['start'], { OWNBUDDY_APP_NODE });
  assert.deepEqual(lines.slice(0, 2), [`node ${OWNBUDDY_APP_NODE}`, 'packages']); // nothing npm says reaches the app
  assert.match(lines[2], /^started \d+$/);
  assert.equal(lines.length, 3);
  assert.match(w.calls(), /npm install\nmark is there/);
  assert.equal(existsSync(w.mark), false);
});

test('quit during the set-up: TERM to app.sh stops npm and what npm started', async (t) => {
  const w = world(t, 3173);
  const OWNBUDDY_APP_NODE = w.node('bin');
  rmSync(join(w.root, 'job-search', 'node_modules'), { recursive: true });
  const pidFile = join(w.base, 'npm.pid');
  w.npm('bin', `sleep 60 &\necho "$$ $!" > "${pidFile}"\nwait`);
  const p = spawn(BASH, [APP, 'start'], { env: { ...w.env, OWNBUDDY_APP_NODE }, stdio: ['ignore', 'pipe', 'ignore'] });
  w.pids.push(p.pid);
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const closed = new Promise((res) => p.on('close', res));
  await until(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').endsWith('\n'), 'npm runs');
  const npmPids = readFileSync(pidFile, 'utf8').trim().split(' ').map(Number);
  w.pids.push(...npmPids);
  p.kill('SIGTERM');
  await closed;
  await until(() => !npmPids.some(alive), 'npm ended');
  assert.doesNotMatch(out, /started/);
  assert.equal(existsSync(w.mark), true);
});

test('start again (a server was just lost) looks twice, 2 seconds apart', async (t) => {
  const w = world(t, 3174);
  const OWNBUDDY_APP_NODE = w.node('bin');
  // A made-up sleep: the 2 second wait says the first look is done, and lasts until the server is back.
  const marks = join(w.base, 'bin');
  script(join(marks, 'sleep'), `if [ "$1" = 2 ]; then : > "${marks}/looked"; while [ ! -e "${marks}/go" ]; do /bin/sleep 0.05; done; else exec /bin/sleep "$1"; fi`);
  const second = w.app(['start', 'again'], { OWNBUDDY_APP_NODE, PATH: `${marks}:/usr/bin:/bin` });
  await until(() => existsSync(join(marks, 'looked')), 'the first look');
  const back = await w.run(w.root);
  writeFileSync(join(marks, 'go'), '');
  assert.deepEqual(await second, [`ours ${back}`]);
});

test('start.sh does a cut off set-up again too', async (t) => {
  const w = world(t, 3175);
  const bin = join(w.base, 'bin');
  w.node('bin');
  w.npm('bin', 'exit 1');
  for (const name of ['git', 'claude', 'open', 'curl']) script(join(bin, name), name === 'curl' ? 'exit 7' : 'exit 0');
  mkdirSync(dirname(w.mark), { recursive: true });
  writeFileSync(w.mark, '');
  const out = await new Promise((res) => {
    const p = spawn(BASH, [join(HERE, 'start.sh')], { env: { ...w.env, PATH: `${bin}:/usr/bin:/bin`, LAUNCHER_CLAUDE_PLACES: join(bin, 'claude') }, stdio: ['ignore', 'pipe', 'ignore'] });
    let text = '';
    p.stdout.on('data', (d) => { text += d; });
    p.on('close', () => res(text));
  });
  assert.match(out, /could not finish its first setup/);
  assert.match(w.calls(), /npm install/);
  assert.equal(existsSync(w.mark), true);
});
