// Studio look, round 1: tokens and contrast, the briefing line, Home and Today. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get, writeFiles } from './helpers.mjs';
import { briefing } from '../src/briefing.mjs';
import { longDate, weekdayName } from '../src/dates.mjs';
import { checkContrast, readTokens } from '../tools/contrast.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('contrast: every text colour reaches 4.5 on its backgrounds in light and dark', () => {
  const css = readFileSync(join(UI, 'static', 'style.css'), 'utf8');
  const { rows, failures } = checkContrast(css);
  assert.ok(rows.length > 200);
  assert.deepEqual(failures.map((f) => `${f[0]} ${f[1]} on ${f[2]}: ${f[3].toFixed(2)}`), []);
  const t = readTokens(css);
  assert.notEqual(t.light.bg, t.dark.bg); // both themes really are defined
  assert.equal(new Set(rows.map((r) => r[0])).size, 2);
});

test('contrast: the check really fails for a pale text colour', () => {
  const css = readFileSync(join(UI, 'static', 'style.css'), 'utf8').replace('--muted: #565d58;', '--muted: #b0b0b0;');
  assert.ok(checkContrast(css).failures.some((f) => f[0] === 'light' && f[1] === 'muted'));
});

test('the style sheets use no outside address, no uppercase transform and no inline hacks', () => {
  for (const n of ['style', 'base', 'components', 'career']) {
    const css = readFileSync(join(UI, 'static', `${n}.css`), 'utf8');
    assert.doesNotMatch(css, /https?:\/\/|@import|url\((?!\/static\/mark\.svg\))/, n);
    assert.doesNotMatch(css, /text-transform:\s*uppercase/, n);
  }
});

test('dates: weekday and long date', () => {
  assert.equal(longDate('2026-12-10'), 'Thursday 10 December');
  assert.equal(weekdayName('2026-12-12'), 'Saturday');
  assert.equal(longDate('2026-02-30'), '');
  assert.equal(weekdayName('nope'), '');
});

test('briefing: counts, weekday, nothing overdue, and the calm day', () => {
  const t = '2026-12-10';
  assert.equal(briefing({ today: t, followUps: 2, interviews: [{ date: '2026-12-12' }], overdue: 0 }), '2 follow-ups due, 1 interview on Saturday, no reminder overdue.');
  assert.equal(briefing({ today: t, followUps: 1, interviews: [{ date: t }] }), '1 follow-up due, 1 interview today.');
  assert.equal(briefing({ today: t, interviews: [{ date: '2026-12-11' }, { date: '2026-12-15' }] }), '2 interviews, the next tomorrow.');
  assert.equal(briefing({ today: t, overdue: 2, dueToday: 1 }), '2 reminders overdue, 1 reminder due today.');
  assert.equal(briefing({ today: t, decisions: 3, followUps: 0 }), '3 applications waiting for your decision.');
  assert.equal(briefing({ today: t, overdue: 0 }), 'Nothing needs you today.');
  assert.equal(briefing({ today: t }), 'Nothing needs you today.');
});

const REMINDERS = `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-01 | Overdue thing | letters | manual | open | late |
| 2026-12-09 | Today thing | career | manual | open | |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
`;
const TRACKER = `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | Engineer | 4.2/5 | Interview | x | x | phone call booked 2026-12-12 10:30 |
`;

test('Home: briefing, quick capture links only (no form, no write), module tiles, no inline style', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, { 'reminders.md': REMINDERS, 'career/data/applications.md': TRACKER });
    const body = (await get(app.port, '/')).body;
    assert.match(body, /<p class="briefing">1 reminder overdue, 1 interview on Saturday, 1 reminder due today\.<\/p>/);
    const bar = body.match(/<nav class="capture"[\s\S]*?<\/nav>/)[0];
    assert.deepEqual([...bar.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ['/reminders', '/expenses', '/career#today-eval-url']);
    assert.doesNotMatch(bar, /<form|<input|<button|method=/);
    assert.equal((body.match(/class="tile modtile/g) || []).length, 8);
    assert.match(body, /Overdue thing/); // the reminders list is still there
    assert.doesNotMatch(body, /\sstyle=/);
  } finally { await app.close(); }
});

test('Home with an empty data folder still shows a calm briefing', async () => {
  const app = await startApp();
  try {
    const body = (await get(app.port, '/')).body;
    assert.match(body, /<p class="briefing">Nothing needs you today\.<\/p>/);
  } finally { await app.close(); }
});

test('Today: three tiles that link to their sections, a briefing line, and the sections have those ids', async () => {
  const entry = { num: 1, company: 'Example Co', role: 'Engineer', urgency: 'overdue', daysSinceApplication: 9, followupCount: 0, score: 4.1, nextFollowupDate: '2026-12-01' };
  const app = await startApp({ scriptReads: { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [entry] } }) } });
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': TRACKER });
    const body = (await get(app.port, '/career')).body;
    const tiles = body.match(/<div class="tiles">[\s\S]*?<\/div>/)[0];
    assert.deepEqual([...tiles.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ['#due', '#decide', '#interviews']);
    assert.match(plain(tiles), /1 Follow-up due 0 Awaiting your decision 1 Interview in the next 14 days/);
    for (const id of ['due', 'decide', 'interviews']) assert.match(body, new RegExp(`<section class="section" id="${id}">`));
    assert.match(body, /<p class="briefing">1 follow-up due, 1 interview on Saturday\.<\/p>/);
    assert.match(body, /action="\/career\/do\/followup-log"/); // the row buttons still post to the same routes
    assert.doesNotMatch(body, /\sstyle=/);
  } finally { await app.close(); }
});
