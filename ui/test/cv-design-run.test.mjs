// The app run uses the chosen CV design. Real job-search/cv-design.mjs (linked into a temporary job-search folder), fake Claude,
// made-up data in temp folders. No browser and no real Claude needed, so this runs everywhere.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, realpathSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuns } from '../src/run/runs.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { WRITE_KINDS } from '../src/run/kinds.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { startApp } from './helpers.mjs';
import { makeWorld, post, until, enc, reportText, cvReply, JOB_URL, TOKEN, CV_PAYLOAD } from './qa-world.mjs';
import { createOneClickStore } from '../src/data/one-click-store.mjs';
import { designOfHtml } from '../../job-search/lib/cv-design.mjs';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

function rig(profile, text) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cv-design-run-')));
  made.push(root);
  const dataDir = join(root, 'data');
  const jobSearchDir = join(root, 'job-search');
  mkdirSync(join(dataDir, 'career', 'reports'), { recursive: true });
  mkdirSync(join(dataDir, 'career', 'config'), { recursive: true });
  mkdirSync(join(dataDir, 'ui-state'), { recursive: true });
  mkdirSync(jobSearchDir);
  symlinkSync(join(REAL, 'cv-design.mjs'), join(jobSearchDir, 'cv-design.mjs'));
  writeFileSync(join(dataDir, 'career', 'reports', '001-example-co-2026-12-01.md'), reportText());
  writeFileSync(join(dataDir, 'career', 'config', 'profile.yml'), profile);
  const fc = makeFakeClaude(root, { lines: [{ type: 'system', subtype: 'init', session_id: 'f' }, { type: 'result', subtype: 'success', result: text, total_cost_usd: 0.01 }] });
  const runs = createRuns({ stateDir: join(dataDir, 'ui-state'), jobSearchDir, dataDir, claudePath: fc.path, kinds: { pdf: RUN_KINDS.pdf }, killGraceMs: 200 });
  const finished = async (id) => until(() => { const r = runs.get(id); return r && ['done', 'failed'].includes(r.status) ? r : null; }, 30000);
  const file = (id, name) => join(dataDir, 'ui-state', 'runs', id, name);
  return { dataDir, runs, fc, finished, file };
}
const profileWith = (design) => `candidate:\n  full_name: Example Person\n  email: person@example.com\ncv:\n${design ? `  template: ${design}\n` : '  output_format: "html"\n'}`;

test('a normal run with cv.template modern gives a cv.html made in the Modern design, and the sentence names it', async () => {
  const t = rig(profileWith('modern'), cvReply());
  const { run } = t.runs.start('pdf', { report: 1 });
  const r = await t.finished(run.id);
  assert.equal(r.status, 'done', JSON.stringify(r));
  const html = readFileSync(t.file(run.id, 'cv.html'), 'utf8');
  assert.match(html, /Example Person/);
  const d = designOfHtml(html);
  assert.equal(d.recorded, true);
  assert.equal(d.name, 'modern');
  assert.equal(JSON.parse(readFileSync(t.file(run.id, 'cv.json'), 'utf8')).candidate.name, 'Example Person');
  const proposal = JSON.parse(readFileSync(t.file(run.id, 'proposal.json'), 'utf8'));
  assert.match(proposal.sentence, /in the Modern design \(page format a4\)/);
  assert.equal(proposal.steps[0].params.format, 'a4'); // country DE, nothing chosen
  // the prompt never names a design or a template file
  const prompt = readFileSync(t.file(run.id, 'prompt.txt'), 'utf8');
  assert.doesNotMatch(prompt, /modern|cv-template|templates\//i);
  assert.match(prompt, /<<cv-json>>/);
});

test('nothing chosen gives the standard design', async () => {
  const t = rig(profileWith(null), cvReply());
  const { run } = t.runs.start('pdf', { report: 1 });
  assert.equal((await t.finished(run.id)).status, 'done');
  assert.equal(designOfHtml(readFileSync(t.file(run.id, 'cv.html'), 'utf8')).name, 'standard');
});

test('a broken choice fails before Claude starts, in the page words', async () => {
  const t = rig(profileWith('no-such-design'), cvReply());
  const { run } = t.runs.start('pdf', { report: 1 });
  const r = await t.finished(run.id);
  assert.equal(r.status, 'failed');
  assert.match(r.error, /no-such-design/);
  assert.match(r.error, /Design page/);
  assert.equal(t.fc.calls().length, 0);
});

test('cut off or invalid JSON gives a plain message and no proposal', async () => {
  for (const [text, words] of [['<<cv-json>>\n{"candidate": {"name": "Example Person"\n<</cv-json>>', /not valid JSON/], ['<<cv-json>>\n{"candidate": {', /cut off/], ['No block at all.', /no CV content block/],
    ['<<cv-json>>\n{"candidate": {"name": "X"}, "experience": "oops"}\n<</cv-json>>', /experience: expected an array/]]) {
    const t = rig(profileWith('modern'), text);
    const { run } = t.runs.start('pdf', { report: 1 });
    const r = await t.finished(run.id);
    assert.equal(r.status, 'done', JSON.stringify(r));
    assert.match(r.message, words, text);
    assert.ok(!r.hasProposal, text);
    assert.equal(existsSync(t.file(run.id, 'cv.html')), false, text);
  }
});

test('an old run with only cv.html can still be applied', () => {
  const step = WRITE_KINDS.saveCvPdf({ report: '1', format: 'a4', file: { runId: '20261201-101500-0123abcd', file: 'cv.html' } });
  assert.equal(step.key, 'uiWrite');
  assert.deepEqual(step.stdinFile, { runId: '20261201-101500-0123abcd', file: 'cv.html' });
});

test('Apply for me uses the chosen design too', async () => {
  const w = makeWorld();
  writeFileSync(join(w.career, 'config', 'profile.yml'), `${readFileSync(join(w.career, 'config', 'profile.yml'), 'utf8')}cv:\n  template: modern\n`);
  w.setReplies({ pdf: cvReply({ ...CV_PAYLOAD }) });
  w.save();
  const app = await startApp({ dataDir: w.dataDir, rootDir: w.rootDir, csrfToken: TOKEN, runsOptions: { claudePath: w.claudePath, killGraceMs: 200 } });
  const store = createOneClickStore({ stateDir: join(w.dataDir, 'ui-state') });
  try {
    const s = await post(app.port, '/career/do/one-click-start', `url=${enc(JOB_URL)}`);
    const c = await post(app.port, s.headers.location, '');
    const id = /\/career\/one-click\/(\d{8}-\d{6}-[0-9a-f]{8})$/.exec(c.headers.location || '')?.[1];
    assert.ok(id, JSON.stringify([s.status, c.status]));
    const cv = await until(() => { const st = store.get(id)?.steps?.cv; return st && ['done', 'stopped', 'failed'].includes(st.status) ? st : null; }, 60000);
    assert.equal(cv.status, 'done', JSON.stringify(cv));
    const html = readFileSync(join(w.dataDir, 'ui-state', 'runs', cv.runId, 'cv.html'), 'utf8');
    assert.equal(designOfHtml(html).name, 'modern');
    await post(app.port, '/career/do/one-click-stop', `id=${id}`);
  } finally { await app.close(); try { rmSync(w.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the OS clears the temp folder */ } }
});
