// The Windows set-up: what can be checked without Windows. The real run is for the Windows check on GitHub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPOSITORY } from '../update/update.mjs';
import { claudePlaces } from '../../ui/src/run/windows.mjs';

const root = join(import.meta.dirname, '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const LINE = 'irm https://raw.githubusercontent.com/ownbuddy/ownbuddy/main/site/windows.ps1 | iex';
const setup = read('site/windows.ps1');
const start = read('scripts/launcher/windows/start.ps1');
const code = (t) => t.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');

test('the page, the README and the helper name the same line', () => {
  for (const f of ['site/index.html', 'README.md', 'site/windows.ps1']) assert.ok(read(f).includes(LINE), f);
});

test('Windows PowerShell can read both files: plain ASCII only', () => {
  for (const t of [setup, start]) assert.doesNotMatch(t, /[^\x00-\x7f]/);
});

test('the pasted helper never closes the window of the person and never asks for an administrator', () => {
  const c = code(setup).replace(/'[^'\n]*'|"[^"\n]*"/g, "''");
  assert.doesNotMatch(c, /\bexit\b/i);
  assert.doesNotMatch(code(setup), /RunAs/i);
});

test('downloads come over https from three known places, and a ZIP is opened only after its fingerprint fits', () => {
  const hosts = new Set([...code(setup).matchAll(/https?:\/\/([^/'"\s]+)/g)].map((m) => m[0].startsWith('https:') && m[1]));
  assert.deepEqual([...hosts].sort(), ['claude.ai', 'github.com', 'nodejs.org']);
  assert.ok(setup.includes(`$repository = '${REPOSITORY}'`));
  assert.equal([...setup.matchAll(/'MinGit-[^']+', '[0-9a-f]{64}'/g)].length, 2);
  assert.ok(setup.indexOf('Get-FileHash') < setup.indexOf("tar.exe') @('-xf'"));
});

test('the helper looks for Claude Code where the app looks', () => {
  for (const p of claudePlaces('C:\\Users\\sam')) assert.ok(setup.includes(`'${p.slice('C:\\Users\\sam\\'.length)}'`), p);
});

test('the icons open a file that is there', () => {
  assert.match(setup, /scripts\\launcher\\windows\\start\.ps1/);
  assert.ok(existsSync(join(root, 'scripts', 'launcher', 'windows', 'start.ps1')));
});

test('stopping takes everything Ownbuddy started with it, and an older copy is never called a strange folder', () => {
  assert.doesNotMatch(start, /Stop-Process/);
  assert.match(start, /taskkill\.exe'\) \/PID \$id \/T \/F/);
  assert.ok(setup.indexOf("'ui\\server.mjs'") > 0 && setup.indexOf("'ui\\server.mjs'") < setup.indexOf('Rename that folder'));
});

test('a closed window on Windows ends a running task', () => {
  const run = (platform) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { spawn } from 'node:child_process';
    import { hookExit, LIVE } from ${JSON.stringify(pathToFileURL(join(root, 'ui', 'src', 'run', 'run-support.mjs')).href)};
    const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 90000)'], { detached: true, stdio: 'ignore' });
    LIVE.add(c); hookExit(c, undefined, '${platform}'); console.log(c.pid);
    setTimeout(() => process.kill(process.pid, 'SIGHUP'), 200);`], { encoding: 'utf8', timeout: 60000 });
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const r = run('win32');
  assert.equal(r.status, 129, r.stderr);
  assert.equal(alive(Number(r.stdout)), false);
});
