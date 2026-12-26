import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, needsHead, runOf, liveMeta } from './kinds.mjs';

test('what is copied, kept and dropped', () => {
  const table = {
    copy: ['notes/a.md', 'reminders.md', 'settings.json', 'career/cv.md', 'talk.key', 'a.pem', 'ui-state/settings.json', 'ui-state/runs/1/meta.json',
      'notes/alerts/a.md', 'ui-state/x/health.json', 'notes/a.0123abcd.tmp', 'career/env.md', 'notes/a b\nc.md', 'ui-state'],
    keep: ['.env', 'career/.env', '.env.local', 'career/.job-search.env', '.pii-token-map.json', '.ENV', 'career/node_modules/x/i.js', 'node_modules',
      'x/.git/config', '.Git', 'ui-state/alerts/alert.sh', 'UI-STATE/Alerts/x', 'ui-state/design-cache/a', 'ui-state/jobs/w.json', 'ui-state/launcher.pid',
      'ui-state/launcher.log', 'ui-state/update-check.json', 'ui-state/update-history.json', 'ui-state/care.json', 'ui-state/health.json'],
    drop: ['.restore', '.restore/new/a', '.DS_Store', 'notes/.DS_Store', 'x.lock', 'a.lock/b', 'ui-state/care.json.0123abcd.tmp', 'ui-state/runs/1/meta.json.deadbeef.tmp'],
  };
  for (const [kind, paths] of Object.entries(table)) for (const p of paths) assert.equal(kindOf(p), kind, p);
});

test('.key and .pem: the content decides; unfinished runs are dropped', () => {
  for (const p of ['a.key', 'x/b.PEM']) {
    assert.equal(needsHead(p), true);
    assert.equal(kindOf(p, { head: Buffer.from('junk\n-----BEGIN MADE UP-----\n') }), 'keep');
    assert.equal(kindOf(p, { head: Buffer.from('PK\u0003\u0004 a presentation') }), 'copy');
  }
  assert.equal(runOf('ui-state/runs/r1/meta.json'), 'r1');
  assert.equal(runOf('notes/runs/r1/meta.json'), '');
  assert.deepEqual(['queued', 'running', 'done'].map((status) => liveMeta(JSON.stringify({ status }))), [true, true, false]);
  assert.equal(liveMeta('{'), false);
  assert.equal(kindOf('ui-state/runs/r1', { live: true }), 'drop');
});

test('known password and key files are left out, whatever the capitals or a copy ending', () => {
  for (const p of ['.envrc', '.env-old', 'prod.env', 'career/PROD.ENV', 'prod.env.bak', '.netrc', 'x/.npmrc', 'auth.json', 'career/Token.json', 'credentials.json',
    'token.json~', 'id_rsa', 'ssh/ID_ED25519', 'id_dsa', 'id_ecdsa.bak', 'k.p8', 'k.P12', 'k.pfx', 'k.pfx.old', 'my.env/a.md', 'x/token.json/y']) {
    assert.equal(kindOf(p), 'keep', p);
  }
  for (const p of ['id_rsa.pub', 'id_ed25519.pub', 'environment.md', 'env.json', 'tokens.json', 'notes/auth.md', 'career/pipeline.md', 'ui-state/settings.json']) assert.equal(kindOf(p), 'copy', p);
});

test('a .key or .pem file is copied only when it is clearly not a key', () => {
  const late = Buffer.concat([Buffer.alloc(4096, 0x20), Buffer.from('-----BEGIN MADE UP-----')]).subarray(0, 4096);
  const heads = { binary: Buffer.from([0x30, 0x82, 1, 2]), utf16: Buffer.from('\ufeff-----BEGIN MADE UP-----', 'utf16le'), late, empty: Buffer.alloc(0), text: Buffer.from('made up') };
  for (const p of ['a.key', 'b.PEM', 'a.key.bak', 'a.key~', 'b.pem.old', '.a.key.swp']) {
    assert.equal(needsHead(p), true, p);
    for (const [what, head] of Object.entries(heads)) assert.equal(kindOf(p, { head }), 'keep', `${p} ${what}`);
  }
  assert.equal(kindOf('talk.key.bak', { head: Buffer.from('PK\u0003\u0004 slides') }), 'copy');
});
