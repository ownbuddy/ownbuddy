import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FileTooBigError, MAX_BYTES } from '../src/files.mjs';
import { readProjectFile, readProjectFiles, readTeamLogs, readTeamLogsDetailed, MAX_TEAM_LOGS } from '../src/project-files.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

const big = (dir, rel) => writeFileSync(join(dir, rel), Buffer.alloc(MAX_BYTES + 1, 97));

test('reads the three files, null when missing', () => {
  const t = makeTemp();
  try {
    writeFiles(join(t.rootDir, 'project'), { 'status.md': '﻿# Status', 'decisions.md': '# D' });
    const f = readProjectFiles(join(t.rootDir, 'project'));
    assert.equal(f.status, '# Status');
    assert.equal(f.decisions, '# D');
    assert.equal(f.inbox, null);
    assert.deepEqual(f.tooBig, []);
  } finally { t.cleanup(); }
});

test('a too-big file throws from readProjectFile and is listed by readProjectFiles', () => {
  const t = makeTemp();
  try {
    writeFiles(join(t.rootDir, 'project'), { 'status.md': '# Status' });
    big(join(t.rootDir, 'project'), 'decisions.md');
    assert.throws(() => readProjectFile(join(t.rootDir, 'project'), 'decisions'), (e) => e instanceof FileTooBigError && e.file === 'decisions.md');
    const f = readProjectFiles(join(t.rootDir, 'project'));
    assert.equal(f.decisions, null);
    assert.deepEqual(f.tooBig, ['decisions']);
    assert.equal(f.status, '# Status');
  } finally { t.cleanup(); }
});

test('unknown key is refused', () => {
  assert.throws(() => readProjectFile('/nowhere', '../etc'));
});

test('team logs: newest first, md only, capped, too-big skipped and named', () => {
  const t = makeTemp();
  try {
    const files = { 'team-log/notes.txt': 'x', 'team-log/readme.md': 'x' };
    for (let d = 1; d <= 12; d++) files[`team-log/2026-12-${String(d).padStart(2, '0')}.md`] = `# Log ${d}`;
    writeFiles(join(t.rootDir, 'project'), files);
    const logs = readTeamLogs(join(t.rootDir, 'project'));
    assert.equal(logs.length, MAX_TEAM_LOGS);
    assert.equal(logs[0].name, '2026-12-12.md');
    big(join(t.rootDir, 'project'), 'team-log/2026-12-12.md');
    const d = readTeamLogsDetailed(join(t.rootDir, 'project'));
    assert.deepEqual(d.skipped, ['2026-12-12.md']);
    assert.equal(d.logs[0].name, '2026-12-11.md');
  } finally { t.cleanup(); }
});

test('no team-log folder gives an empty list', () => {
  const t = makeTemp();
  try { assert.deepEqual(readTeamLogs(join(t.rootDir, 'project')), []); } finally { t.cleanup(); }
});

test('page: a 6 MB decisions.md and a big team log show notes, other parts render', async () => {
  const { startApp, get } = await import('./helpers.mjs');
  const { writeFileSync } = await import('node:fs');
  const t = makeTemp();
  writeFiles(join(t.rootDir, 'project'), { 'status.md': '# Status\n\n- fine status line\n', 'team-log/2026-12-08.md': '# Ok log\n', 'team-log/2026-12-09.md': 'x' });
  writeFileSync(join(t.rootDir, 'project', 'decisions.md'), Buffer.alloc(6 * 1024 * 1024, 97));
  writeFileSync(join(t.rootDir, 'project', 'team-log/2026-12-09.md'), Buffer.alloc(6 * 1024 * 1024, 97));
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/project');
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.body, /could not be built/);
    assert.match(r.body, /too big to show[^<]*decisions\.md/);
    assert.match(r.body, /too big to show[^<]*2026-12-09\.md/);
    assert.match(r.body, /fine status line/);
    assert.match(r.body, /Ok log/);
  } finally { await app.close(); t.cleanup(); }
});
