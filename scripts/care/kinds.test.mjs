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
    assert.equal(kindOf(p, { head: Buffer.from('PK a presentation') }), 'copy');
  }
  assert.equal(runOf('ui-state/runs/r1/meta.json'), 'r1');
  assert.equal(runOf('notes/runs/r1/meta.json'), '');
  assert.deepEqual(['queued', 'running', 'done'].map((status) => liveMeta(JSON.stringify({ status }))), [true, true, false]);
  assert.equal(liveMeta('{'), false);
  assert.equal(kindOf('ui-state/runs/r1', { live: true }), 'drop');
});
