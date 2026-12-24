// cv-design.mjs preview: on SIGTERM it removes its temporary folder and stops the renderer.
// Made-up data, a temporary TMPDIR and data folder. Skipped when no browser is installed.
//
// Run:  node test-all.mjs --only tests/cv-design-signal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserStatus } from '../lib/cv-design-preview.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const skip = browserStatus().present ? false : 'no browser installed';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (needle) => spawnSync('pgrep', ['-f', needle], { encoding: 'utf-8' }).stdout.trim().length > 0;

test('SIGTERM during a preview removes the temporary folder and leaves no child behind', { skip, timeout: 60_000 }, async () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cvd-sig-')));
  const data = join(tmp, 'data');
  mkdirSync(data);
  const scratch = join(tmp, 'tmp');
  mkdirSync(scratch);
  try {
    const child = spawn(process.execPath, [join(ROOT, 'cv-design.mjs'), 'preview'], {
      cwd: ROOT, env: { ...process.env, TMPDIR: scratch, OWNBUDDY_DATA_DIR: data }, stdio: ['pipe', 'ignore', 'ignore'],
    });
    child.stdin.end(JSON.stringify({ design: 'modern', look: { colour: 'teal' } }));
    const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
    // Wait until the drawing has really started: the work folder exists inside the run folder.
    let started = false;
    for (let i = 0; i < 100 && !started; i++) {
      await sleep(100);
      for (const run of readdirSync(scratch).filter((n) => n.startsWith('cv-design-run-'))) {
        try { started = readdirSync(join(scratch, run)).some((n) => n.startsWith('cv-design-preview-')); } catch { /* gone */ }
      }
    }
    assert.ok(started, 'the drawing did not start in time');
    child.kill('SIGTERM');
    const end = await Promise.race([exited, sleep(10_000).then(() => null)]);
    assert.ok(end, 'the command did not stop after SIGTERM');
    assert.equal(end.code, 143);
    assert.deepEqual(readdirSync(scratch), [], 'a temporary folder was left behind');
    await sleep(300);
    assert.equal(alive(scratch), false, 'a child process of the preview is still running');
  } finally {
    spawnSync('pkill', ['-f', tmp]);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('a preview that is not stopped still answers with the same JSON and removes its folder', { skip, timeout: 90_000 }, () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cvd-sig-')));
  mkdirSync(join(tmp, 'data'));
  mkdirSync(join(tmp, 'tmp'));
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'cv-design.mjs'), 'preview'], {
      cwd: ROOT, encoding: 'utf-8', input: JSON.stringify({ design: 'standard', look: { showPhoto: false } }), timeout: 80_000,
      env: { ...process.env, TMPDIR: join(tmp, 'tmp'), OWNBUDDY_DATA_DIR: join(tmp, 'data') },
    });
    const json = JSON.parse(r.stdout);
    assert.equal(json.ok, true, r.stdout);
    assert.equal(r.status, 0);
    assert.deepEqual(readdirSync(join(tmp, 'tmp')), []);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
