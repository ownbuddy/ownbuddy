// The .bak copy of a file the UI changes is made inside the lock, just before the file is replaced, so it is
// exactly the text that was replaced. Made-up data in temp folders; the data folders are set to temp folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withScheduledStore } from '../lib/scheduled/store.mjs';
import { createScheduledJob, patchScheduledJob, deleteScheduledJob, parseScheduledJobInput } from '../lib/scheduled/jobs.mjs';
import { appendToPipeline } from '../scan.mjs';

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'co-bak-')));
const JOB = parseScheduledJobInput({ name: 'Made-up scan', every: 1, unit: 'days', timezone: 'UTC', filters: { positive: ['engineer'], ats: ['lever'], since: 3, limit: 50 } });

test('scheduled store: backup option copies the old file inside the lock, and only when asked', async () => {
  const dir = temp();
  try {
    const store = join(dir, 'scheduled-jobs.json');
    const made = await createScheduledJob(store, JOB, { backup: true });
    assert.equal(existsSync(`${store}.bak`), false); // there was no file to copy yet
    const v1 = readFileSync(store, 'utf8');
    await patchScheduledJob(store, made.id, { name: 'Renamed scan' }, { backup: true });
    assert.equal(readFileSync(`${store}.bak`, 'utf8'), v1);
    const v2 = readFileSync(store, 'utf8');
    await deleteScheduledJob(store, made.id, { backup: true });
    assert.equal(readFileSync(`${store}.bak`, 'utf8'), v2);
    rmSync(`${store}.bak`);
    await withScheduledStore(store, () => null); // a write with no option makes no .bak
    assert.equal(existsSync(`${store}.bak`), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('appendToPipeline with backup copies the old pipeline inside its lock; no backup when nothing is added', async () => {
  const dir = temp();
  try {
    mkdirSync(join(dir, 'data'));
    const pipelinePath = join(dir, 'data', 'pipeline.md');
    const scanHistoryPath = join(dir, 'data', 'scan-history.tsv');
    const old = '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/old | Old Co | Old role\n\n## Processed\n';
    writeFileSync(pipelinePath, old);
    const offer = { url: 'https://example.com/new', company: 'New Co', title: 'New role' };
    const added = await appendToPipeline([offer], { pipelinePath, scanHistoryPath, backup: true, historyPolicy: { skipSeen: false } });
    assert.equal(added, 1);
    assert.equal(readFileSync(`${pipelinePath}.bak`, 'utf8'), old);
    assert.match(readFileSync(pipelinePath, 'utf8'), /New Co/);
    rmSync(`${pipelinePath}.bak`);
    assert.equal(await appendToPipeline([offer], { pipelinePath, scanHistoryPath, backup: true, historyPolicy: { skipSeen: false } }), 0);
    assert.equal(existsSync(`${pipelinePath}.bak`), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
