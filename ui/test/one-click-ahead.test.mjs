// The cover letter is written while the CV is made: one letter, used at its own step, never saved before the CV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, settled, EMP } from './one-click-world.mjs';

// A tracked row goes straight to the CV.
async function atCv(opts) {
  const w = world(opts);
  w.runs.proposal = (id) => ({ title: 't', sentence: 'Saved.', steps: [{ kind: w.list.find((r) => r.id === id).kind === 'cover' ? 'saveCoverPdf' : 'saveCvPdf', params: {} }] });
  const { id } = w.oc.start({ url: EMP, n: '214' });
  await settled();
  const check = w.find('employer-check');
  w.files.set(`${check.id}/employer.json`, JSON.stringify({ verdict: 'employer_url', employerUrl: EMP }));
  await end(w, check);
  return { w, id, job: () => w.store.get(id), count: (k) => w.list.filter((r) => r.kind === k).length };
}
async function end(w, run, status = 'done', extra = {}) { Object.assign(w.list.find((r) => r.id === run.id), { status, hasProposal: status === 'done', ...extra }); w.oc.onSettled({ ...w.list.find((r) => r.id === run.id) }); for (let i = 0; i < 6; i += 1) { await settled(); await new Promise((r) => { setTimeout(r, 5); }); } }

test('the letter starts with the CV; finished first, it waits and is then used without a second run', async () => {
  const { w, job, count } = await atCv();
  assert.deepEqual([count('pdf'), count('cover')], [1, 1]);
  const cover = w.find('cover');
  assert.equal(cover.params.report, '219');
  await end(w, cover);
  assert.equal(job().current, 'cv');
  assert.equal(job().steps.cover?.status ?? 'pending', 'pending');
  assert.deepEqual(w.claims, []);
  await end(w, w.find('pdf'));
  assert.deepEqual(w.claims, [w.find('pdf').id, cover.id]); // the CV is saved first
  assert.equal(count('cover'), 1);
  assert.equal(job().current, 'read');
  assert.equal(job().ahead, null);
});

test('the CV finished first: the step follows the letter that is still being written', async () => {
  const { w, job, count } = await atCv();
  await end(w, w.find('pdf'));
  assert.deepEqual([job().current, job().steps.cover.status, job().steps.cover.runId, count('cover')], ['cover', 'running', w.find('cover').id, 1]);
  await end(w, w.find('cover'));
  assert.equal(job().current, 'read');
});

test('a letter that failed stops at its own step with the reason; a retry writes a new one', async () => {
  const { w, id, job, count } = await atCv();
  await end(w, w.find('cover'), 'failed', { error: 'No luck.' });
  assert.equal(job().status, 'running'); // the CV goes on
  await end(w, w.find('pdf'));
  assert.deepEqual([job().status, job().stopStep, job().steps.cover.error, job().steps.cvSave.status], ['stopped', 'cover', 'No luck.', 'done']);
  await w.oc.retry(id, 'cover').done;
  assert.deepEqual([count('cover'), count('pdf'), job().steps.cover.status], [2, 1, 'running']);
});

test('a CV that failed: its retry keeps the written letter', async () => {
  const { w, id, job, count } = await atCv();
  await end(w, w.find('cover'));
  await end(w, w.find('pdf'), 'failed', { error: 'No CV.' });
  assert.equal(job().stopStep, 'cv');
  await w.oc.retry(id, 'cv').done;
  await end(w, w.find('pdf'));
  assert.deepEqual([count('pdf'), count('cover'), job().current], [2, 1, 'read']);
});

test('Stop ends both, also a letter that only waits in the line; a retry then writes a new letter', async () => {
  const { w, id, count } = await atCv();
  const cover = w.find('cover');
  w.list.find((r) => r.id === cover.id).status = 'queued';
  const asked = [];
  w.runs.cancel = (runId) => { asked.push(runId); const r = w.list.find((x) => x.id === runId); r.status = 'cancelled'; return { ok: true }; };
  await w.oc.stop(id).done;
  assert.ok(asked.includes(cover.id) && asked.includes(w.find('pdf').id));
  await w.oc.retry(id, 'cv').done;
  assert.deepEqual([count('pdf'), count('cover')], [2, 2]);
});

test('the app restarted while both ran: the interrupted letter is not used again, a retry of the CV writes a new one', async () => {
  const { w, id, job, count } = await atCv();
  w.list.find((r) => r.id === w.find('cover').id).status = 'interrupted';
  await end(w, w.find('pdf'), 'interrupted', {});
  assert.equal(job().status, 'stopped');
  await w.oc.retry(id, 'cv').done;
  assert.deepEqual([count('pdf'), count('cover')], [2, 2]);
});
