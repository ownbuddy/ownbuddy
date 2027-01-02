// Paste many jobs: the actions, with fake lists and a fake Apply for me. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { actions, NONE } from '../src/actions/paste-jobs.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { createState } from '../src/state.mjs';

const ID = '20261219-120000-abcdef00';
const F = (o) => { const f = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of [].concat(v)) f.append(k, x); return f; };
const PAGE = 'Data Engineer (Verified job)Data Engineer\nLumen Data\nBerlin\nSaved\nBackend EngineerBackend Engineer\nNorthwind Labs\nBerlin\n';
function setup() {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/data/applications.md': '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Northwind Labs | Backend Engineer | 4.1/5 | Applied | | | |\n' });
  const calls = [];
  const rec = (name, out = { ok: true }) => (...a) => { calls.push([name, ...a]); return out; };
  const paste = {
    run: { create: (l) => { calls.push(['create', l]); return { id: ID }; }, get: () => ({ id: ID, items: [{ i: 0, company: 'Lumen Data', title: 'Data Engineer', score: 'done', value: 4.4 }] }), setLink: rec('setLink') },
    apply: { start: rec('start'), move: rec('move'), pause: rec('pause'), resume: rec('resume'), stopAfter: rec('stop') },
    answerGaps: rec('gaps'),
  };
  const ctx = { dataDir: t.dataDir, rootDir: t.rootDir, runs: { list: () => [] }, paste, state: createState(join(t.dataDir, 'ui-state')) };
  return { t, ctx, calls };
}

test('the paste actions are registered; reading and applying have a confirm page, the rest are direct', () => {
  for (const k of ['paste-jobs', 'paste-apply', 'paste-link', 'paste-gaps', 'paste-move', 'paste-pause', 'paste-resume', 'paste-stop']) assert.ok(DEFINITIONS[k], k);
  assert.equal(actions['paste-jobs'].direct, undefined);
  assert.equal(actions['paste-apply'].direct, undefined);
  for (const k of ['link', 'gaps', 'move', 'pause', 'resume', 'stop']) assert.equal(actions[`paste-${k}`].direct, true);
});

test('paste-jobs: no jobs is a plain sentence; one link goes on to Apply for me', () => {
  const { t, ctx } = setup();
  try {
    assert.equal(actions['paste-jobs'].validate(F({ text: 'hello' }), ctx).error, NONE);
    const one = actions['paste-jobs'].validate(F({ text: 'https://jobs.example.com/apply/1' }), ctx);
    assert.deepEqual(one.args, { url: 'https://jobs.example.com/apply/1', company: '', title: '' });
    const p = actions['paste-jobs'].plan(one.args, ctx);
    assert.match(p.sentence, /^Apply for me/);
  } finally { t.cleanup(); }
});

test('paste-jobs: many jobs show counts, what is already had, what Claude reads and the cost, then create the list', async () => {
  const { t, ctx, calls } = setup();
  try {
    const v = actions['paste-jobs'].validate(F({ text: PAGE }), ctx);
    assert.equal(v.args.many.jobs.length, 2);
    assert.equal(v.args.have, 1);
    const p = actions['paste-jobs'].plan(v.args, ctx);
    const text = p.rows.join('\n');
    assert.match(text, /Found 2 jobs/);
    assert.match(text, /1 you already have/);
    assert.match(text, /sent to Anthropic/);
    assert.match(text, /Estimated cost/);
    assert.match(text, /Nothing is saved to your tracker/);
    const r = await actions['paste-jobs'].confirmed({ ...p, args: v.args }, ctx);
    assert.equal(r.redirect, `/career/paste/${ID}`);
    assert.equal(calls[0][0], 'create');
  } finally { t.cleanup(); }
});

test('paste-jobs: more than 50 jobs send the rest to the Inbox through the inbox-add write', async () => {
  const { t, ctx } = setup();
  try {
    const text = Array.from({ length: 53 }, (_, i) => `Engineer ${i}, Company ${i}, Berlin`).join('\n');
    const v = actions['paste-jobs'].validate(F({ text }), ctx);
    assert.equal(v.args.many.extra.length, 3);
    assert.match(actions['paste-jobs'].plan(v.args, ctx).rows[0], /other 3 are added to your Inbox/);
    let steps = null;
    ctx.writeSequence = async (s) => { steps = s; return { ok: true }; };
    await actions['paste-jobs'].confirmed({ args: v.args }, ctx);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].kind, 'inboxAdd');
  } finally { t.cleanup(); }
});

