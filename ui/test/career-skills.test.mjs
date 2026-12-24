// Tell Claude about your skills: the page and its action. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { render, toldSkills } from '../src/pages/career-skills.mjs';
import { actions } from '../src/actions/skills.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { createState } from '../src/state.mjs';

const F = (o) => { const f = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of [].concat(v)) f.append(k, x); return f; };

test('toldSkills reads the saved answers from the profile notes; the page lists them', async () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/modes/_profile.md': '# Profile\n- Skill I told Claude: Kafka: I have worked with it. Two years at Acme.\n- Skill I told Claude: Go: I know it a little.\nOther line\n' });
    assert.deepEqual(toldSkills(t.dataDir).map((s) => [s.skill, s.said, s.note]), [['Kafka', 'I have worked with it', 'Two years at Acme'], ['Go', 'I know it a little', '']]);
    const h = (await render({ dataDir: t.dataDir, rootDir: t.rootDir, csrf: 'x', query: new URLSearchParams('saved=2') })).body ?? '';
    const page = String(h.__html ?? h);
    assert.match(page, /Tell Claude about your skills/);
    assert.match(page, /<strong>Kafka<\/strong>: I have worked with it/);
    assert.match(page, /Saved 2 answers/);
    assert.match(page, /href="\/career\/settings#profile-claude"/);
  } finally { t.cleanup(); }
});

test('skills-answer: only real answers become facts, written through memory-add; then back to the page', async () => {
  assert.ok(DEFINITIONS['skills-answer']);
  assert.equal(actions['skills-answer'].direct, true);
  const v = actions['skills-answer'].validate(F({ q: ['s0', 's1', 's2', 'bad'], 'skill:s0': 'Kafka', 'level:s0': 'yes', 'note:s0': 'Two years', 'skill:s1': 'Rust', 'level:s1': 'no', 'skill:s2': 'Go' }));
  assert.deepEqual(v.args.facts, ['Skill I told Claude: Kafka: I have worked with it. Two years.']);
  assert.match(actions['skills-answer'].validate(F({ q: 's0', 'skill:s0': 'Rust', 'level:s0': 'no' })).error, /at least one skill/);
  const t = makeTemp();
  try {
    const calls = [];
    const ctx = { dataDir: t.dataDir, rootDir: t.rootDir, state: createState(join(t.dataDir, 'ui-state')), writeSequence: async (steps) => { calls.push(steps); return { ok: true, changed: ['x'] }; } };
    const r = await actions['skills-answer'].runDirect(v.args, ctx);
    assert.equal(r.redirect, '/career/skills?saved=1');
    assert.deepEqual(calls[0].map((s) => s.kind), ['memoryAdd']);
  } finally { t.cleanup(); }
});
