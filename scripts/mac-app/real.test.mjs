// With Apple's real tools, on a Mac only: both processors compile, the made app is in order, and the test build is
// driven through its life: start, join, quit, restart, lost server, moved folder, and each of its own screens.
// Made-up servers in temporary folders, on ports 3180 to 3189 only; every one is stopped by its pid.
// OWNBUDDY_MAC_APP_PICTURES=<folder> also saves pictures of every screen, light and dark, narrow and wide.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { flags, MIN_MACOS, places, ROOT, SOURCE_DIR } from './place.mjs';
import { make, remove } from './make.mjs';

const tools = process.platform === 'darwin' && spawnSync('/usr/bin/xcode-select', ['-p']).status === 0;
const skip = !tools && 'needs a Mac with Apple\'s developer tools';

test('a normal build compiles for both processors and has no test driver', { skip }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-app-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const swift = readdirSync(SOURCE_DIR).filter((n) => n.endsWith('.swift')).map((n) => join(SOURCE_DIR, n));
  for (const arch of ['arm64', 'x86_64']) {
    const out = join(dir, arch);
    execFileSync('/usr/bin/xcrun', ['swiftc', ...flags(false), '-warnings-as-errors', '-target', `${arch}-apple-macosx${MIN_MACOS}`, '-o', out, ...swift]);
    assert.equal(readFileSync(out).includes('ownbuddyTestDriver'), false, arch);
  }
});

test('the made app is signed, readable and removed again', { skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mac-app-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { OWNBUDDY_MAC_APP_DIR: dir, PORT: '3180' };
  assert.deepEqual(await make({ env }), { ok: true, reason: '' });
  const { app } = places(env);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);
  execFileSync('/usr/bin/plutil', ['-lint', join(app, 'Contents', 'Info.plist')], { stdio: 'pipe' });
  const signed = spawnSync('/usr/bin/codesign', ['-d', '--entitlements', '-', '--verbose=2', app], { encoding: 'utf8' });
  assert.match(signed.stderr, /runtime/);
  assert.match(signed.stdout, /audio-input/);
  assert.ok(readFileSync(join(app, 'Contents', 'MacOS', 'Ownbuddy')).includes('ownbuddyTestDriver'));
  assert.deepEqual(await remove({ env }), { ok: true, reason: '' });
});

