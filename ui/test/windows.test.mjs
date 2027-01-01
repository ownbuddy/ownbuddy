// What Ownbuddy does differently on Windows: where Claude Code is found, the environment, the folder names in permission
// rules, the prompt on standard input, and the session hook. Made-up names only. These run on every system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { candidatePaths } from '../src/run/claude.mjs';
import { buildEnv } from '../src/run/exec.mjs';
import { diskPath, rulePath, windowsEnv } from '../src/run/windows.mjs';
import { CAPS, argValue, claudeCliArgs, secretDeny, verifyClaudeArgs } from '../src/run/claude-args.mjs';
import { planClaudeRun } from '../src/run/claude-launch.mjs';
import { buildChecklist, INSTALL_COMMAND, INSTALL_COMMAND_WINDOWS } from '../src/data/getting-ready.mjs';

const HOME = 'C:\\Users\\Sam Example';
const ROOT = `${HOME}\\OneDrive\\Documents\\GitHub\\ownbuddy`;

test('Claude Code is looked for as claude.exe where its installer, WinGet and npm put it', () => {
  const places = candidatePaths(HOME, 'win32');
  assert.equal(places[0], 'C:\\Users\\Sam Example\\.local\\bin\\claude.exe');
  assert.ok(places.every((p) => p.startsWith(`${HOME}\\`) && p.endsWith('\\claude.exe')));
  assert.equal(candidatePaths('/h', 'linux')[0].endsWith('claude'), true);
});

test('a program gets the folders Windows programs need, a PATH with semicolons, and nothing else of the environment', () => {
  const host = { Systemroot: 'C:\\Windows', UserProfile: HOME, HOME: '/c/Users/Sam Example', APPDATA: `${HOME}\\AppData\\Roaming`, LOCALAPPDATA: `${HOME}\\AppData\\Local`, USERNAME: 'Sam', SECRET_PLACEHOLDER: 'x', Path: 'D:\\odd' };
  const env = buildEnv('D:\\data', host, 'win32');
  assert.equal(env.HOME, HOME);
  assert.equal(env.USERPROFILE, HOME);
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.ok(env.PATH.startsWith('C:\\Windows\\System32;C:\\Windows;'));
  assert.equal(env.PATH.includes('D:\\odd'), false);
  assert.equal('SECRET_PLACEHOLDER' in env, false);
  assert.ok(windowsEnv(host, 'C:\\Program Files\\nodejs\\node.exe').PATH.endsWith(';C:\\Program Files\\nodejs'));
  const mac = buildEnv('/d', { ...host, HOME: '/h', USER: 'u', TMPDIR: '/t' }, 'darwin');
  assert.deepEqual(Object.keys(mac), ['PATH', 'HOME', 'USER', 'LANG', 'TMPDIR', 'JOB_SEARCH_DATA_DIR', 'OWNBUDDY_DATA_DIR', 'NO_COLOR']);
});

test('a Windows folder is named as Claude Code names it in a rule, and back', () => {
  assert.equal(rulePath(`${ROOT}\\data`), '/c/Users/Sam Example/OneDrive/Documents/GitHub/ownbuddy/data');
  assert.equal(rulePath('/Users/sam'), '/Users/sam');
  assert.equal(rulePath('\\\\server\\share'), '\\\\server\\share');
  assert.equal(diskPath('/c/Users/Sam', 'win32'), 'C:/Users/Sam');
  assert.equal(diskPath('/c/Users/Sam', 'darwin'), '/c/Users/Sam');
});

