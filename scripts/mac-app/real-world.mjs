// What the tests that drive the test build share: the made app, made-up copies of Ownbuddy and the test driver.
// Everything is in a temporary folder; every server is stopped by its pid.
import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { places, ROOT } from './place.mjs';
import { make } from './make.mjs';

const tools = process.platform === 'darwin' && spawnSync('/usr/bin/xcode-select', ['-p']).status === 0;
export const skip = !tools && 'needs a Mac with Apple\'s developer tools';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export async function until(check, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await sleep(200);
  }
}

// Call inside describe. server is the made-up ui/server.mjs, ports are used in turn.
export function driven(server, [first, last]) {
  const pictures = process.env.OWNBUDDY_MAC_APP_PICTURES;
  const the = { pictures };
  const folders = []; const apps = []; const extra = []; let port = first - 1;

  before(async () => {
    the.base = realpathSync(mkdtempSync(join(tmpdir(), 'mac-app-driven-')));
    the.appDir = join(the.base, 'test-app');
    mkdirSync(the.appDir);
    mkdirSync(join(the.base, 'home'));
    assert.deepEqual(await make({ env: { OWNBUDDY_MAC_APP_DIR: the.appDir, PORT: String(first) } }), { ok: true, reason: '' });
    the.app = places({ OWNBUDDY_MAC_APP_DIR: the.appDir }).app;
    the.binary = join(the.app, 'Contents', 'MacOS', 'Ownbuddy');
    if (pictures) mkdirSync(pictures, { recursive: true });
  });
  // Every app and server this test started, by its own process or pid.
  the.clear = () => {
    apps.forEach((a) => a.child.kill('SIGKILL'));
    for (const folder of folders) {
      try { for (const pid of the.pidsOf(folder)) if (alive(pid)) process.kill(pid, 'SIGKILL'); } catch { /* never started */ }
    }
    extra.forEach((p) => p.kill('SIGKILL'));
  };
  after(() => {
    the.clear();
    spawnSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-u', the.app]);
    rmSync(the.base, { recursive: true, force: true });
  });

  the.pidsOf = (folder) => readFileSync(join(folder, 'pids.log'), 'utf8').trim().split('\n').map(Number);
  the.lastPid = (folder) => the.pidsOf(folder).at(-1);

  the.copy = (name) => {
    const folder = join(the.base, name);
    for (const dir of ['ui', 'job-search/node_modules', 'scripts/launcher']) mkdirSync(join(folder, dir), { recursive: true });
    writeFileSync(join(folder, 'Start Ownbuddy.command'), '');
    writeFileSync(join(folder, 'ui', 'server.mjs'), server);
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'job-search', 'node_modules', '.package-lock.json'), '{}'); // nothing to install
    for (const f of ['app.sh', 'common.sh']) copyFileSync(join(ROOT, 'scripts', 'launcher', f), join(folder, 'scripts', 'launcher', f));
    folders.push(folder);
    return folder;
  };
  the.followed = (folder) => folders.push(folder);

  // What the maker would have written, for a new folder and port. The app's own preferences start empty.
  the.world = (name, { node = process.execPath, earlierUse = false } = {}) => {
    port = port >= last ? first : port + 1;
    const folder = the.copy(name);
    const { config } = places({ OWNBUDDY_MAC_APP_DIR: the.appDir });
    writeFileSync(config, JSON.stringify({ v: 1, folder, node, port, earlierUse }));
    rmSync(join(the.appDir, 'Application Support', 'Ownbuddy', 'test-preferences.json'), { force: true });
    return { folder, port, url: `http://127.0.0.1:${port}`, config: () => JSON.parse(readFileSync(config, 'utf8')) };
  };

  // A program that was there before the app: a server from some folder, or anything else on the port.
  the.before = async (folder, at, file = 'ui/server.mjs') => {
    const child = spawn(process.execPath, [file], { cwd: folder, stdio: 'ignore', env: { PATH: '/usr/bin:/bin', PORT: String(at) } });
    extra.push(child);
    await until(() => fetch(`http://127.0.0.1:${at}/`).then(() => true, () => false), 'it listens');
    return child;
  };

  the.open = () => {
    const child = spawn(the.binary, [], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        HOME: join(the.base, 'home'), SHELL: '/nowhere', TMPDIR: tmpdir(), OWNBUDDY_ALERTS: '0', OWNBUDDY_UPDATE_CHECK: '0',
        LAUNCHER_NODE_PLACES: '/nowhere/node', PLACEHOLDER_KEY_FROM_THE_SHELL: 'placeholder',
      },
    });
    let text = ''; const waiting = [];
    child.stdout.on('data', (d) => {
      text += d;
      const lines = text.split('\n');
      text = lines.pop();
      for (const line of lines) if (line.includes('ownbuddyTestDriver')) waiting.shift()?.(JSON.parse(line));
    });
    const app = { child };
    app.say = (cmd, more = {}) => new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`no answer to ${cmd}`)), 25000);
      waiting.push((a) => { clearTimeout(timer); ok(a); });
      child.stdin.write(`${JSON.stringify({ cmd, ...more })}\n`);
    });
    app.state = () => app.say('state');
    app.when = (check, what, ms) => until(async () => { const s = await app.state(); return check(s) && s; }, what, ms);
    app.on = (screen, ms) => app.when((s) => s.screen === screen && !s.loading, `screen ${screen}`, ms);
    app.press = async (button) => assert.equal((await app.say('press', { button })).ok, true, `button ${button}`);
    app.menu = async (item) => assert.equal((await app.say('menu', { item })).ok, true, `menu ${item}`);
    app.js = async (code) => {
      const got = await app.say('js', { code });
      assert.equal(got.ok, true, `${code}: ${got.error}`);
      return got.value;
    };
    app.ended = () => until(() => child.exitCode !== null || child.signalCode !== null, 'the app ended');
    app.quit = async () => { await app.say('quit'); await app.ended(); };
    apps.push(app);
    return app;
  };

  // Light and dark, narrow and wide. of: 'dialog', 'window', 'frame' or 'pdf'; without it, what is in the window.
  the.shoot = async (app, name, more = {}, extraCheck = null) => {
    if (!pictures) return;
    for (const look of ['light', 'dark']) {
      for (const width of [390, 1200]) {
        await app.say('look', { name: look });
        await app.say('size', { width, height: width === 390 ? 640 : 800 });
        await sleep(200);
        if (extraCheck) await extraCheck(width);
        assert.equal((await app.say('picture', { file: join(pictures, `${name}-${look}-${width}.png`), ...more })).ok, true, name);
      }
    }
    await app.say('look', { name: 'light' });
    await app.say('size', { width: 1200, height: 800 });
  };
  return the;
}
