// A new person on an empty copy: starts the app, fills every Getting ready form, saves a CV, checks Claude, starts and cancels
// the sign in, opens the main pages. Made-up data. For a computer without a Claude sign in (GitHub's).
//   node first-day.mjs <repo folder>
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
if (process.env.GITHUB_ACTIONS !== 'true') { console.error('Only for GitHub: on your own computer it would use your Claude sign in.'); process.exit(2); }
const repo = resolve(process.argv[2]); const port = 3192; const at = `http://localhost:${port}`;
const base = mkdtempSync(join(tmpdir(), 'walk ')); const data = join(base, 'data');
if (await fetch(at).then(() => true, () => false)) { console.error(`Something already answers on port ${port}.`); process.exit(2); }
const srv = spawn(process.execPath, [join(repo, 'ui', 'server.mjs')], { cwd: repo, env: { ...process.env, PORT: String(port), OWNBUDDY_DATA_DIR: data, OWNBUDDY_UPDATE_CHECK: '0' }, stdio: 'inherit' });
process.on('exit', () => srv.kill()); // also when a step throws
const problems = []; const must = (ok, what) => { console.log(ok ? 'ok ' : 'BAD', what); if (!ok) problems.push(what); };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
let cookie = '';
const keep = (r) => { const c = r.headers.getSetCookie().map((x) => x.split(';')[0]); if (c.length) cookie = c.join('; '); return r; };
const get = async (p) => { const r = keep(await fetch(at + p, { headers: { cookie } })); return { status: r.status, text: await r.text() }; };
for (let i = 0; i < 60; i += 1) { try { await get('/'); break; } catch { await wait(500); } }
const V = { name: 'Sam Example', email: 'sam@example.com', phone: '+49 151 1234567', city: 'Berlin', country: 'Germany', linkedin: 'https://www.linkedin.com/in/sam-example/', authorizedIn: 'Germany', needsSponsorship: 'no', visaStatus: 'none needed', noticePeriod: '1 month', earliestStart: '2027-03-01', compMin: '85000', compMax: '100000', currency: 'EUR', workModes: 'remote', relocate: 'no', languages: 'English C2', roles: 'Backend Engineer', seniority: 'senior', coverTone: 'Short', heardAbout: 'Friend' };
const attr = (tag, n) => new RegExp(`\\b${n}="([^"]*)"`).exec(tag)?.[1] ?? '';
const unesc = (s) => s.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
async function submit(form, more = {}) {
  const body = new URLSearchParams();
  for (const tag of form.match(/<(input|select|textarea)[^>]*>/g) ?? []) {
    const n = attr(tag, 'name'); if (!n || /type="(checkbox|radio|file)"/.test(tag) && !(n in V && attr(tag, 'value') === V[n])) continue;
    body.append(n, more[n] ?? (/type="hidden"/.test(tag) ? unesc(attr(tag, 'value')) : V[n] ?? ''));
  }
  const r = await fetch(at + attr(form, 'action'), { method: 'POST', body, redirect: 'manual', headers: { origin: at, cookie } });
  const t = await r.text(); const to = r.headers.get('location') ?? '';
  if (/^\/career\/confirm\//.test(to)) { const f = ((await get(to)).text.match(/<form[\s\S]*?<\/form>/g) ?? []).find((x) => /confirm/.test(attr(x, 'action')) && !/cancel/i.test(attr(x, 'action'))); return f ? `confirm: ${await submit(f)}` : 'no confirm form'; }
  return `${r.status} ${r.headers.get('location') ?? ''} ${r.status >= 400 ? t.replace(/<(style|script)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(-600) : ''}`;
}
const forms = async (p, action) => ((await get(p)).text.match(/<form[\s\S]*?<\/form>/g) ?? []).filter((f) => attr(f, 'action').endsWith(action));
const words = (t) => t.replace(/<(style|script|nav|svg)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ready = async () => words((await get('/getting-ready')).text);
must(/Done Claude Code installed/.test(await ready()), 'Claude Code is found');
if (process.platform === 'win32') must(!/install\.sh/.test(await ready()), 'no Mac command');
const n = (await forms('/getting-ready', 'profile-set')).length;
for (let i = 0; i < n; i += 1) { const r = await submit((await forms('/getting-ready', 'profile-set'))[i]); must(/^confirm: 303 \/career\/actions\//.test(r), `form ${i + 1} of ${n} is saved ${r}`); }
const cv = '# Sam Example\n\n## Experience\n\n### Example GmbH — Berlin\n\nBackend Engineer, 2020 to 2026\n\n- Built a made-up service\n';
must(/^confirm: 303/.test(await submit((await forms('/career/cv', 'cv-save'))[0], { text: cv })), 'the CV is saved');
await submit((await forms('/getting-ready', 'claude-check'))[0]);
for (let i = 0; i < 40 && /This page refreshes by itself/.test(await ready()); i += 1) await wait(1000);
const after = await ready();
must(/Not signed in\. Press Sign in to Claude/.test(after), 'Claude was started and says it is not signed in');
for (const item of ['Your CV', 'Contact details', 'Work rights', 'Availability', 'Expected pay', 'Where you work', 'Languages', 'Target roles']) must(after.includes(`Done ${item}`), `${item} counts as done`);
if (process.platform === 'win32') {
  const claudes = () => execSync('tasklist /FI "IMAGENAME eq claude.exe" /NH', { encoding: 'utf8' }).split('\n').filter((l) => /claude/.test(l)).length;
  const button = async (path, label) => ((await get(path)).text.match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) => label.test(f));
  await submit(await button('/getting-ready', /Sign in to Claude/));
  for (let i = 0; i < 20 && claudes() === 0; i += 1) await wait(500);
  must(claudes() > 0, 'the sign in runs');
  await submit(await button('/sign-in', /Cancel/));
  for (let i = 0; i < 20 && claudes() > 0; i += 1) await wait(500);
  must(claudes() === 0, 'Cancel ends it');
}
for (const p of ['/', '/career', '/career/cv', '/career/scan', '/career/applications', '/career/design', '/career/settings', '/reminders', '/letters', '/expenses', '/people', '/notes', '/settings', '/settings/backups', '/settings/check']) must((await get(p)).status === 200, `${p} opens`);
srv.kill(); await new Promise((ok) => (srv.exitCode === null && srv.signalCode === null ? srv.once('exit', ok) : ok()));
rmSync(base, { recursive: true, force: true, maxRetries: 5 });
if (problems.length) console.log(`${problems.length} problem(s)`);
process.exit(problems.length ? 1 : 0);
