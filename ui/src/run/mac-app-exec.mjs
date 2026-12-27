// The app's only way to the Mac app maker, scripts/mac-app/make.mjs (allowed next to exec.mjs to start programs). One
// fixed program, node itself, and one word of a fixed list: nothing from a request reaches the command. Never rejects.
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAKER = fileURLToPath(new URL('../../../scripts/mac-app/make.mjs', import.meta.url));
const WORDS = ['make', 'open', 'remove', 'tools'];
const FAILED = { ok: false, reason: 'failed' };

// The maker stops itself after 3 minutes; the 4 here are for one that cannot.
export function runMaker(word, { env = process.env, timeoutMs = 4 * 60 * 1000 } = {}) {
  if (!WORDS.includes(word)) return Promise.resolve(FAILED);
  return new Promise((done) => {
    execFile(process.execPath, [MAKER, word, '--json'], { env, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      try {
        const r = JSON.parse(String(stdout).trim().split('\n').pop());
        done({ ok: r.ok === true, reason: String(r.reason ?? '') });
      } catch { done({ ok: false, reason: err?.killed ? 'slow' : 'failed' }); }
    });
  });
}
