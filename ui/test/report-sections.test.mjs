// Report sections parser: made-up reports only (Example Co, example.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { parseReport } from '../src/data/report-sections.mjs';

const CURRENT = `# Evaluation: Example Co — Platform Engineer

**Date:** 2026-12-01
**URL:** https://jobs.example.com/platform-engineer
**Via:** —
**Archetype:** Platform / SRE
**Score:** 4.2/5
**Decision:** Apply
**Legitimacy:** High Confidence
**PDF:** pending

**Apply.** Strong match on infrastructure, one gap on Kubernetes depth.

---

## A) Role Summary
Example Co builds payment tools.

| Field | Value |
|---|---|
| Remote | Yes |

---

## B) Match with CV
Matches most requirements.

## F) Interview Plan
| Story | Fit |
|---|---|

## Verdict (lead)
**Apply** because the stack fits.

## Job Description (archived verbatim)
Some posting text.

## Machine Summary
\`\`\`yaml
score: 4.2
legitimacy_tier: "High Confidence"
archetype: "Platform / SRE"
final_decision: "Apply"
hard_stops:
  - "No work permit stated"
soft_gaps:
  - "Little Terraform"
  - "Kubernetes depth"
top_strengths:
  - "Ten years of Linux"
score_evidence:
  cv_match: "supported"
  north_star: "unknown"
  compensation: "partial"
confidence_gaps:
  - "Confirm the remote policy"
requirement_importance:
  - requirement: "Kubernetes"
    jd_signal: "Run clusters in production"
    evidence: "stated"
    importance: "high"
    match: "partial"
  - requirement: "Go"
    jd_signal: null
    evidence: "inferred"
    importance: "meaningful"
    match: "missing"
  - requirement: "Linux"
    importance: "critical"
    match: "strong"
  - requirement: "Slides"
    importance: "low_signal"
    match: "missing"
  - requirement: "Kubernetes"
    importance: "preferred"
    match: "partial"
risk_summary:
  legitimacy: "high_confidence"
\`\`\`
`;

const OLD = `# Evaluation: Old Co — Data Analyst

**URL:** http://old.example.com/job/7
**Archetype:** Analytics
**Score:** 3.1/5
**Legitimacy:** Proceed with Caution

## Block A - Role Summary
Old format summary line.

## Block B — CV Match
Gaps listed here.

## Block E: Plan
Plan text.
`;

test('current shape: header, verdict, sections, technical', () => {
  const r = parseReport(CURRENT);
  assert.equal(r.url, 'https://jobs.example.com/platform-engineer');
  assert.equal(r.archetype, 'Platform / SRE');
  assert.equal(r.score, 4.2);
  assert.equal(r.scoreText, '4.2/5');
  assert.equal(r.legitimacy, 'High Confidence');
  assert.equal(r.decision, 'Apply');
  assert.equal(r.verdictLine, 'Apply because the stack fits.');
  assert.deepEqual(r.sections.map((s) => s.letter), ['A', 'B', 'F', null, null]);
  assert.deepEqual(r.sections.map((s) => s.title), ['Role Summary', 'Match with CV', 'Interview Plan', 'Verdict', 'Job Description (archived verbatim)']);
  assert.equal(r.sections[0].preview, 'Example Co builds payment tools.');
  assert.equal(r.sections[2].preview, null);
  assert.deepEqual(r.sections.map((s) => s.lead), [false, true, false, false, false]);
  assert.deepEqual(r.sections.map((s) => s.verdict), [false, false, false, true, false]);
  assert.equal(r.technical.length, 1);
  assert.equal(r.technical[0].heading, 'Machine Summary');
  assert.ok(r.technical[0].content.includes('final_decision'));
});

test('current shape: score levers and prep pack from the machine summary', () => {
  const r = parseReport(CURRENT);
  assert.deepEqual(r.levers.holding, [{ text: 'No work permit stated', importance: null }, { text: 'Go', importance: 'meaningful' }]);
  assert.deepEqual(r.levers.close, [{ text: 'Kubernetes', importance: 'high' }, { text: 'Little Terraform', importance: null }, { text: 'Kubernetes depth', importance: null }]);
  assert.deepEqual(r.levers.verify, ['Confirm the remote policy', 'North Star alignment evidence is unknown']);
  assert.deepEqual(r.levers.strengths, ['Ten years of Linux']);
  assert.deepEqual(r.prepPack.map((q) => q.requirement), ['Linux', 'Kubernetes', 'Go']);
  assert.match(r.prepPack[0].question, /strongest example of Linux/);
  assert.match(r.prepPack[2].question, /close that gap/);
});

