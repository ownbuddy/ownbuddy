import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';

const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const mkRows = () => {
  const out = ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|'];
  for (let n = 1; n <= 12; n++) out.push(`| ${n} | 2026-11-${String(n).padStart(2, '0')} | Eval${n} Example | Engineer | ${(4 + n / 100).toFixed(2)}/5 | Evaluated | | [${n}](reports/${String(n).padStart(3, '0')}-e-2026-11-01.md) | |`);
  out.push('| 13 | 2026-11-20 | Low Example | Engineer | 3.9/5 | Evaluated | | | |');
  out.push('| 14 | 2026-11-20 | Done Example | Engineer | 4.9/5 | Applied | | | |');
  return out.join('\n') + '\n';
};
const entry = (n, urgency = 'overdue') => ({ num: n, company: `Co${n} Example`, role: 'Engineer', urgency, daysSinceApplication: 9, followupCount: 0, score: 4.1, nextFollowupDate: '2026-12-01', daysUntilNext: -8 });
const cadence = (entries) => ({ followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries } }) });
const report = (n) => `# Evaluation: R${n}\n\n**Score:** 4.0/5\n**Legitimacy:** High Confidence\n`;

async function page(opts, files = {}) {
  const app = await startApp(opts);
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': mkRows(), ...files });
  try {
    const r = await get(app.port, '/career');
    assert.equal(r.status, 200);
    return r.body;
  } finally { await app.close(); }
}

test('follow-ups due: 10 shown, see all, forms with back=/career', async () => {
  const body = await page({ scriptReads: cadence([...Array.from({ length: 12 }, (_, i) => entry(i + 1)), entry(50, 'waiting')]) });
  assert.equal((body.match(/Mark followed up<\/button>/g) ?? []).length, 10);
  assert.match(body, /href="\/career\/follow-ups\?tab=overdue">See all 12/);
  assert.match(body, /action="\/career\/do\/followup-log"/);
  assert.match(body, /action="\/career\/do\/followup-snooze"/);
  assert.match(body, /name="back" value="\/career"/);
  assert.match(plain(body), /12 follow-ups due/);
  assert.doesNotMatch(body, /Co50 Example/);
});

test('decisions: every Evaluated row, best first, 10 shown, only those reports opened', async () => {
  const files = {};
  for (let n = 1; n <= 12; n++) files[`career/reports/${String(n).padStart(3, '0')}-e-2026-11-01.md`] = report(n);
  const body = await page({ scriptReads: cadence([]) }, files);
  const p = plain(body);
  const block = p.slice(p.indexOf('Awaiting your decision'), p.indexOf('Upcoming interviews'));
  assert.equal((body.match(/>Skip<\/button>/g) ?? []).length, 10);
  assert.ok(p.indexOf('Eval12 Example') < p.indexOf('Eval11 Example'));
  assert.doesNotMatch(block, /Eval2 Example/);
  assert.doesNotMatch(block, /Low Example/);
  assert.doesNotMatch(block, /Done Example/);
  assert.match(body, /href="\/career\/applications\?status=Evaluated&amp;sort=score&amp;dir=desc">See all 13/);
  assert.match(body, /name="status" value="Discarded"/);
  assert.match(body, /name="status" value="Applied"/);
  assert.match(body, /action="\/career\/do\/status"/);
  assert.match(p, /High Confidence/);
});

test('cadence failure shows one note and the rest draws', async () => {
  for (const reads of [{ followupCadence: async () => ({ ok: false, message: 'Follow-up dates are not available right now: boom' }) }, {}]) {
    const body = await page({ scriptReads: reads });
    const p = plain(body);
    assert.match(p, /Follow-up dates are not available right now/);
    assert.match(p, /Awaiting your decision/);
    assert.match(p, /Upcoming interviews/);
    assert.match(p, /Pipeline by status/);
    assert.doesNotMatch(body, /Mark followed up/);
  }
});

test('slots exist and no inline style', async () => {
  const m = await import('../src/pages/career.mjs');
  assert.deepEqual(Object.keys(m.todaySlots).sort(), ['freshMatches', 'oneClick', 'quickEvaluate', 'setupBanner']);
  const body = await page({ scriptReads: cadence([entry(1)]) });
  assert.doesNotMatch(body, /\sstyle=/);
});
