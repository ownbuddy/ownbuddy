// Starts the sign in to Claude in the running app, so that a Claude program is at work when setup.ps1 stops Ownbuddy. GitHub only.
import { execSync } from 'node:child_process';
if (process.env.GITHUB_ACTIONS !== 'true') process.exit(2);
const at = 'http://localhost:3100'; let cookie = '';
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const keep = (r) => { const c = r.headers.getSetCookie().map((x) => x.split(';')[0]); if (c.length) cookie = c.join('; '); return r; };
const forms = async () => (await keep(await fetch(`${at}/getting-ready`, { headers: { cookie } })).text()).match(/<form[\s\S]*?<\/form>/g) ?? [];
const attr = (t, n) => new RegExp(`\\b${n}="([^"]*)"`).exec(t)?.[1] ?? '';
async function press(label) {
  for (let i = 0; i < 40; i += 1) {
    const form = (await forms()).find((f) => label.test(f));
    if (form) {
      const body = new URLSearchParams((form.match(/<input[^>]*type="hidden"[^>]*>/g) ?? []).map((t) => [attr(t, 'name'), attr(t, 'value')]));
      return fetch(at + attr(form, 'action'), { method: 'POST', body, redirect: 'manual', headers: { origin: at, cookie } });
    }
    await wait(1000);
  }
  throw new Error(`No button ${label}`);
}
await press(/claude-check/);
await press(/Sign in to Claude/);
for (let i = 0; i < 20; i += 1) { if (/claude\.exe/.test(execSync('tasklist /FI "IMAGENAME eq claude.exe" /NH', { encoding: 'utf8' }))) process.exit(0); await wait(500); }
process.exit(1);
