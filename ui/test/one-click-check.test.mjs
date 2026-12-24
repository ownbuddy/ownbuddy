// One click apply, fix round 1: the check step, approve, the fill result and the answers merge. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, settled, DRAFT } from './one-click-world.mjs';
import { mergeAnswers, fillOutcome } from '../src/run/one-click-check.mjs';

const toCheck = async (t, o) => { const id = t.seed(o); await t.oc.retry(id, 'answers').done; return id; };
const putAnswers = (t, obj) => writeFileSync(join(t.stateDir, 'apply-answers-n214.json'), JSON.stringify(obj));

test('after the answers the job waits at the check; nothing is typed, no fill run exists', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { 'Full name': 'Alex Example', City: 'Berlin' } });
  const job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'check');
  assert.equal(job.steps.check.status, 'waiting');
  assert.equal(t.find('apply-drive'), undefined);
  assert.deepEqual(Object.keys(job.check).sort(), ['answers', 'coverName', 'coverRun', 'coverSkipped', 'cvName', 'hash', 'host', 'letterPlace', 'newHost', 'note', 'open', 'total']);
  assert.equal(job.check.host, 'jobs.example.com');
  assert.equal(job.check.newHost, false);
  assert.equal(typeof job.check.coverRun, 'string'); // a run id (or '' without a letter), never true or false: the page reads the letter from that run
  assert.deepEqual(job.check.answers.map((a) => [a.label, a.flagged]), [['Full name', false], ['City', false]]);
  assert.equal(t.oc.active().id, id);
  assert.equal(t.oc.start({ url: 'https://example.com/jobs/2' }).ok, false);
});

test('a form on another host than the confirmed one is marked newHost; an unconfirmed approve is refused', async () => {
  const t = world();
  const id = t.seed({ patch: { confirmedHost: 'other.example.com' } });
  await t.oc.retry(id, 'answers').done;
  assert.equal(t.oc.get(id).check.newHost, true);
  assert.equal(t.oc.get(id).check.host, 'jobs.example.com');
  const t2 = world();
  const id2 = t2.seed();
  assert.equal(t2.oc.approve(id2, t2.oc.checkView(id2)?.hash).ok, false); // stopped, not at the check
  assert.equal(t2.find('apply-drive'), undefined);
});

test('approve picks up the founder edits, leaves out unedited flagged answers, and passes --expect-host', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { 'Full name': 'Alex Example', City: 'Berlin', Why: 'x'.repeat(50) }, review: { Why: 'much longer than this field needs' } });
  let job = t.oc.get(id);
  assert.equal(job.check.answers.find((a) => a.label === 'Why').flagged, true);
  assert.match(job.check.answers.find((a) => a.label === 'Why').reason, /much longer/);
  assert.deepEqual(t.answersFile(), { 'Full name': 'Alex Example', City: 'Berlin' }); // the flagged one is not in the file
  putAnswers(t, { ...t.answersFile(), City: 'Hamburg' }); // an edit in the form helper
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  assert.deepEqual(t.answersFile(), { 'Full name': 'Alex Example', City: 'Hamburg' });
  const fill = t.find('apply-drive');
  assert.equal(fill.params.expectHost, 'jobs.example.com');
  assert.equal(fill.params.noCover, undefined);
  job = t.oc.get(id);
  assert.equal(job.status, 'running');
  assert.equal(job.steps.check.status, 'done');
  assert.equal(job.steps.fill.runId, fill.id);
});

test('a flagged answer that the founder edited is used', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { Why: 'x'.repeat(50) }, review: { Why: 'too long' } });
  putAnswers(t, { Why: 'My own words' });
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  assert.deepEqual(t.answersFile(), { Why: 'My own words' });
});

test('L2: a skipped cover letter is passed on as noCover', async () => {
  const t = world();
  const id = t.seed({ steps: { cover: { status: 'skipped', message: 'The employer is not named' } } });
  await t.oc.retry(id, 'answers').done;
  assert.equal(t.oc.get(id).check.coverSkipped, 'The employer is not named');
  assert.equal(t.oc.get(id).check.coverName, '');
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  assert.equal(t.find('apply-drive').params.noCover, '1');
});

