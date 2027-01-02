// A made-up "Tailscale" program for tests (specs/iphone.md, design of task 12, I): a small node script in a temp folder with
// state.json beside it. It knows only the four commands Ownbuddy may run and changes its state as the real one does.
// Every call is written to calls.jsonl. Nothing of the real program is run or looked at.
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const HOST = 'home-mac.made-up.ts.net';
export const LOGIN = 'owner@example.com';
export const STATUS = ['status', '--json', '--peers=false'];
export const SERVE_STATUS = ['serve', 'status', '--json'];
export const ON = (port) => ['serve', '--bg', '--yes', '--https=443', `http://127.0.0.1:${port}`];
export const OFF = ['serve', '--yes', '--https=443', '--set-path=/', 'off'];

// The switches: down (the app is closed), state (BackendState), version, tags, https, notJson, huge, slow, noopOn,
// noopOff, deaf (after On nothing can be read), host (a renamed Mac), login; serve: what is shared.
const START = { state: 'Running', version: '1.106.7', https: true, host: HOST, login: LOGIN, serve: {} };

const PROGRAM = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, 'state.json');
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const argv = process.argv.slice(2);
const said = argv.join(' ');
const on = /^serve --bg --yes --https=443 (http:\\/\\/127\\.0\\.0\\.1:\\d+)$/.exec(said);
const kind = said === 'status --json --peers=false' ? 'status' : said === 'serve status --json' ? 'serve'
  : said === 'serve --yes --https=443 --set-path=/ off' ? 'off' : on ? 'on' : 'unknown';
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify({ argv, kind, env: process.env }) + '\\n');
const end = (code, text) => { process.stdout.write(text || ''); process.exitCode = code; };
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const wait = () => setTimeout(() => {}, 60000);
const key = s.host + ':443';

if (kind === 'unknown') end(1, 'unknown words');
else if (s.slow) wait();
else if (s.down) { process.stderr.write('made-up secret: the app is not running'); end(1); }
else if (s.huge) end(0, '{"x":"' + 'x'.repeat(2 * 1024 * 1024) + '"}');
else if (s.notJson) end(0, 'made-up secret, not JSON');
else if (kind === 'status') {
  end(0, JSON.stringify({ Version: s.version + '-t000', BackendState: s.state, CertDomains: s.https ? [s.host] : null,
    Self: { DNSName: s.host + '.', UserID: 1001, Tags: s.tags }, User: { 1001: { LoginName: s.login } } }));
} else if (kind === 'serve') end(s.deaf && s.turnedOn ? 1 : 0, JSON.stringify(s.serve));
else if (kind === 'on') {
  s.turnedOn = true;
  if (!s.https) { process.stdout.write('To enable, visit: https://login.example/f/serve'); save(); wait(); }
  else {
    if (!s.noopOn) {
      s.serve.TCP = { ...s.serve.TCP, 443: { HTTPS: true } };
      const handlers = { ...(s.serve.Web?.[key]?.Handlers), '/': { Proxy: on[1] } };
      s.serve.Web = { ...s.serve.Web, [key]: { Handlers: handlers } };
    }
    save(); end(0, 'Serve started');
  }
} else if (!s.noopOff) {
  const handlers = s.serve.Web?.[key]?.Handlers;
  if (!handlers?.['/']) end(1, 'handler does not exist');
  else {
    delete handlers['/'];
    if (!Object.keys(handlers).length) { delete s.serve.Web[key]; delete s.serve.AllowFunnel?.[key]; }
    if (!Object.keys(s.serve.Web).length) { delete s.serve.Web; delete s.serve.TCP; delete s.serve.AllowFunnel; }
    save(); end(0);
  }
}
`;

// -> { path, set(switches), serve(), calls() }. After the test t the folder goes, and any other command fails it.
export function makeTailscale(t, switches = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ownbuddy-tailscale-')));
  const path = join(dir, 'Tailscale');
  const file = join(dir, 'state.json');
  const log = join(dir, 'calls.jsonl');
  writeFileSync(path, PROGRAM);
  chmodSync(path, 0o755);
  writeFileSync(file, JSON.stringify({ ...START, ...switches }));
  appendFileSync(log, '');
  const state = () => JSON.parse(readFileSync(file, 'utf8'));
  const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  t.after(() => {
    const unknown = existsSync(log) ? calls().filter((c) => c.kind === 'unknown').map((c) => c.argv) : [];
    rmSync(dir, { recursive: true, force: true });
    assert.deepEqual(unknown, [], 'only the four commands may be run');
  });
  return { dir, path, calls, serve: () => state().serve, set: (more) => writeFileSync(file, JSON.stringify({ ...state(), turnedOn: false, ...more })) };
}

// What the program says is shared when our entry is there.
export const shared = (port, host = HOST) => ({ TCP: { 443: { HTTPS: true } }, Web: { [`${host}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } });
