// A CV or cover letter that is refused (too long, or a check said no) is written again with the reason, by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world, settled } from './one-click-world.mjs';
import { runKind as pdf } from '../src/run/run-kinds/pdf.mjs';
import { fixOfRun } from '../src/run/run-kinds/shared.mjs';
import { buildPrompt } from '../src/run/prompts.mjs';
import { nextMove, MAX_FIXES } from '../src/run/one-click-plan.mjs';

const LONG = { kind: 'pages', pages: 3, max: 2, detail: 'The CV came out at 3 pages, and at most 2 are allowed, so no PDF was made.' };
const refuse = (fix, message = fix?.detail ?? 'The PDF browser is missing') => ({ ok: false, busy: false, failedAt: 0, changed: [], results: [{ ok: false, message, data: { ok: false, fix } }], failed: { ok: false, message, data: { ok: false, ...(fix ? { fix } : {}) } } });
const fine = { ok: true, busy: false, failedAt: null, changed: [], results: [{ ok: true, data: {} }], failed: null };
const job = (extra = {}) => ({ id: 'j', n: 214, report: 219, company: 'Example Co', status: 'running', gate: 'pass', steps: { cv: { runId: 'r1' }, cover: { runId: 'r2' } }, ...extra });

test('planner: a too long CV starts a corrected CV run, at most twice, then stops with a plain reason', () => {
  for (let tries = 1; tries <= MAX_FIXES; tries += 1) {
    const m = nextMove(job({ fix: { ...LONG, step: 'cvSave', runId: 'r1', tries } }), { type: 'write-done', step: 'cvSave', status: 'failed', message: 'x', fix: LONG });
    assert.equal(m.start.kind, 'pdf');
    assert.equal(m.start.params.fixRun, 'r1');
    assert.equal(m.start.params.fixPages, '3');
    assert.match(m.note, /3 pages long\. Claude is correcting it/);
  }
  const end = nextMove(job({ fix: { ...LONG, step: 'cvSave', runId: 'r1', tries: MAX_FIXES + 1 } }), { type: 'write-done', step: 'cvSave', status: 'failed', message: LONG.detail, fix: LONG });
  assert.match(end.stop, /3 pages.*corrected it 2 times/);
});

test('planner: a technical failure stops; a retry after a refusal writes a new CV, never the same one again', () => {
  assert.equal(nextMove(job(), { type: 'write-done', step: 'cvSave', status: 'failed', message: 'The PDF browser is missing' }).stop, 'The PDF browser is missing');
  assert.equal(nextMove(job({ fix: { ...LONG, step: 'cvSave', runId: 'r1', tries: 1 } }), { type: 'retry', step: 'cvSave' }).start.kind, 'pdf');
  assert.equal(nextMove(job({ fix: { ...LONG, step: 'cvSave', runId: 'r1', tries: 1 } }), { type: 'retry', step: 'cv' }).start.params.fixKind, 'pages');
  assert.equal(nextMove(job(), { type: 'retry', step: 'cv' }).start.params.fixKind, undefined);
  assert.deepEqual(nextMove(job(), { type: 'retry', step: 'cvSave' }).write, { runId: 'r1', step: 'cvSave' });
  assert.equal(nextMove(job({ fix: { kind: 'pages', step: 'coverSave', runId: 'r2', tries: 1 } }), { type: 'write-done', step: 'coverSave', status: 'failed', message: 'x', fix: { kind: 'pages' } }).start.kind, 'cover');
});

test('the whole job: refused twice, corrected, saved, and it goes on to the cover letter', async () => {
  const answers = [refuse(LONG), refuse({ kind: 'content', detail: 'Fact check failed: tool=playwright' }), fine];
  const w = world({ write: async () => answers.shift() ?? fine });
  try {
    const { oc, store, list } = w;
    const id = w.seed({ patch: { current: 'cv', stopStep: 'cv' }, steps: { cv: { status: 'stopped', runId: null, error: 'x' }, cover: { status: 'pending' }, read: { status: 'pending' }, draft: { status: 'pending' }, answers: { status: 'pending' } } });
    await oc.retry(id, 'cv').done;
    for (let i = 0; i < 3; i += 1) {
      const run = w.find('pdf');
      Object.assign(run, { status: 'done', hasProposal: true });
      await oc.onSettled({ ...run, params: { ...run.params } });
      await settled();
      if (i < 2) assert.match(store.get(id).steps.cv.message, /Claude is correcting it/);
    }
    const cvs = list.filter((r) => r.kind === 'pdf');
    assert.equal(cvs.length, 3);
    assert.deepEqual(cvs.map((r) => r.params.fixKind), [undefined, 'pages', 'content']);
    assert.equal(cvs[2].params.fixRun, cvs[1].id);
    assert.ok(w.find('cover'), 'the cover letter starts after the CV is saved');
    const j = store.get(id);
    assert.equal(j.steps.cvSave.status, 'done');
    assert.equal(j.fix, null);
  } finally { rmSync(join(w.dataDir, '..'), { recursive: true, force: true }); }
});

test('the correction prompt carries the reason, a word limit and the refused content, as data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lo-fix-'));
  try {
    const id = '20261214-120000-ab12cd34';
    mkdirSync(join(dir, 'runs', id), { recursive: true });
    writeFileSync(join(dir, 'runs', id, 'cv.json'), JSON.stringify({ summary: 'one two three '.repeat(100) }));
    const fix = fixOfRun({ fixKind: 'pages', fixPages: '3', fixMax: '2', fixWhy: LONG.detail, fixRun: id }, { stateDir: dir }, 'cv.json');
    const p = buildPrompt({ kind: 'pdf', input: '219', today: '2026-12-14', fix });
    assert.match(p, /THIS IS A CORRECTION/);
    assert.match(p, /must fit on 2 page/);
    assert.match(p, /has about 301 words; write at most about 235/);
    assert.match(p, /one two three/);
    assert.equal(fixOfRun({ fixKind: 'pages', fixRun: '../../x' }, { stateDir: dir }, 'cv.json').previous, '');
    assert.equal(fixOfRun({}, { stateDir: dir }, 'cv.json'), null);
    assert.doesNotMatch(buildPrompt({ kind: 'pdf', input: '219', today: '2026-12-14' }), /CORRECTION/);
    assert.match(buildPrompt({ kind: 'pdf', input: '219', today: '2026-12-14' }), /longer than two pages/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  assert.equal(pdf.name, 'pdf');
});

test('a form that takes the cover letter as text gets the letter; phone numbers keep only plus and digits', async () => {
  const { buildCheck } = await import('../src/run/one-click-check.mjs');
  const { roomOf, runKind: prefill } = await import('../src/run/run-kinds/apply-prefill.mjs');
  const files = {
    'f/form.json': { url: 'https://jobs.example.com/a', fields: [{ label: 'Cover letter', type: 'textarea' }, { label: 'Phone', type: 'tel' }, { label: 'CV', type: 'file' }] },
    'd/answers.json': { Phone: '+49 151 12345678' },
    'c/cover-payload.json': { candidate: { name: 'Alex Example' }, letter: { opening: 'I build things.', closing: 'Thank you.' } },
  };
  const runs = { get: () => ({ params: { formRun: 'f' } }), readFile: (id, n) => (files[`${id}/${n}`] ? JSON.stringify(files[`${id}/${n}`]) : null) };
  const steps = { draft: { status: 'done', runId: 'd' }, read: { runId: 'f' }, cover: { status: 'done', runId: 'c' } };
  const deps = { runs, state: { readText: () => null }, dataDir: '/nowhere', stateDir: '/nowhere' };
  const c = buildCheck(job({ steps }), deps);
  assert.equal(c.letterPlace, 'text');
  assert.equal(c.answers.find((a) => a.label === 'Cover letter').value, 'I build things.\n\nThank you.\n\nAlex Example');
  const edited = buildCheck(job({ steps }), { ...deps, state: { readText: () => JSON.stringify({ 'Cover letter': 'My own text' }) } });
  assert.equal(edited.letterPlace, '');
  const none = buildCheck(job({ steps: { ...steps, cover: { status: 'skipped', message: 'x' } } }), deps);
  assert.ok(!none.answers.some((a) => a.label === 'Cover letter'));
  assert.equal(roomOf({ type: 'text', label: 'Why do you want this job?' }), 600);
  assert.equal(roomOf({ type: 'text', label: 'First name', maxLength: 50 }), 50);
  assert.equal(roomOf({ type: 'text', label: 'City' }), 250);

  const dir = mkdtempSync(join(tmpdir(), 'lo-tel-'));
  const id = '20261214-120000-ab12cd34';
  try {
    mkdirSync(join(dir, 'ui-state', 'runs', id), { recursive: true });
    writeFileSync(join(dir, 'ui-state', 'runs', id, 'form.json'), JSON.stringify({ fields: [{ label: 'Phone', type: 'tel' }] }));
    const out = prefill.finalize(JSON.stringify({ Phone: '+49 151 12345678' }), { dataDir: dir, params: { formRun: id } });
    assert.match(JSON.parse(out.artifacts['answers.json']).Phone, /^\+\d{13}$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
