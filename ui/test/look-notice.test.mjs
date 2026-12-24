// The one-time Home line about the new look: only for someone who moved here from a version without a version number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { homeLookLine } from '../src/pages/settings-updates.mjs';
import { actions } from '../src/actions/modules.mjs';
import { setLook } from '../src/look/look.mjs';

const ENV = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const s = (h) => String(h?.__html ?? h);

// An origin with an old commit (version 0.0.0) and a released one, and a copy of it cloned at the old or the new commit.
function world(t, { from = 'old' } = {}) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  const origin = join(temp.rootDir, '..', 'origin');
  const root = join(temp.rootDir, '..', 'copy');
  mkdirSync(origin);
  const g = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (version) => { writeFileSync(join(origin, 'version.txt'), `${version}\n`); g(origin, 'add', '.'); g(origin, 'commit', '-q', '-m', version); return g(origin, 'rev-parse', 'HEAD'); };
  g(origin, 'init', '-q', '-b', 'main');
  const old = commit('0.0.0');
  if (from === 'new') commit('0.1.0');
  execFileSync('git', ['clone', '-q', origin, root], { env: ENV });
  const ctx = { dataDir: temp.dataDir, rootDir: root, csrf: 'x', look: 'route' };
  return { ctx, root, old, g, commit, pull: () => g(root, 'pull', '-q', '--ff-only'), history: (list) => writeFiles(temp.dataDir, { 'ui-state/update-history.json': JSON.stringify(list) }) };
}

test('a plain git pull from before 0.1.0 shows the line once, until Got it', async (t) => {
  const w = world(t);
  assert.equal(s(homeLookLine(w.ctx)), ''); // not updated yet
  w.commit('0.1.0');
  w.pull();
  const line = s(homeLookLine(w.ctx));
  assert.match(line, /Ownbuddy has a new look\. Prefer the old one\? <a href="\/settings#look">Settings, New look<\/a>/);
  assert.match(line, /<form method="post" action="\/career\/do\/look-notice-seen"[\s\S]*Got it<\/button>/);
  assert.equal(s(homeLookLine({ ...w.ctx, look: 'classic' })), '');
  writeFiles(w.ctx.dataDir, { 'ui-state/settings.json': '{"look":"route","claudeLanes":2}' });
  assert.equal((await actions['look-notice-seen'].runDirect({}, w.ctx)).redirect, '/');
  setLook(w.ctx.dataDir, 'route'); // choosing a look keeps the answer
  assert.deepEqual(JSON.parse(readFileSync(join(w.ctx.dataDir, 'ui-state', 'settings.json'), 'utf8')), { look: 'route', claudeLanes: 2, lookNoticeSeen: true });
  assert.equal(s(homeLookLine(w.ctx)), '');
});

test('the updater history counts; an undone update does not', (t) => {
  const w = world(t, { from: 'new' });
  w.history([{ from: w.old, to: 'b'.repeat(40), undone: false }]);
  assert.match(s(homeLookLine(w.ctx)), /new look/);
  w.history([{ from: w.old, to: 'b'.repeat(40), undone: true }]);
  assert.equal(s(homeLookLine(w.ctx)), '');
});

test('a brand new person never sees it, also with their own jobs and after later updates', (t) => {
  const w = world(t, { from: 'new' });
  writeFiles(w.ctx.dataDir, { 'applications.md': '| 1 | made up |\n', 'notes/a.md': 'made up' });
  assert.equal(s(homeLookLine(w.ctx)), '');
  const at = w.g(w.root, 'rev-parse', 'HEAD');
  w.commit('0.2.0');
  w.pull();
  w.history([{ from: at, to: 'b'.repeat(40), undone: false }]);
  assert.equal(s(homeLookLine(w.ctx)), '');
  assert.equal(s(homeLookLine({ ...w.ctx, rootDir: join(w.root, 'missing') })), '');
});