test('paste-apply: ticked jobs and the person\'s words; the direct actions check their input', async () => {
  const { t, ctx, calls } = setup();
  try {
    assert.ok(actions['paste-apply'].validate(F({ id: ID }), ctx).error);
    const v = actions['paste-apply'].validate(F({ id: ID, pick: ['0', 'x'], words: 'Lumen Data first' }), ctx);
    assert.deepEqual(v.args, { id: ID, picked: [0], words: 'Lumen Data first' });
    assert.match(actions['paste-apply'].plan(v.args, ctx).rows.join('\n'), /never clicks Submit/);
    actions['paste-apply'].confirmed({ args: v.args }, ctx);
    assert.deepEqual(calls.at(-1), ['start', ID, [0], 'Lumen Data first']);
    assert.ok(actions['paste-link'].validate(F({ id: ID, i: '0', url: 'http://x.example' }), ctx).error);
    assert.ok(actions['paste-move'].validate(F({ id: ID, i: '0', dir: 'left' }), ctx).error);
    const g = actions['paste-gaps'].validate(F({ id: ID, i: '1', q: 'python and django', 'level:python and django': 'little', 'note:python and django': 'side project', more: 'React too', save: '1' }), ctx);
    assert.deepEqual(g.args.answers, { 'python and django': { level: 'little', note: 'side project' }, _more: { level: 'yes', note: 'React too' } });
    assert.equal(g.args.save, true);
    const r = await actions['paste-pause'].runDirect({ id: ID }, ctx);
    assert.equal(r.redirect, `/career/paste/${ID}`);
  } finally { t.cleanup(); }
});

test('paste-jobs: an email from an employer is matched to its row and offers the new status, with undo', () => {
  const { t, ctx } = setup();
  try {
    const mail = 'From: Jana <jana@northwindlabs.com>\nSubject: Your application, Backend Engineer\n\nDear Alex,\nunfortunately we have decided not to move forward with your application for the Backend Engineer role.';
    const v = actions['paste-jobs'].validate(F({ text: mail }), ctx);
    assert.equal(v.error, undefined, v.error);
    assert.equal(v.args.reply.to, 'Rejected');
    assert.equal(JSON.stringify(v.args).includes('unfortunately we have decided'), false); // the email text is not kept
    const p = actions['paste-jobs'].plan(v.args, ctx);
    assert.equal(p.generic, true);
    assert.match(p.sentence, /a rejection from Northwind Labs\. Set application 1, Northwind Labs, from Applied to Rejected\./);
    assert.deepEqual(p.steps.map((s) => [s.kind, s.params.row, s.params.status, s.params.expect]), [['setStatus', 1, 'Rejected', 'Applied']]);
    assert.equal(p.undo.action, 'status-undo');
    assert.equal(p.back, '/career/applications/1');
    // An automatic receipt changes nothing; an email about no known job says so.
    const auto = actions['paste-jobs'].validate(F({ text: 'From: jobs@northwindlabs.com\nSubject: Application received\n\nHi Alex, thank you for applying to Northwind Labs for the Backend Engineer position. We have received your application.' }), ctx);
    assert.match(auto.error, /automatic receipt for Northwind Labs\. Nothing changes: the job stays Applied\./);
    const none = actions['paste-jobs'].validate(F({ text: 'From: hr@othercorp.example\n\nDear Alex, we would like to invite you to an interview for the Designer role.' }), ctx);
    assert.match(none.error, /could not tell which job/);
  } finally { t.cleanup(); }
});

test('paste-jobs: an empty box says what to paste (QA bug)', () => {
  const { t, ctx } = setup();
  try { assert.match(actions['paste-jobs'].validate(F({ text: '   ' }), ctx).error, /The box is empty\. Paste a job link, a list of jobs, or an email from an employer\./); } finally { t.cleanup(); }
});

test('paste-jobs: nothing new in the paste is said at once, with nothing to approve', () => {
  const { t, ctx } = setup();
  try {
    writeFiles(t.dataDir, { 'career/data/applications.md': '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Northwind Labs | Backend Engineer | 4.1/5 | Applied | | | |\n| 2 | 2026-12-01 | Lumen Data | Data Engineer | 4.1/5 | Applied | | | |\n' });
    const v = actions['paste-jobs'].validate(F({ text: PAGE }), ctx);
    assert.match(v.error ?? '', /already have/);
  } finally { t.cleanup(); }
});
