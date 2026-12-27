// The Ownbuddy updater against throwaway git repositories: an "origin" and a clone that plays the person's copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, update, undo, undoable, preflight, whatsNew, snooze, showNotice, status, history, hookOutput, newNumber, followMove, published } from './update.mjs';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
const g = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(dir, file, text, msg) { writeFileSync(join(dir, file), text); g(dir, 'add', file); g(dir, 'commit', '-q', '-m', msg); }

function world() {
  const base = mkdtempSync(join(tmpdir(), 'lo-update-'));
  const origin = join(base, 'origin.git');
  const seed = join(base, 'seed');
  const root = join(base, 'copy');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['init', '-q', '-b', 'main', seed]);
  writeFileSync(join(seed, '.gitignore'), 'data/\n');
  writeFileSync(join(seed, 'version.txt'), '0.0.1\n'); g(seed, 'add', 'version.txt');
  commit(seed, 'app.txt', 'v1', 'first');
  g(seed, 'tag', 'ownbuddy-v0.0.1');
  g(seed, 'remote', 'add', 'origin', origin);
  g(seed, 'push', '-q', 'origin', 'main', 'ownbuddy-v0.0.1');
  execFileSync('git', ['clone', '-q', origin, root]);
  const dataDir = join(root, 'data');
  // merge: work that lands on main. publish: a release commit and its tag (0.0.2, 0.0.3 and on, or the one given).
  // more: both in one commit.
  let n = 1;
  const merge = (file, text, msg) => { commit(seed, file, text, msg); g(seed, 'push', '-q', 'origin', 'main'); };
  const next = () => `0.0.${++n}`;
  const tag = (version) => { g(seed, 'tag', `ownbuddy-v${version}`); g(seed, 'push', '-q', 'origin', `ownbuddy-v${version}`); };
  const publish = (version = next()) => { merge('version.txt', `${version}\n`, `chore: release ${version}`); tag(version); };
  const more = (file, text, msg, version = next()) => { writeFileSync(join(seed, 'version.txt'), `${version}\n`); g(seed, 'add', 'version.txt'); merge(file, text, msg); tag(version); };
  return { base, seed, root, dataDir, merge, tag, publish, more, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

test('whatsNew: New and Fixed in plain words, prefixes and PR numbers dropped, at most 8', () => {
  const w = whatsNew(['feat(ui): Reply watch in the app (#37)', 'fix: Review CV opens the file', 'Fix the sign in return', 'Skills page', ...Array.from({ length: 6 }, (_, i) => `More ${i}`)]);
  assert.deepEqual(w.new.slice(0, 2), ['Reply watch in the app', 'Skills page']);
  assert.deepEqual(w.fixed, ['Review CV opens the file', 'Fix the sign in return']);
  assert.equal(w.more, 2); assert.equal(w.total, 10);
  assert.equal(whatsNew(['\u0007bad\nline']).new[0], 'Bad line');
});

test('check finds a newer version, caches it; Later and Skip hide the notice', () => {
  const w = world();
  try {
    assert.equal(check({ root: w.root, dataDir: w.dataDir }).behind, 0);
    w.more('app.txt', 'v2', 'feat: Reply watch');
    const c = check({ root: w.root, dataDir: w.dataDir });
    assert.equal(c.ok, true); assert.equal(c.behind, 1); assert.deepEqual(c.changes.new, ['Reply watch']);
    assert.equal(status({ root: w.root, dataDir: w.dataDir }).behind, 1);
    const now = new Date();
    assert.equal(showNotice(status({ root: w.root, dataDir: w.dataDir }), now), true);
    snooze({ root: w.root, dataDir: w.dataDir, now });
    assert.equal(showNotice(status({ root: w.root, dataDir: w.dataDir }), now), false);
    assert.equal(showNotice(status({ root: w.root, dataDir: w.dataDir }), new Date(now.getTime() + 25 * 3600000)), true);
    snooze({ root: w.root, dataDir: w.dataDir, skip: true });
    assert.equal(showNotice(check({ root: w.root, dataDir: w.dataDir }) && status({ root: w.root, dataDir: w.dataDir }), new Date(now.getTime() + 25 * 3600000)), false);
    w.more('app.txt', 'v3', 'feat: Skills page'); // a newer version shows again after Skip
    check({ root: w.root, dataDir: w.dataDir });
    assert.equal(showNotice(status({ root: w.root, dataDir: w.dataDir }), new Date(now.getTime() + 25 * 3600000)), true);
  } finally { w.cleanup(); }
});

test('check offline says so and does not throw', () => {
  const w = world();
  try {
    g(w.root, 'remote', 'set-url', 'origin', join(w.base, 'missing.git'));
    const c = check({ root: w.root, dataDir: w.dataDir });
    assert.equal(c.ok, false); assert.match(c.reason, /Could not reach GitHub/);
  } finally { w.cleanup(); }
});

test('preflight: changed code, another branch and running tasks stop an update; data files do not', () => {
  const w = world();
  try {
    writeFileSync(join(w.root, 'untracked-note.txt'), 'x');
    assert.deepEqual(preflight({ root: w.root }), []);
    writeFileSync(join(w.root, 'app.txt'), 'hand edit');
    assert.deepEqual(preflight({ root: w.root, tasksRunning: 1 }).map((p) => p.code), ['changed', 'tasks']);
    g(w.root, 'checkout', '-q', 'app.txt');
    g(w.root, 'checkout', '-q', '-b', 'other');
    assert.deepEqual(preflight({ root: w.root }).map((p) => p.code), ['branch']);
  } finally { w.cleanup(); }
});

test('update fast forwards, installs only where a lock file changed, keeps data, and undo goes back', () => {
  const w = world();
  try {
    writeFileSync(join(w.root, 'data-keep.txt'), 'mine'); // untracked: never touched
    w.more('package.json', '{"v":2}', 'chore: deps');
    w.more('app.txt', 'v2', 'feat: Reply watch');
    const calls = [];
    const r = update({ root: w.root, dataDir: w.dataDir, run: (cmd, args, o) => calls.push([cmd, args[0], o.cwd]) });
    assert.equal(r.ok, true, r.reason);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v2');
    assert.deepEqual(r.installed, ['.']);
    assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['npm', 'install']]);
    assert.equal(readFileSync(join(w.root, 'data-keep.txt'), 'utf8'), 'mine');
    assert.equal(history({ root: w.root, dataDir: w.dataDir }).length, 1);
    assert.ok(undoable({ root: w.root, dataDir: w.dataDir }));
    assert.equal(update({ root: w.root, dataDir: w.dataDir, run: () => {} }).reason, 'You already have the latest version.');
    const u = undo({ root: w.root, dataDir: w.dataDir, run: () => {} });
    assert.equal(u.ok, true, u.reason);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v1');
    assert.equal(existsSync(join(w.root, 'package.json')), false);
    assert.equal(undoable({ root: w.root, dataDir: w.dataDir }), null); // once only
    assert.equal(undo({ root: w.root, dataDir: w.dataDir }).ok, false);
  } finally { w.cleanup(); }
});