test('M9: a new draft replaces the drafted answers only; the founder edits win', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { A: 'draft a', B: 'draft b', C: 'draft c' } });
  putAnswers(t, { ...t.answersFile(), B: 'my b', Mine: 'mine' });
  t.files.set(`${DRAFT}/answers.json`, JSON.stringify({ A: 'new a', B: 'new b' })); // the draft is run again
  t.store.update(id, { status: 'stopped', steps: { answers: { status: 'stopped' } } });
  await t.oc.retry(id, 'answers').done;
  assert.deepEqual(t.answersFile(), { A: 'new a', B: 'my b', Mine: 'mine' });
  assert.deepEqual(Object.keys(t.oc.get(id).drafted).sort(), ['A', 'B']);
  assert.deepEqual(mergeAnswers({ draft: { drafted: { A: 'x' }, review: {} }, previous: {}, file: { A: 'mine' } }).file, { A: 'mine' });
});

test('login window: the answers file is written only on approve, and the open window then fills', async () => {
  const t = world();
  t.add('apply-drive', { loginWait: '1' }, 'running');
  const win = t.list.at(-1);
  const id = t.seed({ patch: { viaLogin: true, loginRun: win.id }, steps: { fill: { status: 'running', runId: win.id } } });
  await t.oc.retry(id, 'answers').done;
  assert.equal(t.oc.get(id).ask, 'check');
  assert.equal(t.oc.get(id).steps.fill.status, 'running'); // the window stays
  assert.equal(t.answersFile(), null);
  const approvedFile = join(t.stateDir, 'runs', win.id, 'approved.json');
  assert.equal(existsSync(approvedFile), false); // nothing the window could type yet
  putAnswers(t, { 'Full name': 'Saved in the form helper page' }); // the real form helper page saves an answer meanwhile
  assert.equal(existsSync(approvedFile), false); // that is no approval
  const before = t.list.length;
  const cvFile = join(t.dataDir, 'career', 'output', 'cv-219-example.pdf');
  writeFileSync(cvFile, '%PDF-1.4');
  writeFileSync(join(t.dataDir, 'career', 'output', 'cover-219-example.pdf'), '%PDF-1.4');
  await t.oc.retry(id, 'answers').done; // the check is built again with the files that exist now
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const ap = JSON.parse(readFileSync(approvedFile, 'utf8'));
  assert.deepEqual(ap.answers, { 'Full name': 'Saved in the form helper page' });
  assert.equal(ap.host, 'jobs.example.com');
  assert.match(ap.cv, /career\/output\/cv-219-example\.pdf$/);
  assert.match(ap.cover, /cover-219-example\.pdf$/);
  assert.equal(t.list.length, before); // no new run: the open window fills
  assert.equal(t.oc.get(id).status, 'running');
  assert.equal(t.oc.get(id).steps.check.status, 'done');
});

test('login window with a skipped letter: approved.json names no cover even when an old cover PDF exists', async () => {
  const t = world();
  t.add('apply-drive', { loginWait: '1' }, 'running');
  const win = t.list.at(-1);
  writeFileSync(join(t.dataDir, 'career', 'output', 'cover-219-old.pdf'), '%PDF-1.4');
  const id = t.seed({ patch: { viaLogin: true, loginRun: win.id }, steps: { cover: { status: 'skipped', message: 'none' }, fill: { status: 'running', runId: win.id } } });
  await t.oc.retry(id, 'answers').done;
  assert.equal(t.oc.checkView(id).coverName, '');
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  assert.equal(JSON.parse(readFileSync(join(t.stateDir, 'runs', win.id, 'approved.json'), 'utf8')).cover, '');
});

test('the run that starts at approve names the files shown; a file that appears after the view refuses the approve', async () => {
  const t = world();
  const out = join(t.dataDir, 'career', 'output');
  writeFileSync(join(out, 'cv-219-a.pdf'), '%PDF-1.4');
  const id = await toCheck(t);
  const view = t.oc.checkView(id);
  assert.equal(view.cvName, 'cv-219-a.pdf');
  assert.equal(view.coverName, '');
  writeFileSync(join(out, 'cover-219-new.pdf'), '%PDF-1.4'); // a letter appears after the page was shown
  assert.equal(t.oc.approve(id, view.hash).changed, true);
  assert.equal(t.find('apply-drive'), undefined);
  await t.oc.approve(id, t.oc.checkView(id).hash).done;
  const run = t.find('apply-drive');
  assert.equal(run.params.cvName, 'cv-219-a.pdf');
  assert.equal(run.params.coverName, 'cover-219-new.pdf');
});

