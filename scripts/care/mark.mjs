// The mark of a program that is changing Ownbuddy's code (ui-state/update.lock): its process number and when that
// process started. A number is used again, so the number alone does not say it is still ours.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const OLD_MS = 60 * 60 * 1000; // how long a mark without a start time counts

// When the process `pid` started, as the system says it, or '' when that cannot be told.
export function startOf(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'); // Linux: the 22nd field, after the name in brackets
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? '';
  } catch { /* not Linux */ }
  try {
    return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  } catch { return ''; }
}

export const markText = (pid = process.pid) => `${pid}\n${startOf(pid)}`;

// Is the program that made the mark in `file` still at it?
export function markAlive(file, { alive, start = startOf, now = Date.now } = {}) {
  try {
    const [first, then = ''] = readFileSync(file, 'utf8').split('\n');
    const pid = Number(first);
    if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) return false;
    if (!then) return Math.abs(now() - statSync(file).mtimeMs) < OLD_MS;
    const at = start(pid);
    return !at || at === then;
  } catch { return false; }
}
