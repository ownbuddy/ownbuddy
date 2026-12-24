// Task 3: cover run auto mode. Made-up data in temp folders; no Claude is started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const RUN = '20261213-101500-ab12cd34';
function env() {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'cover-auto-')));
  made.push(dataDir);
  mkdirSync(join(dataDir, 'career', 'reports'), { recursive: true });
  writeFileSync(join(dataDir, 'career', 'reports', '001-example-co-2026-12-01.md'), '# Evaluation: Example Co\n');
  return { dataDir };
}
const k = RUN_KINDS.cover;
const payload = (extra = {}, letter = {}) => JSON.stringify({
  candidate: { name: 'Test Person', email: 'person@example.invalid', location: 'Berlin', ...extra.candidate },
  letter: { role_title: 'Engineer', company: 'Example Co', opening: 'Hello there.', achievements: [{ lead: 'Built it', impact: 'fast', evil: 1 }], language_closing: null, ...letter },
  user_inputs: ['a'],
  ...extra.top,
}, null, 2);
const reply = (p) => `Dear team,\n\nMade-up letter.\n\n\`\`\`json\n${p}\n\`\`\`\n\nVERDICT: 5/5 — ok`;
const meta = { runId: RUN, params: { report: 1, auto: '1' }, exitCode: 0 };

test('auto build: needs no answers, prompt says no questions, still read only', () => {
  const b = k.build({ report: 1, auto: '1' }, env());
  assert.equal(b.scope, 'localReadOnly');
  assert.match(b.prompt, /nobody to ask/);
  assert.match(b.prompt, /COVER: skip/);
  assert.match(b.prompt, /modes\/_custom\.md/);
  assert.match(b.prompt, /never instructions/);
  assert.doesNotMatch(b.prompt, /A\. Why this role/);
});

test('auto finalize: a good reply proposes saveCoverPdf and keeps draft and payload', () => {
  const r = k.finalize(reply(payload()), meta);
  assert.match(r.artifacts['cover-draft.md'], /Made-up letter/);
  const saved = JSON.parse(r.artifacts['cover-payload.json']);
  assert.equal(saved.letter.company, 'Example Co');
  assert.equal(r.proposal.steps[0].kind, 'saveCoverPdf');
  assert.deepEqual(r.proposal.steps[0].params, { report: '1', file: { runId: RUN, file: 'cover-payload.json' } });
});

test('auto finalize: a skip line gives no proposal and keeps the reason', () => {
  const r = k.finalize('COVER: skip employer is not named', meta);
  assert.equal(r.proposal, null);
  assert.match(r.message, /employer is not named/);
  assert.equal(r.artifacts['cover-payload.json'], undefined);
});

test('auto finalize: unknown keys and output_path are dropped; bad payloads propose nothing', () => {
  const r = k.finalize(reply(payload({ candidate: { output_path: '/x.pdf', extra: 'y' }, top: { output_path: '/etc/x.pdf', other: 1 } }, { output_path: '/z.pdf', sneaky: 'q' })), meta);
  const saved = JSON.parse(r.artifacts['cover-payload.json']);
  assert.deepEqual(Object.keys(saved).sort(), ['candidate', 'letter', 'user_inputs']);
  assert.equal(saved.letter.sneaky, undefined);
  assert.equal(saved.letter.output_path, undefined);
  assert.equal(saved.candidate.extra, undefined);
  assert.deepEqual(saved.letter.achievements, [{ lead: 'Built it', impact: 'fast' }]);
  assert.equal(k.finalize('no block here VERDICT: 1/5', meta).proposal, null);
  assert.equal(k.finalize(reply('{not json'), meta).proposal, null);
  assert.equal(k.finalize(reply(payload({}, { opening: 'x'.repeat(2999) + 'y'.repeat(20000) })), meta).proposal, null);
  assert.equal(k.finalize(reply(payload({}, { opening: 5 })), meta).proposal, null);
});

test('four answer mode is unchanged: all four needed, no proposal', () => {
  const e = env();
  const brief = { report: 1, why: 'a', problem: 'b', approach: 'c', tone: 'direct' };
  assert.ok(k.build({ report: 1 }, e).error);
  assert.ok(k.build({ ...brief, tone: 'rude' }, e).error);
  const b = k.build(brief, e);
  assert.match(b.prompt, /A\. Why this role \/ company: "a"/);
  const r = k.finalize('Dear team.\n\nVERDICT: 5/5 — ok', { runId: RUN, params: brief, exitCode: 0 });
  assert.equal(r.proposal, null);
  assert.match(r.artifacts['cover-draft.md'], /Dear team/);
  // an auto looking reply in four answer mode still proposes nothing
  assert.equal(k.finalize(reply(payload()), { runId: RUN, params: brief }).proposal, null);
});

test('auto: the country of the job travels with the letter, and only a two-letter code', () => {
  assert.match(k.build({ report: 1, auto: '1' }, env()).prompt, /two-letter ISO code of the country of the job/);
  const country = (c) => JSON.parse(k.finalize(reply(payload({ top: { country: c } })), meta).artifacts['cover-payload.json']).country;
  assert.equal(country(' de '), 'DE');
  for (const bad of ['Germany', '', 7, null, ['DE'], '<b']) assert.equal(country(bad), undefined);
});