test('login window gone while the check waited: approve restarts the login and writes no file', async () => {
  const t = world();
  t.add('apply-drive', { loginWait: '1' }, 'running');
  const win = t.list.at(-1);
  const id = t.seed({ patch: { viaLogin: true, loginRun: win.id }, steps: { fill: { status: 'running', runId: win.id } } });
  await t.oc.retry(id, 'answers').done;
  win.params.oneClick = id;
  win.status = 'failed'; win.error = 'window closed';
  await t.oc.onSettled({ ...win }); await settled();
  let job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.loginRun, null);
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const again = t.find('apply-drive');
  assert.notEqual(again.id, win.id);
  assert.equal(again.params.loginWait, '1');
  assert.equal(t.answersFile(), null);
  job = t.oc.get(id);
  assert.equal(job.loginRun, again.id);
  assert.equal(job.steps.draft.status, 'pending');
});

test('M1: filled only when the result says ok and at least one field was filled', async () => {
  for (const [result, filled] of [[{ ok: true, filledCount: 3 }, true], [{ ok: true, steps: [{ filled: 1 }, { filled: ['a', 'b'] }] }, true], [{ ok: true, filledCount: 0 }, false], [{ ok: true, steps: [{ filled: 0 }] }, false], [{ ok: false, error: 'HTTP 403', filledCount: 2 }, false], [{}, false]]) {
    const t = world();
    const id = await toCheck(t);
    await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
    const fill = t.find('apply-drive');
    t.files.set(`${fill.id}/result.json`, JSON.stringify(result));
    t.oc.tick(); await settled();
    const job = t.oc.get(id);
    assert.equal(job.status, filled ? 'filled' : 'stopped', JSON.stringify(result));
    if (!filled) { assert.equal(job.steps.fill.status, 'stopped'); assert.ok(job.steps.fill.error); }
    assert.equal(fillOutcome({ readFile: () => JSON.stringify(result) }, 'x').kind === 'filled', filled);
  }
  const t = world();
  const id = await toCheck(t);
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const fill = t.find('apply-drive');
  t.files.set(`${fill.id}/result.json`, JSON.stringify({ ok: false, error: 'HTTP 403' }));
  t.oc.tick(); await settled();
  Object.assign(fill, { status: 'failed', error: 'HTTP 403' });
  await t.oc.onSettled({ ...fill }); await settled();
  assert.equal(t.oc.get(id).status, 'stopped');
  assert.equal(t.oc.get(id).steps.fill.error, 'HTTP 403');
  assert.equal(t.oc.retry(id, 'fill').ok, true); // back to the check, not a direct fill
  await settled();
  assert.equal(t.oc.get(id).ask, 'check');
});

test('a run that ends without any result file does not count as filled', async () => {
  const t = world();
  const id = await toCheck(t);
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const fill = t.find('apply-drive');
  fill.status = 'done';
  await t.oc.onSettled({ ...fill }); await settled();
  assert.equal(t.oc.get(id).status, 'stopped');
});

test('a host changed result goes back to the check with the new host, and the window is closed', async () => {
  const t = world();
  const id = await toCheck(t);
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  const fill = t.find('apply-drive');
  t.files.set(`${fill.id}/result.json`, JSON.stringify({ ok: false, hostChanged: true, host: 'Login.Other.example.com' }));
  t.oc.tick(); await settled();
  let job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'check');
  assert.equal(job.check.host, 'login.other.example.com');
  assert.equal(job.check.newHost, true);
  assert.ok(t.runs.cancelled.includes(fill.id));
  assert.equal(t.find('apply-drive').id, fill.id); // nothing started again
  await t.oc.approve(id, t.oc.checkView(id)?.hash).done;
  assert.equal(t.find('apply-drive').params.expectHost, 'login.other.example.com');
  job = t.oc.get(id);
  assert.equal(job.status, 'running');
});

