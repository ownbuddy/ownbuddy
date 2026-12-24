// Follow-ups page (R14) and the shared follow-up forms. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, get, writeFiles } from './helpers.mjs';
import { followedUpForm, snoozeForm } from '../src/pages/career-followup-forms.mjs';

const rows = (n) => {
  const out = ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|---|---|---|---|---|---|---|---|'];
  for (let i = 1; i <= n; i++) out.push(`| ${i} | 2026-11-01 | Co${i} Example | Engineer | 4.0/5 | Applied | | | |`);
  return out.join('\n') + '\n';
};
const entry = (n, urgency = 'overdue') => ({ num: n, company: `Co${n} Example`, role: 'Engineer', urgency, daysSinceApplication: 9, followupCount: 0, score: 4.1, nextFollowupDate: '2026-12-01', daysUntilNext: -8, daysSinceLastFollowup: null, nextOverride: null, via: null });
const reads = (entries, extra = {}) => ({ followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries, ...extra } }) });

async function page(path, scriptReads, n = 60) {
  const app = await startApp({ scriptReads });
  writeFiles(app.temp.dataDir, { 'career/data/applications.md': rows(n) });
  try { return await get(app.port, path); } finally { await app.close(); }
}

const mixed = [entry(1), entry(2, 'urgent'), entry(3, 'waiting'), entry(4, 'cold'), entry(5)];

test('tabs with counts, pressing sentence, company links, buttons, no inline style', async () => {
  const r = await page('/career/follow-ups', reads(mixed));
  assert.equal(r.status, 200);
  assert.match(r.body, /Most pressing today: 2 overdue and 1 urgent/);
  assert.match(r.body, /notice-danger/);
  assert.match(r.body, /<a href="\/career\/applications\/1">Co1 Example<\/a>/);
  assert.equal((r.body.match(/Mark followed up<\/button>/g) ?? []).length, 5);
  assert.match(r.body, /action="\/career\/do\/followup-snooze"/);
  assert.match(r.body, /Log with details/);
  assert.match(r.body, /name="back" value="\/career\/follow-ups"/);
  assert.match(r.body, /action="\/career\/do\/status"/);
  assert.match(r.body, /Overdue <span class="tab-count">2</);
  assert.ok(!/style=/.test(r.body));
  assert.equal((r.body.match(/<h1>/g) || []).length, 1);
});

test('tab, search, sort and paging work; unknown tab and sort fall back with a note', async () => {
  const urgent = await page('/career/follow-ups?tab=urgent', reads(mixed));
  assert.match(urgent.body, /Co2 Example/);
  assert.ok(!/applications\/1"/.test(urgent.body));
  const hit = await page('/career/follow-ups?q=co3', reads(mixed));
  assert.match(hit.body, /Co3 Example/);
  assert.ok(!/applications\/4"/.test(hit.body));
  const none = await page('/career/follow-ups?q=zzzz', reads(mixed));
  assert.match(none.body, /Nothing matches/);
  const bad = await page('/career/follow-ups?tab=zzz&sort=zzz', reads(mixed));
  assert.equal(bad.status, 200);
  assert.match(bad.body, /That tab is not known/);
  assert.match(bad.body, /sort column is not known/);
  const many = Array.from({ length: 60 }, (_, i) => entry(i + 1));
  const p1 = await page('/career/follow-ups?size=25', reads(many));
  assert.equal((p1.body.match(/Mark followed up<\/button>/g) ?? []).length, 25);
  assert.match(p1.body, /Showing 1 to 25 of 60/);
  const p3 = await page('/career/follow-ups?size=25&page=3', reads(many));
  assert.equal((p3.body.match(/Mark followed up<\/button>/g) ?? []).length, 10);
});

test('turned off, failed and missing reads show a note', async () => {
  const off = await page('/career/follow-ups', { followupCadence: async () => ({ ok: true, data: { followupsEnabled: false } }) });
  assert.match(off.body, /turned off in your profile/);
  const failed = await page('/career/follow-ups', { followupCadence: async () => ({ ok: false, message: 'Follow-up dates are not available right now: boom' }) });
  assert.match(failed.body, /not available right now: boom/);
  const missing = await page('/career/follow-ups', {});
  assert.match(missing.body, /not available right now/);
  const empty = await page('/career/follow-ups', reads([]));
  assert.match(empty.body, /No follow-ups due/);
});

test('shared forms carry the csrf field, the number and the back value', () => {
  const f = followedUpForm({ num: 7, company: 'Example Co' }, { csrf: 'tok', back: '/career' }).__html;
  assert.match(f, /action="\/career\/do\/followup-log"/);
  assert.match(f, /name="csrf" value="tok"/);
  assert.match(f, /name="n" value="7"/);
  assert.match(f, /name="back" value="\/career"/);
  const s = snoozeForm({ num: 7, company: 'Example Co' }, { csrf: 'tok', back: '/career/follow-ups', today: '2026-12-09' }).__html;
  assert.match(s, /action="\/career\/do\/followup-snooze"/);
  assert.match(s, /value="2026-12-16"/);
  assert.match(s, /name="back" value="\/career\/follow-ups"/);
});