// A made-up Ownbuddy: one page, GET /mac-app/state as in 9.4, and /restart, which does what Update now does.
const SERVER = `const { createServer } = await import('node:http');
const { appendFileSync, existsSync, writeFileSync } = await import('node:fs');
const { spawn } = await import('node:child_process');
appendFileSync('pids.log', process.pid + '\\n');
writeFileSync('env.json', JSON.stringify(process.env));
const run = String(process.pid);
const server = createServer((q, r) => {
  const token = q.headers['x-ownbuddy-app'];
  if (q.url === '/mac-app/state') {
    if (token === undefined) { r.writeHead(404); return r.end(); }
    r.setHeader('content-type', 'application/json');
    return r.end(JSON.stringify({ v: 1, run, mine: token === process.env.OWNBUDDY_APP_TOKEN, tasks: 0 }));
  }
  if (q.url === '/restart') {
    r.end();
    server.close();
    server.closeAllConnections();
    return setTimeout(() => {
      spawn(process.execPath, ['ui/server.mjs'], { detached: true, stdio: 'ignore', env: process.env }).unref();
      process.exit(0);
    }, 12000);
  }
  r.setHeader('content-type', 'text/html; charset=utf-8');
  r.end('<title>Home - Ownbuddy</title><h1>Made-up Ownbuddy</h1><p>' + q.url + '</p>');
});
if (!existsSync('never-listen')) server.listen(Number(process.env.PORT), '127.0.0.1');
else setInterval(() => {}, 1000);
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await sleep(200);
  }
}

describe('the life of the app, driven', { skip }, () => {
  const pictures = process.env.OWNBUDDY_MAC_APP_PICTURES;
  let base; let appDir; let binary; let port = 3179;
  const folders = []; const apps = []; const extra = [];

  before(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'mac-app-life-')));
    appDir = join(base, 'test-app');
    mkdirSync(appDir);
    mkdirSync(join(base, 'home'));
    assert.deepEqual(await make({ env: { OWNBUDDY_MAC_APP_DIR: appDir, PORT: '3180' } }), { ok: true, reason: '' });
    binary = join(places({ OWNBUDDY_MAC_APP_DIR: appDir }).app, 'Contents', 'MacOS', 'Ownbuddy');
    if (pictures) mkdirSync(pictures, { recursive: true });
  });
  after(() => {
    apps.forEach((a) => a.child.kill('SIGKILL'));
    for (const folder of folders) {
      try { for (const pid of pidsOf(folder)) if (alive(pid)) process.kill(pid, 'SIGKILL'); } catch { /* never started */ }
    }
    extra.forEach((p) => p.kill('SIGKILL'));
    rmSync(base, { recursive: true, force: true });
  });

  const pidsOf = (folder) => readFileSync(join(folder, 'pids.log'), 'utf8').trim().split('\n').map(Number);
  const lastPid = (folder) => pidsOf(folder).at(-1);

  function copy(name) {
    const folder = join(base, name);
    for (const dir of ['ui', 'node_modules', 'scripts/launcher']) mkdirSync(join(folder, dir), { recursive: true });
    writeFileSync(join(folder, 'Start Ownbuddy.command'), '');
    writeFileSync(join(folder, 'ui', 'server.mjs'), SERVER);
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'node_modules', '.package-lock.json'), '{}');
    for (const f of ['app.sh', 'common.sh']) copyFileSync(join(ROOT, 'scripts', 'launcher', f), join(folder, 'scripts', 'launcher', f));
    folders.push(folder);
    return folder;
  }

  // What the maker would have written, for a new folder and port. The app's own preferences start empty.
  function world(name, node = process.execPath) {
    port += 1;
    if (port > 3189) port = 3180;
    const folder = copy(name);
    const { config } = places({ OWNBUDDY_MAC_APP_DIR: appDir });
    writeFileSync(config, JSON.stringify({ v: 1, folder, node, port, earlierUse: true }));
    rmSync(join(appDir, 'Application Support', 'Ownbuddy', 'test-preferences.json'), { force: true });
    return { folder, port, config: () => JSON.parse(readFileSync(config, 'utf8')) };
  }

  // A program that was there before the app: a server from some folder, or anything else on the port.
  async function before_(folder, at, file = 'ui/server.mjs') {
    const child = spawn(process.execPath, [file], { cwd: folder, stdio: 'ignore', env: { PATH: '/usr/bin:/bin', PORT: String(at) } });
    extra.push(child);
    await until(() => fetch(`http://127.0.0.1:${at}/`).then(() => true, () => false), 'it listens');
    return child;
  }

  function open() {
    const child = spawn(binary, [], {
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        HOME: join(base, 'home'), SHELL: '/nowhere', TMPDIR: tmpdir(), OWNBUDDY_ALERTS: '0', OWNBUDDY_UPDATE_CHECK: '0',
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
    const app = { child, ended: new Promise((r) => child.on('exit', r)) };
    app.say = (cmd, more = {}) => new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`no answer to ${cmd}`)), 25000);
      waiting.push((a) => { clearTimeout(timer); ok(a); });
      child.stdin.write(`${JSON.stringify({ cmd, ...more })}\n`);
    });
    app.state = () => app.say('state');
    app.on = (screen, ms) => until(async () => { const s = await app.state(); return s.screen === screen && !s.loading && s; }, `screen ${screen}`, ms);
    app.press = async (button) => assert.equal((await app.say('press', { button })).ok, true, `button ${button}`);
    app.quit = async () => { await app.say('quit'); await ended(app); };
    apps.push(app);
    return app;
  }
  const ended = (app) => until(() => app.child.exitCode !== null || app.child.signalCode !== null, 'the app ended');

  async function shoot(app, name, more = {}) {
    if (!pictures) return;
    for (const look of ['light', 'dark']) {
      for (const width of [390, 1200]) {
        await app.say('look', { name: look });
        await app.say('size', { width, height: width === 390 ? 640 : 800 });
        await sleep(150);
        const { shown } = await app.state();
        if (!more.of && shown.buttons?.length) assert.ok(Math.abs(shown.offCentre) < 10, `${name} ${width}: buttons off centre by ${shown.offCentre}`);
        assert.equal((await app.say('picture', { file: join(pictures, `${name}-${look}-${width}.png`), ...more })).ok, true, name);
      }
    }
    await app.say('look', { name: 'light' });
  }

  test('nothing running: it starts one with a clean environment, and Quit stops it', async () => {
    const w = world('start');
    const app = open();
    const s = await app.on('page');
    assert.equal(s.address, `http://127.0.0.1:${w.port}/`);
    assert.equal(s.title, 'Home - Ownbuddy');
    const pid = lastPid(w.folder);
    assert.equal(s.started, pid);
    const env = JSON.parse(readFileSync(join(w.folder, 'env.json'), 'utf8'));
    assert.equal(env.PLACEHOLDER_KEY_FROM_THE_SHELL, undefined);
    assert.equal(env.LANG, 'en_US.UTF-8');
    assert.equal(env.PORT, String(w.port));
    assert.ok(env.OWNBUDDY_APP_TOKEN.length > 30);
    await app.say('close');
    assert.equal((await app.state()).screen, 'closed');
    assert.equal(alive(pid), true);
    await app.say('reopen');
    await app.on('page');
    await app.quit();
    await until(() => !alive(pid), 'the server stopped');
  });

  test('a server somebody else started: joined, never stopped, and the app says so', async () => {
    const w = world('join');
    const theirs = await before_(w.folder, w.port);
    let app = open();
    let s = await app.on('page');
    assert.equal(s.started, 0);
    await app.say('quit');
    s = await until(async () => { const got = await app.state(); return got.dialog.text && got; }, 'the question');
    assert.equal(s.dialog.title, 'Ownbuddy keeps running');
    assert.equal(s.dialog.text, 'This app did not start it, so quitting the app does not stop it. To stop it, double-click Stop Ownbuddy in the Ownbuddy folder.');
    assert.deepEqual(s.dialog.buttons, ['Quit the app', 'Cancel']);
    await shoot(app, 'keeps-running', { of: 'dialog' });
    await app.press('Cancel');
    await until(async () => (await app.state()).phase === 'up', 'still open');
    await app.say('quit');
    await until(async () => (await app.state()).dialog.text, 'asked again');
    await app.press('Do not show this again');
    await app.press('Quit the app');
    await ended(app);
    assert.equal(alive(theirs.pid), true);
    app = open();
    await app.on('page');
    await app.quit(); // not asked again
    assert.equal(alive(theirs.pid), true);
    theirs.kill();
  });

  test('a restart (Update now): the window comes back by itself and the server is still ours', async () => {
    const w = world('restart');
    const app = open();
    await app.on('page');
    await app.say('load', { url: `http://127.0.0.1:${w.port}/tasks` });
    await app.on('page');
    const first = lastPid(w.folder);
    await fetch(`http://127.0.0.1:${w.port}/restart`, { headers: { connection: 'close' } });
    await app.on('restarting');
    assert.equal((await app.state()).shown.title, 'Ownbuddy is restarting');
    await shoot(app, 'restarting');
    const s = await app.on('page', 30000);
    assert.notEqual(lastPid(w.folder), first);
    assert.equal(s.address, `http://127.0.0.1:${w.port}/tasks`);
    await app.quit();
    await until(() => !alive(lastPid(w.folder)), 'the restarted server stopped');
  });

  test('the server is killed: Stopped, then Start again returns to the same page', async () => {
    const w = world('killed');
    const app = open();
    await app.on('page');
    await app.say('load', { url: `http://127.0.0.1:${w.port}/letters` });
    await app.on('page');
    const first = lastPid(w.folder);
    process.kill(first, 'SIGKILL');
    const s = await app.on('stopped', 30000);
    assert.equal(s.shown.text, 'Your saved files are still there. Text you typed but did not save may be lost.');
    assert.deepEqual(s.shown.buttons, ['Show details', 'Start again']);
    assert.equal(s.shown.primary, 'Start again');
    const tab = async () => { await app.say('tab'); return (await app.state()).shown.focus; };
    assert.deepEqual([await tab(), await tab(), await tab()], ['Show details', 'Start again', 'Show details']); // left to right
    await app.say('size', { width: 390, height: 640 }); // stacked: the primary is on top, so it comes first
    assert.deepEqual([await tab(), await tab()], ['Start again', 'Show details']);
    await app.say('size', { width: 1200, height: 800 });
    await shoot(app, 'stopped');
    await app.press('Show details');
    assert.deepEqual((await app.state()).revealed, [join(w.folder, 'data', 'ui-state', 'launcher.log')]);
    await app.press('Start again');
    assert.equal((await app.on('page')).address, `http://127.0.0.1:${w.port}/letters`);
    assert.notEqual(lastPid(w.folder), first);
    await app.quit();
    await until(() => !alive(lastPid(w.folder)), 'stopped');
  });

  test('the folder was moved: followed by itself; gone: asked for, and a wrong one is named', async () => {
    const w = world('moving');
    let app = open();
    await app.on('page');
    await app.quit();
    const moved = join(base, 'moved here');
    renameSync(w.folder, moved);
    folders.push(moved);
    app = open();
    await app.on('page');
    assert.equal(w.config().folder, moved);
    await app.quit();

    rmSync(join(appDir, 'Application Support', 'Ownbuddy', 'test-preferences.json'));
    const again = join(base, 'moved again');
    renameSync(moved, again);
    folders.push(again);
    app = open();
    let s = await app.on('folder-gone');
    assert.deepEqual([s.shown.title, s.shown.red, s.shown.buttons], ['Ownbuddy cannot find its folder', '', ['Quit', 'Choose the folder…']]);
    await shoot(app, 'folder-gone');
    await app.press('Choose the folder…');
    assert.equal((await app.state()).choosing, true);
    await app.say('choose', { path: join(base, 'home') });
    s = await app.on('folder-gone');
    assert.equal(s.shown.red, 'That is not the Ownbuddy folder. Choose the folder that holds the file Start Ownbuddy.');
    await shoot(app, 'folder-wrong');
    await app.say('choose', { path: again });
    await app.on('page');
    assert.equal(w.config().folder, again);
    await app.quit();
    await until(() => !alive(lastPid(again)), 'stopped');
  });

  test('another copy on the port: named, not stopped; Try again after it was stopped', async () => {
    const w = world('mine');
    const other = copy('Other copy');
    const theirs = await before_(other, w.port);
    let app = open();
    const s = await app.on('copy');
    assert.equal(s.shown.text, 'That copy is in the folder “Other copy”. To use this one, stop the other with its Stop Ownbuddy file, then press Try again.');
    await shoot(app, 'copy');
    await app.quit();
    assert.equal(alive(theirs.pid), true);
    app = open();
    await app.on('copy');
    theirs.kill();
    await until(() => !alive(theirs.pid), 'gone');
    await app.press('Try again');
    await app.on('page');
    await app.quit();
  });

  test('another program on the port', async () => {
    const w = world('port');
    const site = copy('site');
    writeFileSync(join(site, 'web.mjs'), "(await import('node:http')).createServer((q, r) => r.end()).listen(Number(process.env.PORT), '127.0.0.1');");
    const theirs = await before_(site, w.port, 'web.mjs');
    const app = open();
    const s = await app.on('port');
    assert.deepEqual([s.shown.title, s.shown.buttons, s.address], ['Ownbuddy cannot start yet', ['Quit', 'Try again'], '']);
    await shoot(app, 'port');
    await app.press('Quit');
    await ended(app);
    assert.equal(alive(theirs.pid), true);
    theirs.kill();
  });

  test('Node.js missing or too old', async () => {
    for (const [screen, node] of [['node-missing', '/nowhere/node'], ['node-old', join(base, 'old', 'node')]]) {
      mkdirSync(join(base, 'old'), { recursive: true });
      writeFileSync(join(base, 'old', 'node'), '#!/bin/bash\necho 20.11.0\n', { mode: 0o755 });
      world(screen, node);
      const app = open();
      const s = await app.on(screen);
      assert.deepEqual(s.shown.buttons, ['Download Node.js', 'Try again']);
      await shoot(app, screen);
      await app.press('Download Node.js');
      assert.deepEqual((await app.state()).outside, ['https://nodejs.org/en/download']);
      await app.quit();
    }
  });

  test('folder access refused, and a version without the Mac app', async () => {
    const w = world('refused');
    const start = join(w.folder, 'Start Ownbuddy.command');
    chmodSync(start, 0o000);
    let app = open();
    const s = await app.on('access');
    assert.equal(s.shown.title, 'Ownbuddy may not open its folder');
    await shoot(app, 'access');
    await app.press('Open System Settings');
    assert.match((await app.state()).outside[0], /^x-apple\.systempreferences:/);
    chmodSync(start, 0o644);
    await app.press('Try again');
    await app.on('page');
    await app.quit();

    rmSync(join(w.folder, 'scripts', 'launcher', 'app.sh'));
    app = open();
    const none = await app.on('no-mac-app');
    assert.deepEqual([none.shown.title, none.shown.buttons, none.shown.primary], ['This version has no Mac app', ['Quit'], 'Quit']);
    await shoot(app, 'no-mac-app');
    await app.press('Quit');
    await ended(app);
  });

  test('the server ends at once: did not start', async () => {
    const w = world('ends');
    writeFileSync(join(w.folder, 'ui', 'server.mjs'), '');
    const app = open();
    const s = await app.on('did-not-start');
    assert.deepEqual(s.shown.buttons, ['Show details', 'Try again']);
    await shoot(app, 'did-not-start');
    writeFileSync(join(w.folder, 'ui', 'server.mjs'), SERVER);
    await app.press('Try again');
    await app.on('page');
    await app.quit();
  });

  test('no answer: Starting, Still starting, and Quit leaves no server behind', async () => {
    const w = world('slow');
    writeFileSync(join(w.folder, 'never-listen'), '');
    let app = open();
    await app.on('starting');
    await shoot(app, 'starting');
    const s = await app.on('slow');
    assert.deepEqual([s.shown.title, s.shown.buttons, s.shown.primary], ['Still starting', ['Quit'], '']);
    await shoot(app, 'slow');
    await app.press('Quit');
    await ended(app);
    await until(() => !alive(lastPid(w.folder)), 'the coming server stopped');
    app = open(); // quit at once, while app.sh is still starting it
    await until(async () => (await app.state()).phase === 'starting', 'starting');
    await app.quit();
    await sleep(1000);
    assert.equal(existsSync(join(w.folder, 'pids.log')) && pidsOf(w.folder).some(alive), false);
  });

  test('after 60 seconds without an answer: did not start, and Try again stops the stuck one first', { timeout: 120000 }, async () => {
    const w = world('stuck');
    writeFileSync(join(w.folder, 'never-listen'), '');
    const app = open();
    await app.on('did-not-start', 75000);
    const stuck = lastPid(w.folder);
    rmSync(join(w.folder, 'never-listen'));
    await app.press('Try again');
    await app.on('page');
    assert.equal(alive(stuck), false);
    await app.quit();
    await until(() => !alive(lastPid(w.folder)), 'stopped');
  });

  test('first start with parts missing: Getting Ownbuddy ready, and Quit stops the set-up', async () => {
    const bin = join(base, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'node'), `#!/bin/bash\nif [ "$1" = -p ]; then echo 22.14.0; else exec "${process.execPath}" "$@"; fi\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'npm'), `#!/bin/bash\nsleep 60 &\necho "$$ $!" > "${join(bin, 'npm.pid')}"\nwait\n`, { mode: 0o755 });
    const w = world('parts', join(bin, 'node'));
    rmSync(join(w.folder, 'node_modules'), { recursive: true });
    const app = open();
    const s = await app.on('setting-up');
    assert.deepEqual([s.shown.title, s.shown.text, s.shown.buttons], ['Getting Ownbuddy ready', 'This takes a few minutes. You can wait here.', ['Quit']]);
    await until(() => existsSync(join(bin, 'npm.pid')), 'npm runs');
    await shoot(app, 'setting-up');
    const npm = readFileSync(join(bin, 'npm.pid'), 'utf8').trim().split(' ').map(Number);
    await app.press('Quit');
    await ended(app);
    await until(() => !npm.some(alive), 'npm stopped');
    assert.equal(existsSync(join(w.folder, 'pids.log')), false);
  });
});