test('a failed install goes back to the version you had; undo is refused after 7 days', () => {
  const w = world();
  try {
    w.more('package.json', '{"v":2}', 'chore: deps');
    const r = update({ root: w.root, dataDir: w.dataDir, run: () => { throw new Error('npm broke'); } });
    assert.equal(r.ok, false); assert.match(r.reason, /went back to the version you had: npm broke/);
    assert.equal(existsSync(join(w.root, 'package.json')), false);
    const ok = update({ root: w.root, dataDir: w.dataDir, run: () => {} });
    assert.equal(ok.ok, true);
    assert.equal(undoable({ root: w.root, dataDir: w.dataDir, now: new Date(Date.now() + 8 * 86400000) }), null);
  } finally { w.cleanup(); }
});

test('an update that tracks files in data/ or project/ is refused; a damaged history cannot be undone', () => {
  const w = world();
  try {
    w.more('app.txt', 'v2', 'feat: ok');
    assert.equal(update({ root: w.root, dataDir: join(w.base, 'd'), run: () => {} }).ok, true);
    writeFileSync(join(w.base, 'd', 'ui-state', 'update-history.json'), JSON.stringify([{ at: new Date().toISOString(), from: 'HEAD~1', to: 'x', installed: ['../..'] }]));
    assert.equal(undoable({ root: w.root, dataDir: join(w.base, 'd') }), null);
    const seed = join(w.base, 'seed');
    mkdirSync(join(seed, 'data'));
    writeFileSync(join(seed, 'data', 'secret.txt'), 'oops');
    g(seed, 'add', '-f', 'data/secret.txt'); g(seed, 'commit', '-q', '-m', 'feat: tracks data'); g(seed, 'push', '-q', 'origin', 'main'); w.publish();
    const r = update({ root: w.root, dataDir: join(w.base, 'd'), run: () => {} });
    assert.equal(r.ok, false); assert.match(r.reason, /personal folders \(data\/secret\.txt\)/);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v2');
  } finally { w.cleanup(); }
});

