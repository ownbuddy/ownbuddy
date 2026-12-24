// QA gap tests. Made-up data only (example.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { tables, sections, renderMarkdown } from '../src/md.mjs';
import { parseCsv } from '../src/csv.mjs';
import { findDate, nextBirthday, daysBetween } from '../src/dates.mjs';
import { parseProjectMap } from '../src/project-map.mjs';
import { loadExpenses } from '../src/data/expenses.mjs';
import { readReminders } from '../src/data/reminders.mjs';

const ROUTES = ['/', '/career', '/learn', '/letters', '/reminders', '/expenses', '/people', '/project'];
const HEAD = 'date,amount,currency,category,merchant,note,source\n';

async function withData(files, fn, rootFiles = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  writeFiles(t.rootDir, rootFiles);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { await fn(app, t); } finally { await app.close(); t.cleanup(); }
}

async function allRoutes200(app) {
  for (const r of ROUTES) {
    const res = await get(app.port, r);
    assert.equal(res.status, 200, r);
    assert.doesNotMatch(res.body, /could not be built/, r);
  }
}

// ---- Markdown ----

test('qa: a very large table (20000 rows) parses fast and completely', () => {
  let md = '| What | Due |\n|---|---|\n';
  for (let i = 0; i < 20000; i++) md += `| item ${i} | 2026-12-${String(1 + (i % 28)).padStart(2, '0')} |\n`;
  const t0 = Date.now();
  const t = tables(md);
  assert.equal(t[0].rows.length, 20000);
  assert.ok(Date.now() - t0 < 3000, 'parsing took too long');
});

test('qa: malformed tables never throw (no separator, ragged rows, lone pipes, unclosed fence)', () => {
  const bad = [
    '| a | b |\n| c | d |',
    '|\n|\n|',
    '| a |\n|---|\n| 1 | 2 | 3 | 4 |\n| |',
    '```\n| a |\n|---|\n',
    '| a | b |\n|:--|--:|\n',
    '||||\n|-|-|-|\n||||',
    '\\|\\|\n---|---\n',
  ];
  for (const m of bad) {
    assert.doesNotThrow(() => { tables(m); sections(m); renderMarkdown(m); }, m);
  }
});

test('qa: a cell with an escaped pipe stays one cell; a cell with HTML is escaped when rendered', () => {
  const md = '| What | Note |\n|---|---|\n| a \\| b | <img src=x onerror=alert(1)> |\n';
  const t = tables(md)[0];
  assert.equal(t.rows[0].What, 'a | b');
  const out = renderMarkdown(md).__html;
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /&lt;img/);
});

test('qa: markdown link with a javascript: target shows text only', () => {
  const out = renderMarkdown('see [click](javascript:alert(1)) and ![x](http://evil.example.com/a.png)').__html;
  assert.doesNotMatch(out, /href|src=|javascript:|evil/);
});

test('qa: a pipe inside inline code in a table cell does not split the cell', () => {
  const t = tables('| What | Note |\n|---|---|\n| a | use `x|y` here |\n')[0];
  assert.equal(t.rows[0].Note, 'use `x|y` here');
});

test('qa: a file that starts with a BOM still finds its first heading', () => {
  const s = sections('﻿## Open\n\n| What | Due |\n|---|---|\n| a | 2026-12-10 |\n');
  assert.ok(s.some((x) => x.title === 'Open'));
});

// ---- Reminders ----

test('qa: reminders file with only headings and an empty table is friendly on Home and Reminders', async () => {
  await withData({ 'reminders.md': '# Reminders\n\n## Open\n\n## Done\n' }, async (app) => {
    for (const p of ['/', '/reminders']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200);
      assert.match(r.body, /No open reminders|Nothing here yet|No reminders/i);
    }
  });
  await withData({ 'reminders.md': '## Open\n| Due | What |\n|---|---|\n\n## Done\n| Due | What |\n|---|---|\n' }, async (app) => {
    await allRoutes200(app);
  });
});

test('qa: reminder dates 2026-02-30, 2026-13-01 and 0000-00-00 are listed as undated, not as overdue', async () => {
  const md = '## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n' +
    '| 2026-02-30 | Impossible day | x | | open | |\n| 2026-13-01 | Impossible month | x | | open | |\n| 0000-00-00 | Zero date | x | | open | |\n';
  await withData({ 'reminders.md': md }, async (app, t) => {
    const g = readReminders(t.dataDir);
    assert.equal(g.open.length, 3);
    assert.ok(g.open.every((r) => r.date === null));
    const body = (await get(app.port, '/')).body;
    assert.match(body, /Impossible day/);
    assert.doesNotMatch(body.split('Overdue')[1].split('Due today')[0], /Impossible/);
  });
});

test('qa: reminder with unicode and RTL text renders escaped and intact', async () => {
  const md = '## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n' +
    '| 2026-12-10 | Zahnarzt Müller, 東京, مرحبا, Zoë | people | | open | |\n';
  await withData({ 'reminders.md': md }, async (app) => {
    const b = (await get(app.port, '/')).body;
    assert.match(b, /Zahnarzt Müller, 東京, مرحبا, Zoë/);
  });
});

test('qa: dates helpers reject 2026-02-30, 2026-02-29 and accept 2028-02-29', () => {
  assert.equal(findDate('on 2026-02-30'), null);
  assert.equal(findDate('on 2026-02-29'), null);
  assert.equal(findDate('on 2028-02-29'), '2028-02-29');
  assert.equal(daysBetween('2026-02-30', '2026-03-01'), null);
  assert.equal(findDate('12026-12-09'), null);
  assert.equal(nextBirthday('02-30', '2026-12-09'), null);
});

// ---- CSV / Expenses ----

