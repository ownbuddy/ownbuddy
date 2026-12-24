// A job pasted without its link (ownbuddy "Paste many jobs"): the Inbox gets a LinkedIn search link for it, and the
// employer check takes company and title alone. Made-up companies only; nothing here reaches the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchLinkOf } from '../lib/ui-write/inbox-add.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('searchLinkOf: a LinkedIn job search for the title and company, with the city', () => {
  const u = new URL(searchLinkOf({ title: 'Data Engineer', company: 'Lumen Data', location: 'Berlin' }));
  assert.equal(u.origin, 'https://www.linkedin.com');
  assert.equal(u.pathname, '/jobs/search/');
  assert.equal(u.searchParams.get('keywords'), 'Data Engineer Lumen Data');
  assert.equal(u.searchParams.get('location'), 'Berlin');
  assert.equal(new URL(searchLinkOf({ title: 'SRE', company: 'Coinpath' })).searchParams.get('location'), null);
});

test('confirm-at-employer: no link and no company or title is still refused with exit 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paste-nolink-'));
  try {
    const f = join(dir, 'posting.json');
    for (const posting of [{ title: 'SRE' }, { company: 'Coinpath' }, { url: 'ftp://x.example/1', company: 'Coinpath', title: 'SRE' }]) {
      writeFileSync(f, JSON.stringify(posting));
      const r = spawnSync(process.execPath, [join(ROOT, 'confirm-at-employer.mjs'), '--input', f, '--json'], { encoding: 'utf8', timeout: 20000 });
      assert.equal(r.status, 2, JSON.stringify(posting));
      assert.match(r.stderr, /give "company" and "title"/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
