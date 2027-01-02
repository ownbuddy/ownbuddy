// A made-up sign in lies where Claude Code keeps it on Windows; the program, started with Ownbuddy's own environment, must
// find it. For a computer without a real sign in only (GitHub's).   node signed-in.mjs <repo folder>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.GITHUB_ACTIONS !== 'true') { console.error('Only for GitHub: it writes a sign in file.'); process.exit(2); }
const load = (p) => import(pathToFileURL(join(resolve(process.argv[2] ?? '.'), 'ui', 'src', 'run', p)).href);
const { resolveClaude } = await load('claude.mjs');
const { buildEnv } = await load('exec.mjs');
const folder = join(homedir(), '.claude'); const file = join(folder, '.credentials.json');
if (existsSync(file)) { console.error('There is a sign in already.'); process.exit(2); }
const ask = () => { const r = spawnSync(resolveClaude({}).path, ['auth', 'status'], { env: buildEnv(join(homedir(), 'none')), encoding: 'utf8', timeout: 30000 }); try { return JSON.parse(r.stdout).loggedIn; } catch { return `${r.stdout} ${r.stderr}`.slice(0, 300); } };
const before = ask();
mkdirSync(folder, { recursive: true });
writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: 'made-up', refreshToken: 'made-up', expiresAt: 4102444800000, scopes: ['user:inference', 'user:profile'], subscriptionType: 'pro' } }));
const after = ask();
rmSync(file);
console.log('signed in before:', before, 'with the file:', after);
process.exit(before === false && after === true ? 0 : 1);