test('M6: approve is refused while a form window is open', async () => {
  const t = world();
  const id = await toCheck(t);
  t.add('apply-drive', {}, 'running');
  t.store.update(id, { steps: { fill: { status: 'running', runId: t.list.at(-1).id } } });
  assert.match(t.oc.approve(id, t.oc.checkView(id)?.hash).error, /window is still open/);
  assert.equal(t.find('apply-drive').id, t.list.at(-1).id);
});

test('stop at the check is recorded; approve after it starts nothing', async () => {
  const t = world();
  const id = await toCheck(t);
  t.oc.stop(id);
  assert.equal(t.oc.get(id).status, 'stopped');
  assert.equal(t.oc.get(id).steps.check.status, 'stopped');
  assert.equal(t.oc.approve(id, t.oc.checkView(id)?.hash).ok, false);
  assert.equal(t.find('apply-drive'), undefined);
  assert.ok(existsSync(join(t.stateDir, 'apply-answers-n214.json')));
  assert.equal(readFileSync(join(t.stateDir, 'apply-answers-n214.json'), 'utf8').includes('Alex'), true);
});

test('the check view shows long answers whole and every entry, however many; the job file keeps a short preview', async () => {
  const t = world();
  const answers = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`Question number ${i} ${'q'.repeat(150)}`, `Answer ${i} ${'a'.repeat(i === 3 ? 1500 : 10)}`]));
  const id = await toCheck(t, { answers });
  const view = t.oc.checkView(id);
  assert.equal(view.answers.length, 100);
  assert.equal(view.total, 100);
  assert.equal(view.answers[3].value, answers[view.answers[3].label]); // not cut at 240
  assert.equal(view.answers[3].label.length > 120, true); // labels whole too
  const job = t.oc.get(id);
  assert.equal(job.check.answers.length, 80);
  assert.equal(job.check.total, 100);
  assert.equal(job.check.hash, view.hash);
  assert.equal(t.oc.checkView('20261213-000000-ffffffff'), null);
});

test('a draft with more answers than can be checked stops with a plain reason, nothing is hidden', async () => {
  const t = world();
  const answers = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`Q${i}`, 'x']));
  const id = t.seed({ answers });
  await t.oc.retry(id, 'answers').done;
  const job = t.oc.get(id);
  assert.equal(job.status, 'stopped');
  assert.match(job.steps.answers.error, /more than 120 answers/);
  assert.equal(t.answersFile(), null);
});

test('approve needs the hash of what was shown: an edit after the view is refused once, then accepted', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { 'Full name': 'Alex Example', City: 'Berlin' } });
  const seen = t.oc.checkView(id).hash;
  assert.equal(t.oc.approve(id).ok, false); // no hash at all
  putAnswers(t, { ...t.answersFile(), City: 'Hamburg' }); // edited in another tab after the page was shown
  const refused = t.oc.approve(id, seen);
  assert.equal(refused.ok, false);
  assert.equal(refused.changed, true);
  assert.equal(t.find('apply-drive'), undefined); // nothing was filled
  let job = t.oc.get(id);
  assert.equal(job.status, 'waiting');
  assert.equal(job.ask, 'check');
  assert.match(job.check.note, /changed after you looked/);
  assert.equal(job.check.answers.find((a) => a.label === 'City').value, 'Hamburg');
  const fresh = t.oc.checkView(id);
  assert.notEqual(fresh.hash, seen);
  assert.equal(t.oc.approve(id, fresh.hash).ok, true);
  await settled();
  assert.equal(t.find('apply-drive').params.n, '214');
  assert.deepEqual(t.answersFile(), { 'Full name': 'Alex Example', City: 'Hamburg' });
  job = t.oc.get(id);
  assert.equal(job.status, 'running');
  assert.equal(t.oc.checkView(id), null);
});

test('a new draft after the view also changes the hash', async () => {
  const t = world();
  const id = await toCheck(t, { answers: { A: 'one' } });
  const seen = t.oc.checkView(id).hash;
  t.files.set(`${DRAFT}/answers.json`, JSON.stringify({ A: 'two' }));
  assert.equal(t.oc.approve(id, seen).changed, true);
  assert.equal(t.find('apply-drive'), undefined);
});