test('the Claude session hook tells Claude once a day per version, and says nothing when up to date', () => {
  const w = world();
  try {
    check({ root: w.root, dataDir: w.dataDir });
    assert.equal(hookOutput({ root: w.root, dataDir: w.dataDir }), null);
    w.more('app.txt', 'v2', 'feat: Reply watch');
    check({ root: w.root, dataDir: w.dataDir });
    const now = new Date('2026-12-19T10:00:00Z');
    const out = hookOutput({ root: w.root, dataDir: w.dataDir, now });
    assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(out.hookSpecificOutput.additionalContext, /Ownbuddy version 0\.0\.2 is ready \(1 change: New: Reply watch\)/);
    assert.match(out.systemMessage, /Say "update"/);
    assert.equal(hookOutput({ root: w.root, dataDir: w.dataDir, now }), null); // once a day
    assert.ok(hookOutput({ root: w.root, dataDir: w.dataDir, now: new Date('2026-12-20T10:00:00Z') }));
  } finally { w.cleanup(); }
});

test('QA fixes: an offline check keeps the waiting version; a refusal names the changed files', () => {
  const w = world();
  try {
    w.more('app.txt', 'v2', 'feat: Reply watch');
    check({ root: w.root, dataDir: w.dataDir });
    g(w.root, 'remote', 'set-url', 'origin', join(w.base, 'missing.git'));
    const c = check({ root: w.root, dataDir: w.dataDir });
    assert.equal(c.ok, false); assert.equal(c.reason, 'Could not reach GitHub. Check your internet connection, then press Check now.');
    const cached = status({ root: w.root, dataDir: w.dataDir });
    assert.equal(cached.behind, 1); assert.equal(showNotice(cached), true); assert.match(cached.failReason, /Could not reach GitHub/);
    writeFileSync(join(w.root, 'app.txt'), 'hand edit');
    assert.match(preflight({ root: w.root })[0].text, /One code file was changed on this computer: app\.txt\. Your data is safe\. Undo those edits/);
  } finally { w.cleanup(); }
});

test('the version number is read on both sides; a moved number is named with its release notes', () => {
  const w = world();
  try {
    w.merge('app.txt', 'v2', 'feat: Reply watch');
    let r = check({ root: w.root, dataDir: w.dataDir });
    assert.deepEqual([r.version, r.remoteVersion, r.notes, newNumber(r)], ['0.0.1', '0.0.1', [], '']); // nothing new published
    w.merge('version.txt', 'soon; rm x\n', 'chore: strange');
    assert.equal(check({ root: w.root, dataDir: w.dataDir }).remoteVersion, '0.0.1');
    w.merge('CHANGELOG.md', '# Changelog\n\n## [0.2.0](https://example.com) (2026-12-28)\n\n### Features\n\n* **ui:** A <b>new</b> look ([#9](https://example.com/9)) ([abc1234](https://example.com/c))\n' + '- more\n'.repeat(9) + '\n## 0.1.0\n\n- old\n', 'docs: log');
    w.publish('0.2.0');
    r = check({ root: w.root, dataDir: w.dataDir });
    assert.equal(newNumber(r), '0.2.0');
    assert.equal(r.notes.length, 8);
    assert.equal(r.notes[0], 'ui: A <b>new</b> look');
    assert.ok(!r.notes.includes('old'));
    assert.match(hookOutput({ root: w.root, dataDir: w.dataDir }).systemMessage, /^Ownbuddy version 0\.2\.0 is ready \(4 changes/);
    g(w.root, 'merge', '-q', '--ff-only', 'origin/main');
    w.merge('app.txt', 'v3', 'fix: small');
    r = check({ root: w.root, dataDir: w.dataDir });
    assert.deepEqual([r.version, newNumber(r), r.notes], ['0.2.0', '', []]); // only the commits moved
    assert.equal(r.behind, 0);
    assert.equal(newNumber({ behind: 1, version: '0.10.0', remoteVersion: '0.9.0' }), '');
    assert.equal(newNumber({ behind: 1 }), ''); // an answer cached before this
  } finally { w.cleanup(); }
});

test('offline and Update now: a plain sentence, git\'s own words only in detail', () => {
  const w = world();
  try {
    w.more('app.txt', 'v2', 'feat: Reply watch');
    g(w.root, 'remote', 'set-url', 'origin', join(w.base, 'missing.git'));
    const r = update({ root: w.root, dataDir: w.dataDir });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'Could not reach GitHub, so nothing was changed. Check your internet connection, then press Update now again.');
    assert.match(r.detail, /fatal|missing/);
  } finally { w.cleanup(); }
});

