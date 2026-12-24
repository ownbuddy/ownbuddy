// Is this course worth it? The training-check run kind and its card. Temp folders and made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles } from './helpers.mjs';
import { runKind, parseTraining } from '../src/run/run-kinds/training-check.mjs';
import { trainingCard } from '../src/pages/career-training.mjs';

const TRACKER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Acme | Backend Engineer | 4.4/5 | Applied | | | |\n| 2 | 2026-12-02 | Orbit | Data Engineer | 2.1/5 | Applied | | | |\n';
const ANSWER = 'Looked it up.\n<<training:json>> {"course":"AWS Developer Associate","verdict":"timebox","summary":"Useful for backend roles.","aspects":{"goal":"Fits backend roles.","recruiters":"Known name.","time":"6 weeks, 5 hours a week.","instead":"Build a small project.","risks":"None found.","shows":"A certificate."},"weeks":4,"plan":["Week 1: IAM and Lambda","Week 2: DynamoDB"],"instead":""}';
const s = (h) => (typeof h === 'string' ? h : h.__html);

test('build sends only the course, the best roles and the skill names, on the web scope', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'career/data/applications.md': TRACKER });
    const b = runKind.build({ course: 'AWS Developer Associate', gaps: ['Kafka', 'Terraform'] }, { dataDir: t.dataDir });
    assert.equal(b.scope, 'networkReadOnly');
    assert.match(b.prompt, /"AWS Developer Associate"/); assert.match(b.prompt, /\["Backend Engineer"\]/); assert.match(b.prompt, /\["Kafka","Terraform"\]/);
    assert.doesNotMatch(b.prompt, /Acme|Orbit|Data Engineer/); // no company names, no weak matches
    assert.match(b.sends, /No file is read/);
    assert.match(runKind.build({ course: '  ' }, { dataDir: t.dataDir }).error, /course name/);
  } finally { t.cleanup(); }
});

test('parseTraining reads the verdict and refuses an unclear answer', () => {
  const r = parseTraining(ANSWER);
  assert.equal(r.verdict, 'timebox'); assert.equal(r.weeks, 4); assert.equal(r.plan.length, 2); assert.equal(r.aspects.time, '6 weeks, 5 hours a week.');
  assert.match(parseTraining('<<training:json>> {"verdict":"maybe"}').error, /clear verdict/);
  assert.match(parseTraining('<<training:error>>').error, /could not find/);
  assert.match(runKind.finalize({ text: ANSWER }).message ?? '', /Worth it with a time limit|Open it/);
});

test('the card shows the form, then the answer of a finished check', () => {
  const ID = '20261220-090000-abcdef12';
  const runs = { list: () => [{ id: ID, kind: 'training-check', status: 'done', label: 'Is this course worth it? · AWS' }], get: () => ({ id: ID, kind: 'training-check', status: 'done' }),
    readFile: () => JSON.stringify(parseTraining(ANSWER)) };
  const ctx = { csrf: 'x', runs, query: new URLSearchParams(`training=${ID}`) };
  const h = s(trainingCard(ctx, ['Kafka']));
  assert.match(h, /Is this course worth it\?/); assert.match(h, /name="kind" value="training-check"/); assert.match(h, /name="gaps" value="Kafka"/);
  assert.match(h, /Worth it with a time limit, at most 4 weeks/); assert.match(h, /What recruiters think/); assert.match(h, /Week 1: IAM and Lambda/);
  assert.doesNotMatch(h, /Better instead/);
  assert.match(s(trainingCard({ ...ctx, runs: { ...runs, get: () => ({ kind: 'training-check', status: 'running' }) } })), /Claude is looking the course up/);
});