test('a run on Windows may read the same folders, is denied the private ones, and a network folder is refused', () => {
  const argv = claudeCliArgs({ scope: 'localReadOnly', prompt: null, addDir: `${ROOT}\\data\\career`, jobSearchDir: `${ROOT}\\job-search`, runDir: `${ROOT}\\data\\ui-state\\runs\\20270101-000000-abcdef01`, windows: true });
  assert.doesNotThrow(() => verifyClaudeArgs(argv, CAPS.localReadOnly, true));
  const unc = (p) => () => claudeCliArgs({ scope: 'localReadOnly', prompt: 'x', addDir: p });
  const base = '/c/Users/Sam Example/OneDrive/Documents/GitHub/ownbuddy';
  const allowed = argValue(argv, '--allowedTools').split(',');
  const denied = argValue(argv, '--disallowedTools').split(',');
  assert.ok(allowed.includes(`Read(/${base}/data/career/**)`));
  assert.ok(allowed.includes(`Read(/${base}/job-search/**)`));
  for (const n of ['letters/**', 'expenses/**', 'people/**', 'notes/**', 'reminders.md']) assert.ok(denied.includes(`Read(/${base}/data/${n})`), n);
  assert.equal([...allowed, ...denied].some((r) => r.includes('\\')), false);
  assert.throws(unc('\\\\server\\share\\career'), /not a path/);
  const open = [...argv];
  open[open.indexOf('--allowedTools') + 1] += `,Read(/${base}/data/letters/**)`;
  assert.throws(() => verifyClaudeArgs(open, CAPS.localReadOnly, true), /reaches/);
});

test('secret files are denied on every drive with one short rule each', () => {
  const rules = secretDeny(['/c/x'], true);
  assert.ok(rules.includes('Read(//**/.env*)'));
  assert.equal(rules.every((r) => r.startsWith('Read(//**/')), true);
  assert.ok(rules.join(',').length < 5000);
});

test('on Windows no run has the PowerShell tool, and each run is given only its own tools', () => {
  const own = { localReadOnly: 'Read,Glob,Grep', networkReadOnly: 'Read,Glob,Grep,WebFetch,WebSearch', noTools: '' };
  for (const scope of Object.keys(CAPS)) {
    const make = (windows) => claudeCliArgs({ scope, prompt: 'x', jobSearchDir: '/c/x/job-search', runDir: '/c/x/run', windows });
    const argv = make(true);
    assert.doesNotThrow(() => verifyClaudeArgs(argv, CAPS[scope], true), scope);
    assert.equal(argValue(argv, '--tools'), own[scope]);
    assert.ok(argValue(argv, '--disallowedTools').split(',').includes('PowerShell'));
    assert.throws(() => verifyClaudeArgs(argv.map((a) => a.replace(',PowerShell', '')), CAPS[scope], true), /PowerShell/);
    const wide = [...argv]; wide[wide.indexOf('--tools') + 1] = 'default';
    assert.throws(() => verifyClaudeArgs(wide, CAPS[scope], true), /only tools/);
    assert.equal(make(false).some((a) => a === '--tools' || a.includes('PowerShell')), false);
  }
});

test('on Windows the prompt goes to standard input, so a long one fits; elsewhere it stays an argument', () => {
  const opts = { dataDir: '/tmp/x/data', jobSearchDir: '/tmp/x/job-search', stateDir: '/tmp/x/data/ui-state' };
  const b = { scope: 'localReadOnly', prompt: 'x'.repeat(90000) };
  const win = planClaudeRun(b, opts, '20270101-000000-abcdef01', 'win32');
  assert.ok(win.stdin.endsWith(b.prompt) && win.stdin.startsWith('The data folder is'));
  assert.equal(win.argv.some((a) => a.includes('xxxx')), false);
  const mac = planClaudeRun(b, opts, '20270101-000000-abcdef01', 'darwin');
  assert.equal('stdin' in mac, false);
  assert.ok(mac.argv[1].endsWith(b.prompt));
});

test('Getting ready shows a Windows computer only the Windows command', () => {
  const fix = (platform) => buildChecklist({ platform }).items.find((i) => i.id === 'claude-installed').fix;
  assert.deepEqual([fix('win32').command, fix('win32').windows], ['', INSTALL_COMMAND_WINDOWS]);
  assert.equal(fix('linux').command, INSTALL_COMMAND);
});

// Without Git Bash a hook runs in PowerShell, where $CLAUDE_PROJECT_DIR is an empty variable. Claude Code fills in ${...}
// itself, before any shell, and a Mac shell reads it the same way.
test('the session hook names the project folder in the form Claude Code fills in itself', () => {
  const settings = JSON.parse(readFileSync(new URL('../../.claude/settings.json', import.meta.url), 'utf8'));
  for (const h of Object.values(settings.hooks).flat().flatMap((g) => g.hooks)) {
    assert.doesNotMatch(h.command, /\$[A-Za-z_]/);
    assert.match(h.command, /"\$\{CLAUDE_PROJECT_DIR\}\/scripts\//);
  }
});