test('a copy from before the new repository joins it, keeps its data and can undo; a copy with its own commit is left alone', () => {
  const w = world();
  try {
    mkdirSync(w.dataDir, { recursive: true }); writeFileSync(join(w.dataDir, 'mine.txt'), 'mine');
    const old = g(w.root, 'rev-parse', 'HEAD');
    // The same files as one first commit, in a new repository at the same address, then one more version.
    const fresh = join(w.base, 'fresh');
    execFileSync('git', ['init', '-q', '-b', 'main', fresh]);
    writeFileSync(join(fresh, 'version.txt'), '0.0.1\n'); g(fresh, 'add', 'version.txt');
    commit(fresh, 'app.txt', 'v1', 'Ownbuddy'); g(fresh, 'tag', 'ownbuddy-v0.0.1');
    const first = g(fresh, 'rev-parse', 'HEAD');
    const origin = join(w.base, 'origin.git');
    rmSync(origin, { recursive: true }); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    g(fresh, 'remote', 'add', 'origin', origin); g(fresh, 'push', '-q', 'origin', 'main', 'ownbuddy-v0.0.1');
    const opts = { root: w.root, dataDir: w.dataDir };
    assert.equal(check(opts).behind, 0, 'the same files: nothing is new');
    writeFileSync(join(fresh, 'version.txt'), '0.1.0\n'); g(fresh, 'add', 'version.txt'); commit(fresh, 'app.txt', 'v2', 'feat: Next'); g(fresh, 'tag', 'ownbuddy-v0.1.0'); g(fresh, 'push', '-q', 'origin', 'main', 'ownbuddy-v0.1.0');
    const c = check(opts);
    assert.equal(c.behind, 1); assert.equal(c.ahead, 0); assert.deepEqual(c.changes.new, ['Next']);
    const u = update(opts);
    assert.equal(u.ok, true, u.reason); assert.equal(u.from, first); assert.notEqual(u.from, old);
    assert.equal(g(w.root, 'rev-parse', 'refs/ownbuddy/before-move'), old, 'the old history is kept');
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v2');
    assert.equal(readFileSync(join(w.dataDir, 'mine.txt'), 'utf8'), 'mine');
    assert.equal(undo(opts).ok, true); assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v1');
    g(w.root, 'reset', '-q', '--hard', old); commit(w.root, 'app.txt', 'my own', 'mine');
    const no = update(opts);
    assert.equal(no.ok, false); assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'my own');
  } finally { w.cleanup(); }
});

test('a copy follows Ownbuddy to its new address only when that answers; any other origin stays', () => {
  const w = world();
  try {
    const old = join(w.base, 'origin.git'); const next = join(w.base, 'next.git');
    const at = () => g(w.root, 'remote', 'get-url', 'origin');
    assert.equal(followMove(w.root, { to: next, earlier: [old] }), false, 'not there yet'); assert.equal(at(), old);
    execFileSync('git', ['clone', '-q', '--bare', old, next]);
    assert.equal(followMove(w.root, { to: next, earlier: ['https://example.com/other'] }), false); assert.equal(at(), old);
    assert.equal(followMove(w.root, { to: next, earlier: [old] }), true); assert.equal(at(), next);
    assert.equal(followMove(w.root, { to: next, earlier: [old] }), false, 'already moved');
    assert.equal(check({ root: w.root, dataDir: w.dataDir }).ok, true);
  } finally { w.cleanup(); }
});