test('qa: CSV with Windows line endings and a BOM parses, and /expenses totals match', async () => {
  const csv = '﻿' + HEAD.replace(/\n/g, '\r\n') +
    '2026-12-01,0.10,EUR,Food,Shop A,,manual\r\n2026-12-02,0.20,EUR,Food,Shop B,"note, with comma",manual\r\n\r\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, '2026-12-01');
  assert.equal(rows[1].note, 'note, with comma');
  await withData({ 'expenses/transactions.csv': csv }, async (app) => {
    const b = (await get(app.port, '/expenses')).body;
    assert.match(b, /spent 0\.30 EUR/);
  });
});

test('qa: CSV with only a header, only a BOM, or only blank lines is friendly', async () => {
  for (const csv of [HEAD, '﻿', '\r\n\r\n', 'date,amount\n']) {
    await withData({ 'expenses/transactions.csv': csv }, async (app) => { await allRoutes200(app); });
  }
});

test('qa: impossible and odd CSV values are counted as bad, never summed', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD +
      '2026-02-30,1.00,EUR,Food,A,,m\n' +        // impossible day
      '2026-12-01,1,000.00,EUR,Food,A,,m\n' +    // unquoted thousands separator shifts columns
      '2026-12-01,1.005,EUR,Food,A,,m\n' +       // 3 decimals
      '2026-12-01,abc,EUR,Food,A,,m\n' +
      '2026-12-01,1.00,EURO,Food,A,,m\n' +
      '2026-12-01,1.00,eur,Food,Good,,m\n' },
    );
    const d = loadExpenses(t.dataDir, '2026-12-09');
    assert.equal(d.bad, 5);
    assert.equal(d.months[0].totals[0].total, 100);
  } finally { t.cleanup(); }
});

test('qa: huge amount and a 100000 row CSV do not break the page or lose cents', async () => {
  let csv = HEAD;
  for (let i = 0; i < 100000; i++) csv += '2026-12-01,0.01,EUR,Food,Shop,,manual\n';
  const t0 = Date.now();
  await withData({ 'expenses/transactions.csv': csv }, async (app) => {
    const b = (await get(app.port, '/expenses')).body;
    assert.match(b, /spent 1,000\.00 EUR/);
  });
  assert.ok(Date.now() - t0 < 20000, 'slow');
});

test('qa: CSV header written in a different case still counts rows', async () => {
  const csv = 'Date,Amount,Currency,Category,Merchant,Note,Source\n2026-12-01,5.00,EUR,Food,Shop,,manual\n';
  await withData({ 'expenses/transactions.csv': csv }, async (app) => {
    assert.match((await get(app.port, '/expenses')).body, /spent 5\.00 EUR/);
  });
});

// ---- People ----

test('qa: people with unicode names, a lone header, and 29 February birthdays render', async () => {
  const md = '| Name | Relation | Birthday | Notes |\n|---|---|---|---|\n' +
    '| Zoë Müller | friend | 29 February 2000 | |\n| 李小龍 | friend | 03-14 | note@example.com |\n| Ñandú | x | 1990-02-30 | |\n| José | x | | |\n';
  await withData({ 'people/people.md': md }, async (app) => {
    const b = (await get(app.port, '/people')).body;
    for (const n of ['Zoë Müller', '李小龍', 'Ñandú', 'José']) assert.match(b, new RegExp(n));
    assert.match(b, /1990-02-30 \(date not readable\)/, 'an unreadable birthday says so');
  });
  await withData({ 'people/people.md': '| Name | Birthday |\n|---|---|\n' }, async (app) => { await allRoutes200(app); });
});

// ---- PROJECT-MAP ----

const MAP = (rows) => `# Map\n\n## 3. Modules\n\n${rows}\n\n## 6. Roadmap\n\n### Phase 1: First ✅ (2026-12-01)\n\n### Phase 2: Second, target 2026-12-23\n`;

test('qa: a module row with a missing status cell is treated as not built, no crash', async () => {
  const map = MAP('| Module | What | Status |\n|---|---|---|\n| **People** | people | |\n| **Letters** | letters |\n| **Career** | jobs | Working |');
  const m = parseProjectMap(map);
  assert.equal(m.modules.length, 3);
  assert.equal(m.modules.find((x) => x.key === 'letters').built, false);
  await withData({}, async (app) => {
    await allRoutes200(app);
    assert.equal((await get(app.port, '/letters')).status, 200);
  }, { 'project/PROJECT-MAP.md': map });
});

test('qa: a module table with no Status column gives an empty module list, pages still 200', async () => {
  const map = MAP('| Module | What |\n|---|---|\n| **People** | people |');
  assert.deepEqual(parseProjectMap(map).modules, []);
  await withData({}, async (app) => { await allRoutes200(app); }, { 'project/PROJECT-MAP.md': map });
});

test('qa: PROJECT-MAP with only headings, binary junk or HTML in status never errors', async () => {
  for (const map of ['', '# x\n## 3. Modules\n## 6. Roadmap\n', '\u0000\u0001￿', MAP('| Module | Status |\n|---|---|\n| <script>alert(1)</script> | <b>Working</b> |')]) {
    await withData({}, async (app) => {
      await allRoutes200(app);
      const b = (await get(app.port, '/project')).body + (await get(app.port, '/')).body;
      assert.doesNotMatch(b, /<script>alert/);
    }, { 'project/PROJECT-MAP.md': map });
  }
});

test('qa: a phase heading with target and no date, and a phase with a duplicate number, do not crash', () => {
  const m = parseProjectMap('## 6. Roadmap\n### Phase 1: A, target \n### Phase 1: B\n### Phase x: C\n');
  assert.ok(Array.isArray(m.phases));
});

