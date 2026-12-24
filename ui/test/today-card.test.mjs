// G14: the morning Today card on Home. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { buildCard, gather, saveCard, readCard, readMorning, setMorning } from '../src/today/today.mjs';
import { morningDue, createMorningSchedule } from '../src/today/schedule.mjs';
import { todayCard } from '../src/pages/today-card.mjs';
import { render as home } from '../src/pages/home.mjs';
import { render as settings } from '../src/pages/settings.mjs';
import { runKind } from '../src/run/run-kinds/morning-brief.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';
import { planNodeRun } from '../src/run/script-launch.mjs';
import { TASKS_POST } from '../src/tasks/wiring.mjs';
import { tabOf } from '../src/tasks/tasks.mjs';
import { actions } from '../src/actions/modules.mjs';
import { ALL_ON, setModule } from '../src/modules.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const REMINDERS = `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-05 | Pay the electricity bill | expenses | manual | open | |
| 2026-12-07 | Renew bike insurance | other | manual | open | |
| 2026-12-08 | Return the library book | other | manual | open | |
| 2026-12-08 | Water the plants | other | manual | open | |
| 2026-12-09 | Call the landlord | other | manual | open | |
| 2026-12-12 | Dentist | other | manual | open | |
`;
const TRACKER = `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Northwind Labs | Dev | 4.0/5 | Interview | | | interview 2026-12-09 14:00 |
`;
const base = (over = {}) => ({ today: TODAY, overdue: [], dueToday: [], upcoming: [], interviews: [], followUps: [], needs: [], reminders: true, career: true, ...over });
const rem = (date, what, id = what.toLowerCase().replace(/\W+/g, '-')) => ({ date, what, id });
const fakeRuns = (list) => ({ list: () => list, start: () => ({ ok: true }) });
const at = (h) => new Date(2026, 11, 9, h, 5);

test('buildCard: the first step is the oldest overdue reminder, groups keep their counts', () => {
  const c = buildCard(base({ overdue: [rem('2026-12-05', 'Pay the bill'), rem('2026-12-08', 'Book')], dueToday: [rem(TODAY, 'Call')], interviews: [{ company: 'Northwind', date: TODAY, time: '14:00' }] }));
  assert.deepEqual(c.first, { what: 'Pay the bill', detail: '4 days overdue' });
  assert.deepEqual(c.groups.map((g) => [g.key, g.count]), [['overdue', 2], ['today', 2]]);
  assert.equal(c.groups[1].rows[0].what, 'Interview, Northwind');
  assert.equal(c.groups[0].rows[0].id, 'pay-the-bill');
  assert.match(c.summary, /^2 reminders overdue, 1 interview today/);
});

test('buildCard: rule order interview, then due today, then a Claude task; all clear names the next thing', () => {
  assert.equal(buildCard(base({ dueToday: [rem(TODAY, 'Call')], interviews: [{ company: 'N', date: TODAY, time: '' }] })).first.what, 'Interview, N');
  assert.equal(buildCard(base({ dueToday: [rem(TODAY, 'Call')], needs: [{ label: 'Approve a letter', at: null }] })).first.what, 'Call');
  const n = buildCard(base({ needs: [{ label: 'Approve a letter', at: '2026-12-08T21:10:00' }] }));
  assert.deepEqual(n.first, { what: 'Approve a letter', detail: 'waiting for your yes' });
  assert.equal(n.summary, '1 Claude task needs you.');
  const clear = buildCard(base({ upcoming: [rem('2026-12-12', 'Dentist')] }));
  assert.equal(clear.summary, 'Nothing needs you today.');
  assert.equal(clear.first, null);
  assert.equal(clear.next, 'Dentist on Saturday 12 December');
  assert.deepEqual(clear.groups, []);
});

test('gather: reads reminders and tracker; a part switched off is left out', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': REMINDERS, 'career/data/applications.md': TRACKER });
    const x = gather(t.dataDir, TODAY, ALL_ON);
    assert.equal(x.overdue.length, 4);
    assert.equal(x.dueToday.length, 1);
    assert.equal(x.interviews.length, 1);
    const off = gather(t.dataDir, TODAY, { ...ALL_ON, career: false });
    assert.equal(off.interviews.length, 0);
    assert.equal(buildCard(off).off.career, true);
  } finally { t.cleanup(); }
});

test('saveCard and readCard: today is fresh, an older card is the fallback, damaged files are skipped', () => {
  const t = makeTemp();
  try {
    assert.equal(readCard(t.dataDir, TODAY), null);
    saveCard(t.dataDir, buildCard(base({ today: '2026-12-08' })));
    assert.deepEqual([readCard(t.dataDir, TODAY).fresh, readCard(t.dataDir, TODAY).card.date], [false, '2026-12-08']);
    writeFiles(t.dataDir, { [`today/${TODAY}.json`]: '{ not json' });
    assert.equal(readCard(t.dataDir, TODAY).card.date, '2026-12-08');
    saveCard(t.dataDir, buildCard(base()));
    assert.equal(readCard(t.dataDir, TODAY).fresh, true);
    assert.throws(() => saveCard(t.dataDir, { date: '../x' }));
  } finally { t.cleanup(); }
});

test('morning settings: on at 7 by default; morningDue waits for the hour, skips a written day and a day already tried', () => {
  const t = makeTemp();
  try {
    assert.deepEqual(readMorning(t.dataDir), { on: true, hour: 7 });
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns([]), now: at(6) }), false);
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns([]), now: at(7) }), true);
    const tried = [{ kind: 'morning-brief', createdAt: at(7).toISOString(), status: 'failed' }];
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns(tried), now: at(8) }), false);
    setMorning(t.dataDir, { on: true, hour: 9 });
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns([]), now: at(8) }), false);
    setMorning(t.dataDir, { on: false, hour: 7 });
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns([]), now: at(10) }), false);
    setMorning(t.dataDir, { on: true, hour: 7 });
    let started = 0;
    const s = createMorningSchedule({ dataDir: t.dataDir, getRuns: () => ({ list: () => [], start: () => { started += 1; return { ok: true }; } }) });
    s.tick(at(10));
    assert.equal(started, 1);
    saveCard(t.dataDir, buildCard(base()));
    assert.equal(morningDue({ dataDir: t.dataDir, runs: fakeRuns([]), now: at(10) }), false);
  } finally { t.cleanup(); }
});

function card(t, { runs = [], modules = ALL_ON, live = 'Live line.' } = {}) {
  return todayCard({ today: TODAY, dataDir: t.dataDir, csrf: 'tok', runs: fakeRuns(runs) }, { modules, live }).__html;
}

test('card states: not written yet, written (3 rows and "and N more"), yesterday, writing, failed', () => {
  const t = makeTemp();
  try {
    let h = card(t);
    assert.match(h, /Not written yet today/);
    assert.match(h, /<p class="briefing">Live line\.<\/p>/);
    assert.match(h, /action="\/tasks\/today"[\s\S]*Write it now/);
    writeFiles(t.dataDir, { 'reminders.md': REMINDERS });
    saveCard(t.dataDir, buildCard(gather(t.dataDir, '2026-12-08', ALL_ON)));
    h = card(t);
    assert.match(h, /From Tuesday 8 December/);
    assert.match(h, /Write today&#39;s card|Write today's card/);
    saveCard(t.dataDir, buildCard(gather(t.dataDir, TODAY, ALL_ON)));
    h = card(t);
    assert.match(h, /Written at \d\d:\d\d/);
    assert.match(h, /First step: <strong>.*Pay the electricity bill.*<\/strong>, 4 days overdue\./);
    assert.equal((h.match(/action="\/reminders\/done\//g) || []).length, 4); // 3 overdue rows shown and 1 today row
    assert.match(h, /and 1 more in Reminders/);
    assert.match(h, /name="back" value="\/"/);
    const mk = (status, error = null) => [{ kind: 'morning-brief', status, error, createdAt: new Date(2026, 11, 9, 7).toISOString() }];
    assert.match(card(t, { runs: mk('running') }), /Writing today&#39;s card|Writing today's card/);
    assert.match(card(t, { runs: mk('failed', 'reminders.md is larger than 5 MB') }), /Written at/); // a fresh card wins over an old failure
  } finally { t.cleanup(); }
  const u = makeTemp();
  try {
    const h = card(u, { runs: [{ kind: 'morning-brief', status: 'failed', error: 'reminders.md is larger than 5 MB', createdAt: new Date(2026, 11, 9, 7).toISOString() }] });
    assert.match(h, /Could not write today/);
    assert.match(h, /larger than 5 MB/);
    assert.match(h, /Try again/);
  } finally { u.cleanup(); }
});

test('card: a part switched off after writing hides its rows and uses the live line; Home shows the card once', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': REMINDERS, 'career/data/applications.md': TRACKER });
    saveCard(t.dataDir, buildCard(gather(t.dataDir, TODAY, ALL_ON)));
    const h = card(t, { modules: { ...ALL_ON, reminders: false } });
    assert.doesNotMatch(h, /reminders\/done/);
    assert.match(h, /<p class="briefing">Live line\.<\/p>/);
    assert.match(h, /Interview, Northwind Labs/);
    const page = home({ today: TODAY, dataDir: t.dataDir, rootDir: t.rootDir, projectDir: t.rootDir, hasProject: false, map: null, csrf: 'tok' }).body.__html;
    assert.equal((page.match(/id="today"/g) || []).length, 1);
    assert.equal((page.match(/class="briefing"/g) || []).length, 1);
    assert.doesNotMatch(page, /<script/);
  } finally { t.cleanup(); }
});

test('run kind, launcher, route and tab: no Claude, a fixed script, only date arguments', () => {
  assert.equal(RUN_KINDS['morning-brief'], runKind);
  const b = runKind.build({}, { today: TODAY });
  assert.deepEqual([b.program, b.key, b.args], ['node', 'morningBrief', ['--today', TODAY]]);
  assert.ok(runKind.build({}, { today: 'soon' }).error);
  const p = planNodeRun(b, { jobSearchDir: '/nowhere' });
  assert.equal(p.argv[0], join(UI, 'tools', 'morning-brief.mjs'));
  assert.ok(planNodeRun({ key: 'morningBrief', args: ['/etc/passwd'] }, {}).error);
  assert.equal(runKind.finalize('{"ok":true,"summary":"Nothing needs you today."}').message, "Today's card is written. Nothing needs you today.");
  assert.ok(runKind.finalize('oops').error);
  assert.ok(TASKS_POST.test('/tasks/today'));
  assert.equal(tabOf({ kind: 'morning-brief' }), 'reminders');
});

test('the morning script writes today/<date>.json from local files and prints one JSON line', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': REMINDERS });
    setModule(t.dataDir, 'reminders', true);
    const r = spawnSync(process.execPath, [join(UI, 'tools', 'morning-brief.mjs'), '--today', TODAY], { env: { ...process.env, OWNBUDDY_DATA_DIR: t.dataDir }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout.trim()).ok, true);
    const saved = JSON.parse(readFileSync(join(t.dataDir, 'today', `${TODAY}.json`), 'utf8'));
    assert.equal(saved.first.what, 'Renew bike insurance'); // Expenses is off here, so its bill stays off the card
    const bad = spawnSync(process.execPath, [join(UI, 'tools', 'morning-brief.mjs')], { env: { ...process.env, OWNBUDDY_DATA_DIR: '' }, encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /data folder is not set/);
    assert.equal(existsSync(join(t.dataDir, 'today', 'x.json')), false);
  } finally { t.cleanup(); }
});

test('Settings: the morning row and its direct action (on or off and an hour from the list)', async () => {
  const t = makeTemp();
  try {
    const body = settings({ dataDir: t.dataDir, csrf: 'tok', modules: ALL_ON }).body.__html;
    assert.match(body, /id="morning"/);
    assert.match(body, /action="\/career\/do\/morning-set"/);
    assert.match(body, /<option value="7" selected>7:00<\/option>/);
    const a = actions['morning-set'];
    const f = (o) => new URLSearchParams(o);
    assert.ok(a.validate(f({ hour: '5' })).error);
    const v = a.validate(f({ hour: '8' }));
    assert.deepEqual(v.args, { on: false, hour: 8 });
    assert.deepEqual(await a.runDirect({ on: true, hour: 6 }, { dataDir: t.dataDir }), { redirect: '/settings?saved=morning#morning' });
    assert.deepEqual(readMorning(t.dataDir), { on: true, hour: 6 });
  } finally { t.cleanup(); }
});