test('older shape: header and lettered headings without a machine summary', () => {
  const r = parseReport(OLD);
  assert.equal(r.url, 'http://old.example.com/job/7');
  assert.equal(r.score, 3.1);
  assert.equal(r.legitimacy, 'Proceed with Caution');
  assert.equal(r.decision, null);
  assert.equal(r.verdictLine, null);
  assert.deepEqual(r.sections.map((s) => [s.letter, s.title, s.lead]), [['A', 'Role Summary', false], ['B', 'CV Match', true], ['E', 'Plan', false]]);
  assert.equal(r.sections[0].preview, 'Old format summary line.');
  assert.equal(r.levers, null);
  assert.equal(r.prepPack, null);
  assert.equal(r.technical, null);
});

test('a report with none of the parts gives null everywhere and does not throw', () => {
  for (const input of ['', 'just some words\nand more', '# Title only', '## \n##\n', null, undefined, 42, {}]) {
    const r = parseReport(input);
    assert.equal(r.url, null);
    assert.equal(r.archetype, null);
    assert.equal(r.score, null);
    assert.equal(r.legitimacy, null);
    assert.equal(r.levers, null);
    assert.equal(r.prepPack, null);
    assert.equal(r.technical, null);
    assert.deepEqual(r.sections.filter((s) => s.title.length > 0 && !input), []);
  }
  assert.equal(parseReport('just some words').verdictLine, 'just some words');
});

test('unsafe or odd values: javascript url, score out of range, broken yaml', () => {
  assert.equal(parseReport('**URL:** javascript:alert(1)\n').url, null);
  assert.equal(parseReport('**URL:** [post](https://example.com/x)\n').url, 'https://example.com/x');
  assert.equal(parseReport('**URL:** https://example.com/a b\n').url, null);
  assert.equal(parseReport('**Score:** 9/5\n').score, null);
  assert.equal(parseReport('**Score:** n/a\n').score, null);
  const bad = parseReport('## Machine Summary\n```yaml\n: : :\n  - - -\nscore\n```\n');
  assert.equal(bad.levers, null);
  assert.equal(bad.technical.length, 1);
  const noFence = parseReport('## Machine Summary\nno fence here\n');
  assert.equal(noFence.levers, null);
});

test('a heading inside a code fence does not split the report', () => {
  const r = parseReport('## A) One\n```\n## B) Fake\n```\nafter\n## C) Two\n');
  assert.deepEqual(r.sections.map((s) => s.letter), ['A', 'C']);
});

test('header fields fall back to the machine summary', () => {
  const r = parseReport('# T\n\n## Machine Summary\n```yaml\nscore: 3.5\nlegitimacy_tier: "Suspicious"\narchetype: "X"\nfinal_decision: "Skip"\n```\n');
  assert.equal(r.score, 3.5);
  assert.equal(r.legitimacy, 'Suspicious');
  assert.equal(r.archetype, 'X');
  assert.equal(r.decision, 'Skip');
});

test('hostile input is read in linear time (80 KB and 400 KB)', () => {
  const sp = (n) => ' '.repeat(n);
  const shapes = {
    'hash then spaces': (n) => `##${sp(n)}`,
    'heading, word, spaces': (n) => `## a${sp(n)}b`,
    'score mark and spaces': (n) => `**Score:**${sp(n)}x${sp(n)}y`,
    'label marks': (n) => `${'**a '.repeat(n / 4)}`,
    'url spaces': (n) => `**URL:**${sp(n)}https://x`,
    'many headings': (n) => '## A) x\n'.repeat(n / 8),
    'many fences': (n) => '```\n'.repeat(n / 4),
    'many list dashes': (n) => `## Machine Summary\n\`\`\`yaml\nhard_stops:\n${'  - x\n'.repeat(n / 6)}\`\`\`\n`,
    'many map items': (n) => `## Machine Summary\n\`\`\`yaml\nrequirement_importance:\n${'  - requirement: "a"\n    importance: "high"\n    match: "missing"\n'.repeat(n / 60)}\`\`\`\n`,
    'many keys': (n) => `## Machine Summary\n\`\`\`yaml\n${'k: v\n'.repeat(n / 5)}\`\`\`\n`,
    'colons': (n) => `## Machine Summary\n\`\`\`yaml\nscore:${': '.repeat(n / 2)}\n\`\`\`\n`,
    'newlines': (n) => `${'\n'.repeat(n)}x`,
    'brackets': (n) => `**URL:** ${'[a]('.repeat(n / 4)}`,
    'tabs': (n) => `## A)\t${'\t '.repeat(n / 2)}x`,
  };
  for (const n of [80_000, 400_000]) {
    for (const [name, make] of Object.entries(shapes)) {
      const h = make(n);
      const t0 = performance.now();
      parseReport(h);
      const ms = performance.now() - t0;
      assert.ok(ms < 1500, `"${name}" at ${n} took ${ms.toFixed(0)} ms`);
    }
  }
});
