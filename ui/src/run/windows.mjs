// What is different on Windows when Ownbuddy starts a program. Pure: no files, no processes. Mac and Linux never get here.
import { homedir } from 'node:os';
import { win32 } from 'node:path';

export const isWindows = (platform = process.platform) => platform === 'win32';

// Where Claude Code lies: its own installer, WinGet, npm. Always claude.exe: a .cmd file cannot be started without a shell.
export const claudePlaces = (home) => [
  win32.join(home, '.local', 'bin', 'claude.exe'),
  win32.join(home, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', 'claude.exe'),
  win32.join(home, 'AppData', 'Roaming', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
];

// The names a Windows program needs to find its own folders, and nothing else of the person's environment. PATH holds only
// the folders of Windows itself and of node. Names are looked up in any case, as Windows does.
const KEEP = ['SystemRoot', 'SystemDrive', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'PATHEXT', 'ComSpec', 'TEMP', 'TMP'];
export function windowsEnv(hostEnv = process.env, program = process.execPath) {
  const host = new Map(Object.entries(hostEnv).map(([k, v]) => [k.toUpperCase(), v]));
  const env = {};
  for (const name of KEEP) { const v = host.get(name.toUpperCase()); if (v) env[name] = v; }
  const root = env.SystemRoot ??= 'C:\\Windows';
  const system = win32.join(root, 'System32');
  env.PATH = [system, root, win32.join(system, 'Wbem'), win32.join(system, 'WindowsPowerShell', 'v1.0'), win32.dirname(program)].join(';');
  env.HOME = env.USERPROFILE || homedir(); // a HOME set by Git Bash is written in a way Windows programs cannot read
  env.USER = env.USERNAME || '';
  return env;
}

// Claude Code's permission rules name C:\Users\x as /c/Users/x (code.claude.com/docs/en/permissions). Any other path stays as it is.
export const rulePath = (p) => (typeof p === 'string' && /^[A-Za-z]:[\\/]/.test(p) ? `/${p[0].toLowerCase()}${p.slice(2).replaceAll('\\', '/')}` : p);
// The way back, to look a folder up on the disk.
export const diskPath = (p, platform = process.platform) => (isWindows(platform) && /^\/[a-z]\//.test(p) ? `${p[1].toUpperCase()}:${p.slice(2)}` : p);
