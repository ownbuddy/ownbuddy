// A copy on the last published version updates to a made-up next one that holds this checkout's code, undoes it and updates
// again. Its data must not change.
//   node update.mjs <repo with full history>
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const repo = resolve(process.argv[2]); const base = mkdtempSync(join(realpathSync.native(tmpdir()), 'update trial '));
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', '-c', 'core.hooksPath=/none', ...a], { cwd, encoding: 'utf8' }).trim();
const bare = join(base, 'origin.git'); const seed = join(base, 'seed'); const copy = join(base, 'My Documents', 'ownbuddy');
git(base, 'clone', '-q', '--bare', repo, bare);
git(base, 'clone', '-q', repo, seed);
git(seed, 'checkout', '-q', '-B', 'main', 'HEAD');
const num = (v) => v.split('.').map(Number);
const old = git(seed, 'tag', '-l', 'ownbuddy-v*').split('\n').map((t) => t.slice('ownbuddy-v'.length)).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => num(a)[0] - num(b)[0] || num(a)[1] - num(b)[1] || num(a)[2] - num(b)[2]).at(-1);
const next = `${num(old)[0]}.${num(old)[1] + 90}.0`; // far above, so it is never a number that exists already
console.log(`from ${old} to a made-up ${next}`);
writeFileSync(join(seed, 'version.txt'), `${next}\n`); git(seed, 'commit', '-qam', `chore: release ${next}`); git(seed, 'tag', `ownbuddy-v${next}`);
git(seed, 'push', '-q', '-f', bare, 'main', `refs/tags/ownbuddy-v${next}`);
git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
mkdirSync(join(base, 'My Documents'));
git(base, 'clone', '-q', bare, copy); git(copy, 'reset', '-q', '--hard', `ownbuddy-v${old}`);
const data = join(copy, 'data');
for (const [p, t] of [['career/cv.md', '# Sam\n'], ['letters/a.md', 'x'], ['reminders.md', '- [ ] 2027-02-01 | call\n'], ['ui-state/settings.json', '{"modules":{"career":true}}']]) { mkdirSync(join(data, p, '..'), { recursive: true }); writeFileSync(join(data, p), t); }
const print = () => readdirSync(data, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !/update|care/.test(e.name)).map((e) => `${e.name} ${createHash('sha256').update(readFileSync(join(e.parentPath, e.name))).digest('hex').slice(0, 12)}`).sort().join('\n');
const before = print(); let bad = 0;
const env = { ...process.env, OWNBUDDY_DATA_DIR: data };
const step = (cmd, want) => { const r = spawnSync(process.execPath, [join(copy, 'scripts', 'update', 'update.mjs'), cmd], { cwd: copy, env, encoding: 'utf8' }); const v = readFileSync(join(copy, 'version.txt'), 'utf8').trim(); const same = print() === before; const good = r.status === 0 && v === want && same; if (!good) bad += 1; console.log(good ? 'ok ' : 'BAD', cmd, 'version', v, 'data same:', same, '|', r.stdout.split('\n')[0], r.stderr.slice(0, 300)); };
step('check', old); step('update', next); step('undo', old); step('update', next);
console.log('changed by hand:', JSON.stringify(git(copy, 'status', '--porcelain')));
rmSync(base, { recursive: true, force: true, maxRetries: 5 }); process.exit(bad ? 1 : 0);
