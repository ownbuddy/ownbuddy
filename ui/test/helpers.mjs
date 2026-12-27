import './guard-env.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve, sep } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON } from '../src/modules.mjs';

export const TODAY = '2026-12-09';

// Throws unless the folder exists and, after resolving links, sits under the real temp folder.
export function assertUnderTemp(p) {
  const tmp = realpathSync(tmpdir()) + sep;
  // a folder that does not exist yet is judged by its nearest existing parent
  let real = resolve(p);
  const rest = [];
  for (;;) {
    try { real = realpathSync(real); break; } catch {
      const up = dirname(real);
      if (up === real) throw new Error('refusing a folder that cannot be resolved');
      rest.unshift(basename(real));
      real = up;
    }
  }
  real = join(real, ...rest);
  if (!(real + sep).startsWith(tmp) || real + sep === tmp) {
    throw new Error('refusing a folder outside the temp dir');
  }
  return real;
}

// Makes a temp data folder and a temp repo root. Refuses anything outside tmpdir.
// The CV, profile and target role a job score asks for first (made up). Gives the folder back.
export function withCv(dataDir) {
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  writeFileSync(join(dataDir, 'career', 'cv.md'), '# Sam Example\n\nBaker of bread.\n');
  writeFileSync(join(dataDir, 'career', 'config', 'profile.yml'), 'candidate:\n  full_name: Sam Example\ntarget_roles:\n  primary:\n    - "Baker"\n');
  return dataDir;
}

export function makeTemp() {
  const base = mkdtempSync(join(tmpdir(), 'ownbuddy-ui-'));
  const dataDir = join(base, 'data');
  const rootDir = join(base, 'root');
  mkdirSync(dataDir);
  mkdirSync(rootDir);
  try {
    assertUnderTemp(dataDir);
    assertUnderTemp(rootDir);
  } catch (e) {
    rmSync(base, { recursive: true, force: true });
    throw e;
  }
  return { base, dataDir, rootDir, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

// files: { 'relative/path.md': 'text' }, written under dir.
export function writeFiles(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
}

// Starts the app on 127.0.0.1, port 0. Returns { server, port, close }.
export async function startApp(opts = {}) {
  const temp = opts.dataDir && opts.rootDir ? null : makeTemp();
  const dataDir = opts.dataDir ?? temp.dataDir;
  const rootDir = opts.rootDir ?? temp.rootDir;
  try {
    assertUnderTemp(dataDir);
    assertUnderTemp(rootDir);
  } catch (e) {
    temp?.cleanup();
    throw e;
  }
  // The founder's copy has a project/ folder; tests pass noProject: true to model a friend's copy.
  if (!opts.noProject) mkdirSync(join(rootDir, 'project'), { recursive: true });
  // look: left out, the tests get 'classic'; 'route' asks for the new one; null lets the saved choice count, as in the app.
  // The free space of the computer is printed on Backups and moves by itself: tests that compare two pages need one number.
  const disks = { homeFree: () => 500e9, ...opts.disks };
  const app = createApp({ today: TODAY, fetchRates: async () => '', ...opts, disks, look: opts.look === undefined ? 'classic' : opts.look, modules: opts.modules === undefined ? ALL_ON : opts.modules, dataDir, rootDir });
  const server = createServer(app);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    server, temp, port: server.address().port,
    close: async () => {
      await new Promise((ok) => server.close(ok));
      temp?.cleanup();
    },
  };
}

// get(port, path, { method, host, address }) -> { status, headers, body }
export function get(port, path, { method = 'GET', host, address = '127.0.0.1' } = {}) {
  return new Promise((ok, fail) => {
    const headers = host === null ? {} : { Host: host ?? `localhost:${port}` };
    const req = request({ host: address, port, path, method, headers, setHost: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end();
  });
}

// The check before a push shows the test process a later day (scripts/checks/later-day.mjs, whose Date is built on the
// real one) and the time zone UTC. A program the app starts gets a clean environment: the computer's clock and zone. For a
// test that compares the two, this process takes both as well. On a computer already on UTC and today it changes nothing.
export function computerClock(t) {
  const [later, zone] = [Date, process.env.TZ];
  const real = Object.getPrototypeOf(Date);
  if (real !== Function.prototype) globalThis.Date = real;
  delete process.env.TZ;
  t.after(() => { globalThis.Date = later; if (zone !== undefined) process.env.TZ = zone; });
}