test('two updates that find the same old mark: the slower one leaves the new mark alone', () => {
  const w = world();
  try {
    w.more('app.txt', 'v2', 'feat: Reply watch');
    const lock = join(w.dataDir, 'ui-state', 'update.lock');
    mkdirSync(join(w.dataDir, 'ui-state'), { recursive: true });
    writeFileSync(lock, 'an old mark');
    // Between judging the old mark and taking it away, the other update takes it away and makes its own.
    const judge = () => { writeFileSync(lock, 'the other update'); return false; };
    const r = update({ root: w.root, dataDir: w.dataDir, run: () => {}, judge });
    assert.equal(r.ok, false);
    assert.equal(r.problems[0].code, 'busy');
    assert.equal(readFileSync(lock, 'utf8'), 'the other update');
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v1');
    rmSync(lock);
    writeFileSync(lock, 'an old mark');
    assert.equal(update({ root: w.root, dataDir: w.dataDir, run: () => {}, judge: () => false }).ok, true);
    assert.equal(existsSync(lock), false);
  } finally { w.cleanup(); }
});

test('an update started anywhere and putting a backup back never overlap', () => {
  const w = world();
  try {
    w.more('app.txt', 'v2', 'feat: Reply watch');
    const lock = join(w.dataDir, 'ui-state', 'update.lock');
    mkdirSync(join(w.dataDir, '.restore'), { recursive: true });
    writeFileSync(join(w.dataDir, '.restore', 'hold'), '');
    for (const r of [update({ root: w.root, dataDir: w.dataDir, run: () => {} }), undo({ root: w.root, dataDir: w.dataDir, run: () => {} })]) {
      assert.equal(r.ok, false);
      assert.equal(r.problems[0].code, 'restore');
    }
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v1', 'no code changed');
    assert.equal(existsSync(lock), false);
    rmSync(join(w.dataDir, '.restore'), { recursive: true });
    w.more('package.json', '{"v":2}', 'chore: deps');
    let marked = '';
    assert.equal(update({ root: w.root, dataDir: w.dataDir, run: () => { marked = readFileSync(lock, 'utf8'); } }).ok, true);
    assert.equal(marked.split('\n')[0], String(process.pid), 'the mark stands while code is changed');
    assert.equal(existsSync(lock), false);
  } finally { w.cleanup(); }
});

test('work merged to main between two versions is not an update: no notice, no hook, and Update now brings only the published version', () => {
  const w = world();
  try {
    const opts = { root: w.root, dataDir: w.dataDir };
    w.more('app.txt', 'v2', 'feat: Published');
    w.merge('app.txt', 'v3', 'feat: Not out yet');
    const c = check(opts);
    assert.equal(c.behind, 1); assert.equal(c.remoteVersion, '0.0.2'); assert.deepEqual(c.changes.new, ['Published']);
    assert.equal(update({ ...opts, run: () => {} }).ok, true);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v2', 'exactly the published version');
    for (const text of ['v4', 'v5']) {
      w.merge('app.txt', text, `fix: ${text}`);
      assert.equal(check(opts).behind, 0); assert.equal(showNotice(status(opts)), false); assert.equal(hookOutput(opts), null);
    }
    const none = update({ ...opts, run: () => {} });
    assert.deepEqual([none.ok, none.from === none.to, none.reason], [true, true, 'You already have the latest version.']);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v2');
    w.publish();
    const next = check(opts);
    assert.deepEqual([next.behind, next.remoteVersion, showNotice(status(opts))], [4, '0.0.3', true]);
  } finally { w.cleanup(); }
});

test('Skip lasts until the next version, however much is merged in between', () => {
  const w = world();
  try {
    const opts = { root: w.root, dataDir: w.dataDir };
    w.more('app.txt', 'v2', 'feat: One'); check(opts); snooze({ ...opts, skip: true });
    w.merge('app.txt', 'v3', 'feat: Two'); check(opts);
    assert.equal(showNotice(status(opts)), false);
    w.publish(); check(opts);
    assert.equal(showNotice(status(opts)), true);
  } finally { w.cleanup(); }
});

