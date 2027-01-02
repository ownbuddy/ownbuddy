// The connection through Tailscale (specs/iphone.md, design of task 12, A and C). One program at one fixed path, four
// fixed commands, no shell, time and size limits. What it writes is never logged, shown or saved: tailscale-read.mjs
// takes the checked values and the rest is dropped. While tests run, only a program in the temp folder is started.
import { homedir, tmpdir } from 'node:os';
import { usable } from '../run/copilot-find.mjs';
import { askProgramSoon } from '../run/exec.mjs';
import { readServe, readStatus } from './tailscale-read.mjs';

export const PROGRAM = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
export const LIMITS = Object.freeze({ status: 4000, serve: 4000, on: 20000, off: 10000 });
const STATUS = ['status', '--json', '--peers=false'];
const SERVE_STATUS = ['serve', 'status', '--json'];
const on = (port) => ['serve', '--bg', '--yes', '--https=443', `http://127.0.0.1:${port}`];
const OFF = ['serve', '--yes', '--https=443', '--set-path=/', 'off']; // without the path it would remove every path
const SECURE = 'https:';
const GOOD_FOR = 11 * 60 * 1000; // a good check counts this long: two of the door's regular checks and a little
const isPort = (port) => Number.isInteger(port) && port >= 3101 && port <= 3120;
const failed = { ok: false, code: 'failed' };

// path, limits, now: tests only.
export function createTailscale({ path = PROGRAM, limits = LIMITS, now = Date.now } = {}) {
  let login = ''; // the Mac owner's, as the last good check or open read it; in memory only
  let turn = 0; // only the newest check or open says who is accepted
  let goodAt = 0; // when that one ended well

  const found = () => usable(path) === path; // a real program at this very path, not a link to another place

  // -> what it wrote, or null. The error holds the program's own words, so it is dropped.
  async function run(args, ms) {
    if (!found()) return null;
    const env = {
      HOME: process.env.HOME || homedir(), USER: process.env.USER || '', TMPDIR: process.env.TMPDIR || tmpdir(),
      PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', TAILSCALE_BE_CLI: '1', // without it the app may open instead
    };
    try { return await askProgramSoon(path, args, env, ms); } catch { return null; }
  }
  const served = async (host) => readServe(await run(SERVE_STATUS, limits.serve), host);

  async function read() {
    if (!found()) return { code: 'missing' };
    const status = readStatus(await run(STATUS, limits.status));
    if (status.code) return { code: status.code };
    const serve = await served(status.host);
    return serve.code ? { code: 'failed' } : { status, serve };
  }

  function judge({ code, status, serve }, port) {
    if (code) return { ok: false, code };
    const at = serve.at === undefined ? {} : { at: serve.at };
    const origin = `${SECURE}//${status.host}`;
    if (serve.public) return { ok: false, code: 'public', ...at };
    if (serve.other) return { ok: false, code: 'other' };
    if (!status.https) return { ok: false, code: 'no-certificate', origin, ...at };
    if (port !== undefined && serve.at !== port) return { ...failed, origin, ...at };
    return { ok: true, origin, ...at };
  }

  // work() -> { answer, who }. Everything is refused until it ends well.
  async function decide(work) {
    turn += 1;
    const mine = turn;
    try {
      const { answer, who } = await work();
      if (mine === turn) { login = answer.ok ? who : ''; goodAt = now(); }
      return answer;
    } catch (err) {
      if (mine === turn) login = '';
      throw err;
    }
  }

  async function opening(port, was, agreed) {
    const seen = await read();
    const before = judge(seen);
    if (!before.ok) return { answer: before };
    // The name is read again here: only the one the person agreed to is ever shared.
    if (agreed !== undefined && agreed !== before.origin) return { answer: { ok: false, code: 'renamed', origin: before.origin } };
    const { at, stale } = seen.serve;
    const earlier = [was].flat(); // the ports the door used before
    // Only over nothing, our own entry at this port or an earlier one, or one of the same shape left under the Mac's old name.
    const ours = at !== undefined ? at === port || earlier.includes(at) : stale === undefined || stale === port || earlier.includes(stale);
    if (!ours) return { answer: failed };

    const { host, login: who } = seen.status;
    await run(on(port), limits.on); // how it ends says nothing: it is read back
    const after = await served(host);
    if (!after.code && after.at === port && !after.public && !after.other) return { answer: { ok: true, origin: before.origin }, who };
    await run(OFF, limits.off);
    const left = await served(host);
    // left: the port our entry still points at, or 'unknown' when it cannot be read.
    const stays = left.code ? 'unknown' : left.root;
    return { answer: stays === undefined ? failed : { ...failed, left: stays } };
  }

  return {
    id: 'tailscale',
    publishesName: true, // HTTPS puts the Mac's name on a public list: ask first

    check: (port) => decide(async () => {
      if (port !== undefined && !isPort(port)) return { answer: failed };
      const now = await read();
      return { answer: judge(now, port), who: now.status?.login };
    }),

    open: (port, was, agreed) => decide(async () => (isPort(port) ? opening(port, was, agreed) : { answer: failed })),

    // Takes away our own "/" and nothing else.
    async close(port) {
      if (!isPort(port)) return failed;
      if (!found()) return { ok: true }; // no program: nothing serves any more
      const now = await read();
      if (now.code) return { ok: false, code: now.code };
      if (now.serve.root !== port) return { ok: true };
      await run(OFF, limits.off);
      const left = await served(now.status.host);
      return !left.code && left.root !== port ? { ok: true } : failed;
    },

    // Math.abs: a clock set back does not stretch it.
    accepts: (headers) => login !== '' && Math.abs(now() - goodAt) < GOOD_FOR && headers['tailscale-user-login'] === login,
  };
}
