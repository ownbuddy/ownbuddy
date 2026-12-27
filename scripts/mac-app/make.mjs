// Makes, opens and removes the Mac app, on this Mac, with Apple's own tools. No download, no sudo, no shell.
//   node scripts/mac-app/make.mjs make|open|remove|tools [--json] [--first-setup]
// The last line of --json is { ok, reason }. reason: platform, old-macos, tools, disk, no-write, name-taken, slow,
// not-opened, busy or failed.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEADLINE, flags, lockHeld, lookAt, MIN_MACOS, places, readConfig, realish, ROOT, SOURCE_DIR, sourceStamp } from './place.mjs';

const NEEDED = 200 * 1024 * 1024;
const ENTITLEMENTS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.device.audio-input</key><true/></dict></plist>
`;

class Stop extends Error { constructor(reason) { super(reason); this.reason = reason; } }
const done = { ok: true, reason: '' };
const no = (reason) => ({ ok: false, reason });

function why(err) {
  if (err instanceof Stop) return err.reason;
  if (err.killed) return 'slow';
  if (err.code === 'ENOSPC' || /No space left on device/.test(err.stderr ?? '')) return 'disk';
  if (['EACCES', 'EPERM', 'EROFS'].includes(err.code) || /Operation not permitted|Permission denied/.test(err.stderr ?? '')) return 'no-write';
  return 'failed';
}

const run = (file, args, { timeout = 30000 } = {}) => new Promise((ok, fail) => {
  const env = Object.fromEntries(['HOME', 'TMPDIR', 'USER'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  execFile(file, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, env: { ...env, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } },
    (err, stdout, stderr) => (err ? fail(Object.assign(err, { stderr })) : ok({ stdout, stderr })));
});

// A test must never reach the real Applications folder.
function guard(env) {
  if (process.env.NODE_TEST_CONTEXT && !env.OWNBUDDY_MAC_APP_DIR) throw new Error('A test must set OWNBUDDY_MAC_APP_DIR.');
}

function freeAt(path) {
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  const s = statfsSync(at);
  return s.bavail * s.bsize;
}

// One maker or remover at a time. The lock of a program that ended is taken over (place.mjs says which that is).
async function locked(support, bundleId, work) {
  mkdirSync(support, { recursive: true });
  const lock = join(support, 'making');
  try { mkdirSync(lock); } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    if (lockHeld(support)) throw new Stop('busy');
    rmSync(lock, { recursive: true, force: true });
    mkdirSync(lock);
  }
  try {
    writeFileSync(join(lock, 'pid'), String(process.pid));
    for (const name of readdirSync(support)) { // left by a run that was cut off
      // What was moved away and is not our app is someone else's: it stays.
      if (/^draft-\d+$/.test(name) || (/^old-\d+$/.test(name) && lookAt(join(support, name), bundleId).kind === 'ours')) {
        rmSync(join(support, name), { recursive: true, force: true });
      }
    }
    return await work();
  } finally { rmSync(lock, { recursive: true, force: true }); }
}

// earlierUse is what was true when the app was first made: making it again does not change it.
function settings({ env, folder, firstSetup, file }) {
  const port = Number(env.PORT);
  const dataDir = env.OWNBUDDY_DATA_DIR || env.LIFE_OPS_DATA_DIR;
  return {
    v: 1, folder: realish(folder), node: process.execPath, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3100,
    ...(dataDir ? { dataDir } : {}), earlierUse: readConfig(file)?.earlierUse ?? !firstSetup,
  };
}

function saveSettings(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const draft = `${file}.${process.pid}`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, file);
}

async function build({ draft, where, folder, srcDir, exec }) {
  const contents = join(draft, 'Contents');
  const resources = join(contents, 'Resources');
  const icons = join(dirname(draft), 'icon.iconset');
  for (const dir of [join(contents, 'MacOS'), resources, icons]) mkdirSync(dir, { recursive: true });

  const arm = (await exec('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64']).catch((err) => { if (err.killed) throw err; return { stdout: '0' }; })).stdout.trim() === '1';
  const swift = readdirSync(srcDir).filter((n) => n.endsWith('.swift')).sort().map((n) => join(srcDir, n));
  await exec('/usr/bin/xcrun', ['swiftc', ...flags(where.test), '-target', `${arm ? 'arm64' : 'x86_64'}-apple-macosx${MIN_MACOS}`,
    '-o', join(contents, 'MacOS', 'Ownbuddy'), ...swift]);

  // Files are written, not copied, so the download mark of a ZIP does not travel into the app.
  let version = '0.0.0';
  try { version = /^\d+(\.\d+){0,2}/.exec(readFileSync(join(folder, 'version.txt'), 'utf8'))?.[0] ?? version; } catch { /* keep */ }
  const values = { ID: where.bundleId, VERSION: version, STAMP: sourceStamp({ srcDir, test: where.test }) };
  writeFileSync(join(contents, 'Info.plist'), readFileSync(join(srcDir, 'Info.plist'), 'utf8').replace(/\{\{(ID|VERSION|STAMP)\}\}/g, (_, k) => values[k]));

  const large = join(dirname(draft), 'icon-1024.png');
  writeFileSync(large, readFileSync(join(srcDir, 'icon-1024.png')));
  for (const size of [16, 32, 128, 256, 512]) {
    for (const [scale, mark] of [[1, ''], [2, '@2x']]) {
      await exec('/usr/bin/sips', ['-z', String(size * scale), String(size * scale), large, '--out', join(icons, `icon_${size}x${size}${mark}.png`)]);
    }
  }
  await exec('/usr/bin/iconutil', ['-c', 'icns', '-o', join(resources, 'icon.icns'), icons]);

  const entitlements = join(dirname(draft), 'entitlements.plist');
  writeFileSync(entitlements, ENTITLEMENTS);
  await exec('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, draft]);
}

export async function make({ env = process.env, folder = ROOT, srcDir = SOURCE_DIR, exec = run, platform = process.platform,
  freeBytes = freeAt, rename = renameSync, deadlineMs = DEADLINE, firstSetup = false } = {}) {
  guard(env);
  let step = 'start';
  try {
    if (platform !== 'darwin') return no('platform');
    const end = Date.now() + deadlineMs;
    const tool = (file, args) => {
      step = file.split('/').pop();
      const left = end - Date.now();
      if (left <= 0) throw new Stop('slow');
      return exec(file, args, { timeout: left });
    };
    const macos = (await tool('/usr/bin/sw_vers', ['-productVersion'])).stdout.trim();
    if (!(Number(macos.split('.')[0]) >= 13)) return no('old-macos');
    // Before anything else of Apple's: without the tools, swiftc opens Apple's install window.
    let developer = '';
    try { developer = (await tool('/usr/bin/xcode-select', ['-p'])).stdout.trim(); } catch (err) { if (err.reason || err.killed) throw err; }
    if (!developer || !existsSync(developer)) return no('tools');

    step = 'look at what is there';
    const where = places(env);
    const look = () => {
      const there = lookAt(where.app, where.bundleId);
      if (there.kind === 'other') throw new Stop('name-taken');
      return there;
    };
    const there = look();
    if (freeBytes(where.applications) < NEEDED) return no('disk');

    step = 'lock';
    return await locked(where.support, where.bundleId, async () => {
      step = 'settings';
      const before = readConfig(where.config);
      // "Make it open this copy": the same app, only other settings.
      if (there.kind === 'ours' && before && realish(before.folder) !== realish(folder) && there.stamp === sourceStamp({ srcDir, test: where.test })) {
        saveSettings(where.config, settings({ env, folder, firstSetup, file: where.config }));
        return done;
      }
      const work = join(where.support, `draft-${process.pid}`);
      const old = join(where.support, `old-${process.pid}`);
      const log = join(where.support, 'make.log');
      const draft = join(work, 'Ownbuddy.app');
      writeFileSync(log, '');
      let had = false;
      try {
        step = 'build';
        await build({ draft, where, folder, srcDir, exec: tool });
        step = 'put in place';
        mkdirSync(where.applications, { recursive: true });
        had = look().kind === 'ours';
        if (had) {
          rename(where.app, old);
          if (lookAt(old, where.bundleId).kind !== 'ours') { // changed in between: put it back
            had = false;
            rename(old, where.app);
            throw new Stop('name-taken');
          }
        }
        try { rename(draft, where.app); } catch (err) {
          if (had) rename(old, where.app);
          throw err;
        }
        saveSettings(where.config, settings({ env, folder, firstSetup, file: where.config }));
        return done;
      } finally {
        rmSync(work, { recursive: true, force: true });
        if (had) rmSync(old, { recursive: true, force: true }); // only what was seen to be our app
      }
    });
  } catch (err) {
    if (!(err instanceof Stop)) note(env, step, err);
    return no(why(err));
  }
}

// The real error, for whoever helps: the maker's own log, never a page.
function note(env, step, err) {
  try {
    const { support } = places(env);
    mkdirSync(support, { recursive: true });
    appendFileSync(join(support, 'make.log'), `${step}: ${err.stderr || err.message}\n`);
  } catch { /* the reason code still reaches the person */ }
}

export async function remove({ env = process.env } = {}) {
  guard(env);
  try {
    const where = places(env);
    if (lookAt(where.app, where.bundleId).kind === 'other') return no('name-taken');
    return await locked(where.support, where.bundleId, async () => {
      if (lookAt(where.app, where.bundleId).kind === 'ours') {
        const old = join(where.support, `old-${process.pid}`);
        renameSync(where.app, old);
        if (lookAt(old, where.bundleId).kind !== 'ours') { // changed in between: put it back
          renameSync(old, where.app);
          return no('name-taken');
        }
        rmSync(old, { recursive: true, force: true });
      }
      rmSync(where.config, { force: true });
      return done;
    });
  } catch (err) { return no(why(err)); }
}

export async function openApp({ env = process.env, exec = run } = {}) {
  guard(env);
  try {
    const where = places(env);
    if (lookAt(where.app, where.bundleId).kind !== 'ours') return no('not-opened');
    await exec('/usr/bin/open', [where.app]);
    return done;
  } catch { return no('not-opened'); }
}

// Apple's own install window for the developer tools.
export async function tools({ exec = run } = {}) {
  try { await exec('/usr/bin/xcode-select', ['--install']); return done; } catch (err) { return no(why(err)); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realish(process.argv[1])).href) {
  const [word, ...rest] = process.argv.slice(2);
  const action = { make: () => make({ firstSetup: rest.includes('--first-setup') }), open: () => openApp(), remove: () => remove(), tools: () => tools() }[word];
  if (!action) { console.error('Use: node scripts/mac-app/make.mjs make|open|remove|tools [--json] [--first-setup]'); process.exit(2); }
  const result = await action();
  console.log(rest.includes('--json') ? JSON.stringify(result) : (result.ok ? 'Done.' : `Not done: ${result.reason}`));
  process.exitCode = result.ok ? 0 : 1;
}