test('a copy past the published version is left alone and never moved back; the next version reaches it', () => {
  const w = world();
  try {
    const opts = { root: w.root, dataDir: w.dataDir };
    w.more('app.txt', 'v2', 'feat: One');
    w.merge('app.txt', 'v3', 'feat: Two');
    g(w.root, 'pull', '-q', '--ff-only', 'origin', 'main'); // as the owner does after each merge, or an older updater did
    const head = g(w.root, 'rev-parse', 'HEAD');
    assert.deepEqual([check(opts).behind, check(opts).ahead], [0, 1]);
    assert.equal(update({ ...opts, run: () => {} }).reason, 'You already have the latest version.');
    assert.equal(g(w.root, 'rev-parse', 'HEAD'), head);
    w.more('app.txt', 'v4', 'feat: Three');
    assert.equal(check(opts).behind, 1);
    assert.equal(update({ ...opts, run: () => {} }).ok, true);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v4');
  } finally { w.cleanup(); }
});

test('published: the highest number wins, other tags and tags outside main do not count, a version taken back is gone', () => {
  const w = world();
  try {
    const opts = { root: w.root, dataDir: w.dataDir };
    g(w.root, 'tag', 'ownbuddy-v0.9.0'); // a tag of the person's own: not used, not changed
    w.more('app.txt', 'v2', 'feat: Nine', '0.9.0');
    w.more('app.txt', 'v3', 'feat: Ten', '0.10.0');
    const own = g(w.root, 'rev-parse', 'ownbuddy-v0.9.0');
    g(w.seed, 'checkout', '-q', '-b', 'side'); commit(w.seed, 'app.txt', 'side', 'feat: Side'); writeFileSync(join(w.seed, 'version.txt'), '9.0.0\n'); commit(w.seed, 'version.txt', '9.0.0\n', 'chore: side'); w.tag('9.0.0');
    g(w.seed, 'checkout', '-q', 'main'); w.tag('soon'); w.tag('1.0.0-beta'); w.tag('8.0.0'); // 8.0.0: set by mistake, version.txt says 0.10.0
    check(opts);
    assert.equal(published(w.root).version, '0.10.0');
    assert.equal(g(w.root, 'rev-parse', 'ownbuddy-v0.9.0'), own);
    g(w.seed, 'push', '-q', 'origin', ':refs/tags/ownbuddy-v0.10.0');
    assert.equal(check(opts).remoteVersion, '0.9.0');
  } finally { w.cleanup(); }
});

test('the personal folders are guarded in any spelling: a name with an umlaut, another case, or the folder itself', () => {
  for (const [path, link] of [['data/M\u00fcller.txt'], ['Data/a.txt'], ['PROJECT/a.txt'], ['data', true]]) {
    const w = world();
    try {
      mkdirSync(w.dataDir, { recursive: true });
      const mine = { 'M\u00fcller.txt': 'mine', 'a.txt': 'mine too' };
      for (const [f, text] of Object.entries(mine)) writeFileSync(join(w.dataDir, f), text);
      if (link) symlinkSync('elsewhere', join(w.seed, path));
      else { mkdirSync(join(w.seed, path.split('/')[0])); writeFileSync(join(w.seed, path), 'theirs'); }
      g(w.seed, 'add', '-f', path); g(w.seed, 'commit', '-q', '-m', 'feat: oops'); w.publish();
      const r = update({ root: w.root, dataDir: join(w.base, 'd'), run: () => {} });
      assert.equal(r.ok, false, path); assert.match(r.reason, /personal folders/, path);
      for (const [f, text] of Object.entries(mine)) assert.equal(readFileSync(join(w.dataDir, f), 'utf8'), text, path);
    } finally { w.cleanup(); }
  }
});

test('an address without any published version says so instead of "latest version"', () => {
  const w = world();
  try {
    g(w.seed, 'push', '-q', 'origin', ':refs/tags/ownbuddy-v0.0.1');
    w.merge('app.txt', 'v2', 'feat: Next');
    const c = check({ root: w.root, dataDir: w.dataDir });
    assert.deepEqual([c.ok, c.behind], [false, 0]); assert.match(c.reason, /No published version/);
    const r = update({ root: w.root, dataDir: w.dataDir });
    assert.equal(r.ok, false); assert.match(r.reason, /No published version/);
    assert.equal(readFileSync(join(w.root, 'app.txt'), 'utf8'), 'v1');
  } finally { w.cleanup(); }
});
