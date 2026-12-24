// The scheduled runner builds a temporary portals file for one job. An empty list in the job falls back to
// the list in portals.yml for every list, not only the title keywords. Made-up data in a temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadYaml } from '../lib/yaml-document.mjs';
import { writeJobPortals } from '../scheduled-scans-runner.mjs';

const PORTALS = `title_filter:
  positive: ["Engineer"]
  negative: ["Intern"]
location_filter:
  allow: ["Berlin"]
  block: ["Mars"]
  block_hard: ["Moon"]
  always_allow: ["Remote"]
tracked_companies: []
`;

function overlay(filters) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'co-sched-')));
  try {
    mkdirSync(join(root, 'data'), { recursive: true });
    writeFileSync(join(root, 'portals.yml'), PORTALS);
    const file = writeJobPortals(root, { id: 'abcdef12-0000-4000-8000-000000000000', filters });
    return loadYaml(readFileSync(file, 'utf8'));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('empty lists in the job fall back to portals.yml', () => {
  const y = overlay({ positive: [], negative: [], allow: [], block: [], blockHard: [], alwaysAllow: [] });
  assert.deepEqual(y.title_filter.positive, ['Engineer']);
  assert.deepEqual(y.title_filter.negative, ['Intern']);
  assert.deepEqual(y.location_filter.allow, ['Berlin']);
  assert.deepEqual(y.location_filter.block, ['Mars']);
  assert.deepEqual(y.location_filter.block_hard, ['Moon']);
  assert.deepEqual(y.location_filter.always_allow, ['Remote']);
});

test('lists the job sets win over portals.yml', () => {
  const y = overlay({ positive: ['Designer'], negative: ['Senior'], allow: ['Paris'], block: ['Rome'], blockHard: ['Oslo'], alwaysAllow: ['Anywhere'] });
  assert.deepEqual(y.title_filter.positive, ['Designer']);
  assert.deepEqual(y.title_filter.negative, ['Senior']);
  assert.deepEqual(y.location_filter.allow, ['Paris']);
  assert.deepEqual(y.location_filter.block, ['Rome']);
  assert.deepEqual(y.location_filter.block_hard, ['Oslo']);
  assert.deepEqual(y.location_filter.always_allow, ['Anywhere']);
});
