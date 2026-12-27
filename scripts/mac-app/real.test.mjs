// With Apple's real tools, on a Mac only: both processors compile, the made app is in order, and the test build is
// driven through its life: start, join, quit, restart, lost server, moved folder, and each of its own screens.
// The pages in the window are in real-pages.test.mjs. Made-up servers in temporary folders, on ports 3180 to 3185; every one is stopped by its pid.
// OWNBUDDY_MAC_APP_PICTURES=<folder> also saves pictures of every screen, light and dark, narrow and wide.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flags, MIN_MACOS, places, SOURCE_DIR } from './place.mjs';
import { make, remove } from './make.mjs';
import { alive, driven, skip, sleep, until } from './real-world.mjs';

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
    if (existsSync('mute')) { r.writeHead(503); return r.end(); }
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

describe('the life of the app, driven', { skip }, () => {
  const the = driven(SERVER, [3180, 3185]);
  const { world, copy, open, shoot: pictureOf, lastPid, pidsOf } = the;
  // The native screens: their buttons are also checked to be in the middle.
  const shoot = (app, name, more = {}) => pictureOf(app, name, more, async () => {
    const { shown } = await app.state();
    if (!more.of && shown.buttons?.length) assert.ok(Math.abs(shown.offCentre) < 10, `${name}: buttons off centre by ${shown.offCentre}`);
  });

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
    assert.equal(env.OWNBUDDY_MAC_APP_DIR && realpathSync(env.OWNBUDDY_MAC_APP_DIR), the.appDir); // the test build only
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
    const theirs = await the.before(w.folder, w.port);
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
    await app.ended();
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
    const moved = join(the.base, 'moved here');
    renameSync(w.folder, moved);
    the.followed(moved);
    app = open();
    await app.on('page');
    assert.equal(w.config().folder, moved);
    await app.quit();

    rmSync(join(the.appDir, 'Application Support', 'Ownbuddy', 'test-preferences.json'));
    const again = join(the.base, 'moved again');
    renameSync(moved, again);
    the.followed(again);
    app = open();
    let s = await app.on('folder-gone');
    assert.deepEqual([s.shown.title, s.shown.red, s.shown.buttons], ['Ownbuddy cannot find its folder', '', ['Quit', 'Choose the folder…']]);
    await shoot(app, 'folder-gone');
    await app.press('Choose the folder…');
    assert.equal((await app.state()).choosing, true);
    await app.say('choose', { path: join(the.base, 'home') });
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
    const theirs = await the.before(other, w.port);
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
    const theirs = await the.before(site, w.port, 'web.mjs');
    const app = open();
    const s = await app.on('port');
    assert.deepEqual([s.shown.title, s.shown.buttons, s.address], ['Ownbuddy cannot start yet', ['Quit', 'Try again'], '']);
    await shoot(app, 'port');
    await app.press('Quit');
    await app.ended();
    assert.equal(alive(theirs.pid), true);
    theirs.kill();
  });

  test('Node.js missing or too old', async () => {
    for (const [screen, node] of [['node-missing', '/nowhere/node'], ['node-old', join(the.base, 'old', 'node')]]) {
      mkdirSync(join(the.base, 'old'), { recursive: true });
      writeFileSync(join(the.base, 'old', 'node'), '#!/bin/bash\necho 20.11.0\n', { mode: 0o755 });
      world(screen, { node });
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
    await app.ended();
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
    await app.on('starting').catch(async (e) => assert.fail(`${e.message}: ${JSON.stringify(await app.state())}`));
    await shoot(app, 'starting');
    const s = await app.on('slow');
    assert.deepEqual([s.shown.title, s.shown.buttons, s.shown.primary], ['Still starting', ['Quit'], '']);
    await shoot(app, 'slow');
    await app.press('Quit');
    await app.ended();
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
    const bin = join(the.base, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'node'), `#!/bin/bash\nif [ "$1" = -p ]; then echo 22.14.0; else exec "${process.execPath}" "$@"; fi\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'npm'), `#!/bin/bash\nsleep 60 &\necho "$$ $!" > "${join(bin, 'npm.pid')}"\nwait\n`, { mode: 0o755 });
    const w = world('parts', { node: join(bin, 'node') });
    rmSync(join(w.folder, 'job-search', 'node_modules'), { recursive: true });
    const app = open();
    const s = await app.on('setting-up');
    assert.deepEqual([s.shown.title, s.shown.text, s.shown.buttons], ['Getting Ownbuddy ready', 'This takes a few minutes. You can wait here.', ['Quit']]);
    await until(() => existsSync(join(bin, 'npm.pid')), 'npm runs');
    await shoot(app, 'setting-up');
    const npm = readFileSync(join(bin, 'npm.pid'), 'utf8').trim().split(' ').map(Number);
    await app.press('Quit');
    await app.ended();
    await until(() => !npm.some(alive), 'npm stopped');
    assert.equal(existsSync(join(w.folder, 'pids.log')), false);
  });

  // Made-up node and npm in their own folder. npm writes its own pid and its child's, then does what is asked.
  const tools = (name, { npm = 'sleep 60 &\necho "$$ $!" > PIDS\nwait', before = '' } = {}) => {
    const bin = join(the.base, name);
    mkdirSync(bin);
    const pids = join(bin, 'npm.pid');
    writeFileSync(join(bin, 'node'), `#!/bin/bash\nif [ "$1" = -p ]; then ${before}echo 22.14.0; else exec "${process.execPath}" "$@"; fi\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'npm'), `#!/bin/bash\n${npm.replace('PIDS', `"${pids}"`)}\n`, { mode: 0o755 });
    const npmPids = () => readFileSync(pids, 'utf8').trim().split(' ').map(Number);
    return { node: join(bin, 'node'), started: () => existsSync(pids), npmPids };
  };
  const unready = (folder) => rmSync(join(folder, 'job-search', 'node_modules'), { recursive: true });

  test('parts missing after a server was started: the set-up is still one, and Quit stops it', async () => {
    const t = tools('later');
    const w = world('later parts', { node: t.node });
    const app = open();
    await app.on('page');
    unready(w.folder);
    process.kill(lastPid(w.folder), 'SIGKILL');
    await app.on('stopped', 30000);
    await app.press('Start again');
    await app.on('setting-up');
    await until(t.started, 'npm runs');
    const npm = t.npmPids();
    await app.press('Quit');
    await until(() => !npm.some(alive), 'npm stopped', 10000);
    await app.ended();
  });

  test('Quit just before the set-up begins: it is stopped, not waited for', async () => {
    const t = tools('just', { before: 'sleep 3; ' });
    const w = world('just before', { node: t.node });
    unready(w.folder);
    const app = open();
    await app.when((s) => s.phase === 'starting', 'starting');
    await app.say('quit');
    await until(() => app.child.exitCode !== null, 'the app ended', 15000);
    await sleep(500);
    assert.equal(t.started() && t.npmPids().some(alive), false);
  });

  test('a failed set-up names the internet', async () => {
    const t = tools('no-net', { npm: 'exit 1' });
    const w = world('no net', { node: t.node });
    unready(w.folder);
    const app = open();
    const s = await app.on('did-not-start');
    assert.deepEqual([s.shown.title, s.shown.text, s.shown.buttons], ['Ownbuddy did not start',
      'Check your internet connection, then press Try again. If it happens twice, ask the person who helped you set up Ownbuddy, and show them the details.',
      ['Show details', 'Try again']]);
    await shoot(app, 'no-packages');
    await app.quit();
  });

  test('"Make it open this copy" while the app is open: not written back, and the next start uses it', async () => {
    const w = world('first copy');
    const app = open();
    await app.on('page');
    const second = copy('second copy');
    const { config } = places({ OWNBUDDY_MAC_APP_DIR: the.appDir });
    writeFileSync(config, JSON.stringify({ ...w.config(), folder: second }));
    process.kill(lastPid(w.folder), 'SIGKILL');
    await app.on('stopped', 30000);
    await app.press('Start again');
    await app.on('page');
    assert.equal(w.config().folder, second);
    assert.equal(alive(lastPid(second)), true);
    await app.quit();
    await until(() => !alive(lastPid(second)), 'stopped');
  });

  test('our server gives no answer about itself: Quit still stops it', async () => {
    const w = world('silent');
    let app = open();
    await app.on('page');
    app.child.kill('SIGKILL'); // opened again, the app has started nothing itself
    await app.ended();
    app = open();
    assert.equal((await app.on('page')).started, 0);
    await sleep(500);
    writeFileSync(join(w.folder, 'mute'), '');
    await app.say('quit');
    await until(() => app.child.exitCode !== null, 'the app ended without a question', 10000);
    await until(() => !alive(lastPid(w.folder)), 'stopped');
  });

  test('another program takes the port: the page is emptied, no microphone, and the page comes back later', async () => {
    const w = world('taken');
    const site = copy('taking site');
    writeFileSync(join(site, 'web.mjs'), "(await import('node:http')).createServer((q, r) => r.end()).listen(Number(process.env.PORT), '127.0.0.1');");
    const app = open();
    await app.on('page');
    await app.say('load', { url: `${w.url}/letters` });
    await app.when((s) => s.address === `${w.url}/letters` && !s.loading, 'letters');
    assert.equal((await app.state()).microphone, true);
    process.kill(lastPid(w.folder), 'SIGKILL');
    const theirs = await the.before(site, w.port, 'web.mjs');
    const s = await app.on('port', 30000);
    assert.deepEqual([s.address, s.microphone], ['about:blank', false]);
    theirs.kill();
    await until(() => !alive(theirs.pid), 'gone');
    await app.press('Try again');
    await app.when((x) => x.screen === 'page' && !x.loading && x.address === `${w.url}/letters`, 'the same page');
    await app.quit();
  });
});
