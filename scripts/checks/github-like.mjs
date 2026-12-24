// Runs a module's tests the way GitHub's computer sees them, before anything is pushed.
//
// A push can pass on the owner's Mac and still fail on GitHub, because that computer has
// no Claude Code, no browser for PDFs, an empty home folder, another time zone and no personal
// settings. Every red run in December 2026 came from one of these. On a Mac this hides those
// things from the tests with sandbox-exec; nothing is removed or changed on the computer.
// GitHub itself already is such a computer, so there (and on any other system) it does nothing.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { testEnv } from './test-env.mjs';

const SANDBOX = '/usr/bin/sandbox-exec';
const KEEP = ['PATH', 'TMPDIR', 'SHELL', 'USER', 'LOGNAME'];

export const canImitate = () => process.platform === 'darwin' && existsSync(SANDBOX);

/** What GitHub's computer does not have: Claude Code, its settings and Playwright's browsers. */
export function hiddenPaths(home = homedir()) {
  return [
    join(home, '.claude'), join(home, '.claude.json'), join(home, '.local', 'bin', 'claude'), join(home, '.local', 'share', 'claude'),
    '/opt/homebrew/bin/claude', '/opt/homebrew/Caskroom/claude-code', '/usr/local/bin/claude', '/usr/local/Caskroom/claude-code',
    join(home, 'Library', 'Caches', 'ms-playwright'),
  ];
}

export function sandboxProfile(paths = hiddenPaths()) {
  return ['(version 1)', '(allow default)', `(deny file-read* file-write* process-exec ${paths.map((p) => `(subpath ${JSON.stringify(p)})`).join(' ')})`, ''].join('\n');
}

/** A short environment like a fresh computer: only what a program needs to start, UTC, CI=true, and 40 days later (later-day.mjs).
 *  linux: true also says process.platform is linux (as-linux.mjs), for the app's own tests.
 *  later: false keeps today's date, for tests that compare the clock with real file times or with the shell's `date`. */
export function githubEnv(home, env = process.env, { later = true, linux = false } = {}) {
  const clean = testEnv(env);
  const load = [...(later ? ['./later-day.mjs'] : []), ...(linux ? ['./as-linux.mjs'] : [])].map((f) => `--import ${new URL(f, import.meta.url).href}`).join(' ');
  const out = { HOME: home, TZ: 'UTC', LANG: 'C.UTF-8', CI: 'true', ...(load ? { NODE_OPTIONS: load } : {}) };
  for (const k of KEEP) if (clean[k] !== undefined) out[k] = clean[k];
  return out;
}

/** Calls run(wrap, env): wrap(command, args) gives the command to start. Cleans up afterwards. */
export function imitateGithub(run, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'github-like-'));
  try {
    const profile = join(dir, 'hide.sb');
    writeFileSync(profile, sandboxProfile());
    return run((cmd, args) => [SANDBOX, ['-f', profile, cmd, ...args]], githubEnv(dir, process.env, options));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
