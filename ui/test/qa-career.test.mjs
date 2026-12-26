// QA gap tests. Made-up data only (example.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');

async function withData(files, fn, rootFiles = {}, appOpts = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  writeFiles(t.rootDir, rootFiles);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, ...appOpts });
  try { await fn(app, t); } finally { await app.close(); t.cleanup(); }
}


// ---- Round 2 QA: Career pages with odd and hostile data, README drift, root script ----

const CH = '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|---|\n';
const CAREER_ROUTES = ['/career', '/career/applications', '/career/applications/1', '/career/applications/2', '/career/applications/9'];
const textOf = (h) => h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('qa r2: the root package.json has the "ui" script that starts ui/server.mjs (acceptance 1)', async () => {
  const { readFileSync } = await import('node:fs');
  const pkg = JSON.parse(readFileSync(join(UI, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.ui, 'node ui/server.mjs');
});

test('qa r2: every number in ui/README.md matches the code constants', async () => {
  const { readFileSync } = await import('node:fs');
  const readme = readFileSync(join(UI, 'README.md'), 'utf8').replace(/\s+/g, ' ');
  const { INTERVIEW_WINDOW_DAYS } = await import('../src/data/interviews.mjs');
  const { ACTIVITY_DAYS } = await import('../src/data/activity.mjs');
  const { MAX_Q } = await import('../src/data/tracker.mjs');
  const { DEFAULT_PORT } = await import('../src/config.mjs');
  const { MAX_BYTES } = await import('../src/files.mjs');
  assert.match(readme, new RegExp(`next ${INTERVIEW_WINDOW_DAYS} days`));
  assert.match(readme, new RegExp(`last ${ACTIVITY_DAYS} days`));
  assert.match(readme, new RegExp(`cut at ${MAX_Q} characters`));
  assert.match(readme, /`job-search\/followup-cadence\.mjs`\) decides the dates/);
  assert.match(readme, new RegExp(`over ${MAX_BYTES / 1024 / 1024} MB`));
  assert.match(readme, new RegExp(`default port is ${DEFAULT_PORT}`));
  const { PAGE_SIZES, DEFAULT_SIZE } = await import('../src/list.mjs');
  assert.match(readme, new RegExp(`${PAGE_SIZES.slice(0, -1).join(', ')} or ${PAGE_SIZES.at(-1)}, default ${DEFAULT_SIZE}`));
  const { ACTIVITY_MAX } = await import('../src/data/activity.mjs');
  assert.match(readme, new RegExp(`at most ${ACTIVITY_MAX} rows`));
  assert.match(readme, /newest 10 by the date/);
  assert.match(readme, /cut at\s+120 characters/);
  assert.match(readme, /no `\(set \.\.\.\)` uses its own pinned date as its set date/);
});

test('qa r2: odd tracker rows (no number, duplicate number, odd scores and statuses) never break a Career page', async () => {
  const rows = [
    '| 1 | 2026-12-01 | Alpha Co | Direct | Dev | 4.5/5 | Applied | x | | n |',
    '| 1 | 2026-12-02 | Dup Co | Direct | Dev | N/A | applied | x | | dup |',
    '|  | 2026-12-03 | NoNum Co | Direct | Dev | 5/5 (strong) | INTERVIEW | x | | call booked 2026-12-12 9:30 |',
    '| abc | 2026-12-03 | Letters Co | | | 4,5/5 | In Review | | | |',
    '| 7 | 2026-12-03 | Six Co | | | 6/5 | Applied  | | | |',
    '| 8 | not a date | Eight Co | | | -1/5 | Responded | | | |',
    '| 9 | 2026-12-03 | Nine Co | | | 4.5 / 5 | **Applied** | | [x](../../etc/passwd) | |',
  ];
  await withData({ 'career/data/applications.md': CH + rows.join('\n') + '\n' }, async (app) => {
    for (const p of CAREER_ROUTES) {
      const r = await get(app.port, p);
      assert.ok([200, 404].includes(r.status), `${p} ${r.status}`);
      assert.doesNotMatch(r.body, /could not be built/, p);
    }
    const dash = textOf((await get(app.port, '/career')).body);
    assert.match(dash, /7 Applications/);
    // scores that count: 4.5, 5 ("5/5 (strong)"), 4.5 ("4.5 / 5"); 6/5, -1/5, 4,5/5 and N/A do not
    assert.match(dash, /4\.7 Average score/);
    assert.match(dash, /Applied 4/); // Applied, applied, "Applied  ", **Applied** all merge
    assert.match(dash, /Interview 1/);
    const list = textOf((await get(app.port, '/career/applications')).body);
    assert.match(list, /7 of 7 applications/);
    assert.match(list, /5\.0\s*out of 5/); // the score shows as a number that reads "5.0 out of 5"
    // the row without a number still has its interview on the dashboard, but no detail page
    assert.match(dash, /2026-12-12 NoNum Co Dev 09:30/);
    // a report cell that points at ../../etc/passwd links no report
    assert.match(textOf((await get(app.port, '/career/applications/9')).body), /No report linked/);
  });
});

test('qa r2: follow-ups.md with bad dates, bad numbers and bad pins is skipped line by line, never a 500', async () => {
  const fu = '| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n'
    + '| 1 | 1 | 2026-13-45 | A | B | email | a | bad month |\n'
    + '| 2 | 1 | 31/12/2026 | A | B | email | a | wrong format |\n'
    + '| 3 | x | 2026-12-05 | A | B | email | a | no number |\n'
    + '| 4 |  | 2026-12-05 | A | B | email | a | blank number |\n'
    + '| 5 | 1 | 2026-12-05 | A | B | email | a | good |\n\n'
    + '- next #1 2026-99-99 (set 2026-12-01)\n- next #9 2026-12-10 (set bad)\n- next #abc 2026-12-10\n- NEXT #7 2026-12-11\n';
  const tr = CH + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | | |\n| 7 | 2026-12-03 | Six Co | | Dev | 4/5 | Applied | | | |\n| 9 | 2026-12-03 | Nine Co | | Dev | 4/5 | Applied | | | |\n';
  // A made-up answer of the follow-up script: the date itself is its own job, the page only shows it.
  const scriptReads = { clear() {}, companyHistory: async () => ({ ok: false }), followupCadence: async () => ({ ok: true, data: { followupsEnabled: true,
    entries: [{ num: 1, company: 'Alpha Co', role: 'Dev', status: 'Applied', urgency: 'waiting', nextFollowupDate: '2026-12-12', daysSinceApplication: 8, followupCount: 1 }] } }) };
  await withData({ 'career/data/applications.md': tr, 'career/data/follow-ups.md': fu }, async (app, t) => {
    const { readFollowUps } = await import('../src/data/follow-ups.mjs');
    const got = readFollowUps(t.dataDir);
    assert.deepEqual(got.log.map((l) => l.notes).sort(), ['blank number', 'good', 'no number']);
    assert.deepEqual(got.pins.map((p) => [p.appNum, p.date, p.set]).sort(), [[7, '2026-12-11', '2026-12-11'], [9, '2026-12-10', '2026-12-10']]);
    const d1 = textOf((await get(app.port, '/career/applications/1')).body);
    assert.match(d1, /Next follow-up: 2026-12-12 \(by the rule\)\. Last contact: 2026-12-05/);
    const today = await get(app.port, '/career');
    assert.equal(today.status, 200);
    assert.doesNotMatch(today.body, /could not be built/);
  }, {}, { scriptReads });
});

test('qa r2: report files with odd names are listed safely; a 7 digit number and non-md files are ignored', async () => {
  const names = {
    'career/reports/002-we ird<b>&"\'%2e-2026-12-05.md': '# Odd <i>name</i>\n**Score:** 4/5\n',
    'career/reports/003-ünï-2026-12-06.md': '# Uni\n',
    'career/reports/12345678-x-2026-12-06.md': '# Too long number\n',
    'career/reports/004-notes-2026-12-07.txt': '# Text file\n',
    'career/reports/no-number-2026-12-07.md': '# No number\n',
    'career/reports/005-.md': '# Dash only\n',
  };
  await withData({ 'career/data/applications.md': CH + '| 2 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | [002](reports/002-x.md) | |\n', ...names }, async (app) => {
    const body = (await get(app.port, '/career')).body;
    assert.doesNotMatch(body, /<b>&"/);
    assert.doesNotMatch(body, /<i>name<\/i>/);
    assert.match(textOf(body), /Odd &lt;i&gt;name&lt;\/i&gt;/);
    assert.match(textOf(body), /Uni/);
    assert.doesNotMatch(textOf(body), /Too long number|Text file|No number/);
    const d = (await get(app.port, '/career/applications/2')).body;
    assert.match(d, /Odd &lt;i&gt;name&lt;\/i&gt;/);
    assert.doesNotMatch(d, /<i>name<\/i>/);
  });
});

test('qa r2: the dashboard lists only the newest 10 of 12 reports', async () => {
  const files = { 'career/data/applications.md': CH + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | | |\n' };
  for (let i = 1; i <= 12; i++) {
    files[`career/reports/${String(i).padStart(3, '0')}-co-2026-11-${String(i).padStart(2, '0')}.md`] = `# Report number ${i}\n`;
  }
  await withData(files, async (app) => {
    const p = textOf((await get(app.port, '/career')).body);
    const latest = p.slice(p.indexOf('Latest reports'));
    assert.equal((latest.match(/Report number \d+/g) ?? []).length, 10);
    assert.match(latest, /Report number 12/);
    assert.match(latest, /Report number 3(?!\d)/);
    assert.doesNotMatch(latest, /Report number (1|2)(?!\d)/);
  });
});

test('qa r2: the dashboard counts Applied applications that are overdue for a follow-up (from the cadence read)', async () => {
  const entry = { num: 1, company: 'Alpha Co', role: 'Dev', urgency: 'overdue', daysSinceApplication: 9, followupCount: 2, score: 4, nextFollowupDate: '2026-12-01', daysUntilNext: -8 };
  const scriptReads = { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [entry] } }) };
  await withData({ 'career/data/applications.md': CH + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | | |\n' }, async (app) => {
    const p = textOf((await get(app.port, '/career')).body);
    assert.match(p, /1 follow-up due/);
    assert.match(p, /Alpha Co Dev/);
    assert.match(p, /1 Follow-ups due/);
  }, {}, { scriptReads });
});

test('qa r2: hostile q and status values are escaped, cut, never a pattern, never a 500', async () => {
  const tr = CH
    + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | | ünï café |\n'
    + "| 2 | 2026-12-02 | Beta Co | | Dev | 4/5 | In Review | | | note'; DROP TABLE x;-- |\n"
    + '| 3 | 2026-12-02 | Gamma Co | | Dev | 4/5 | Offer | | | 100% _wild_ |\n';
  await withData({ 'career/data/applications.md': tr }, async (app) => {
    const rowsOf = async (qs) => {
      const r = await get(app.port, `/career/applications?${qs}`);
      assert.equal(r.status, 200, qs);
      assert.doesNotMatch(r.body, /could not be built/, qs);
      return { body: r.body, n: (r.body.match(/<tr>\s*<td/g) ?? []).length, count: /(\d+) of 3 applications/.exec(r.body)?.[1] };
    };
    assert.equal((await rowsOf('q=%C3%9CN%C3%AF')).count, '1'); // unicode, case-insensitive
    assert.equal((await rowsOf('q=%27%3B+DROP+TABLE')).count, '1'); // SQL-like text is plain text
    assert.equal((await rowsOf('q=100%25')).count, '1');
    assert.equal((await rowsOf('q=%')).count, '1'); // a lone percent sign is plain text (matches "100%")
    assert.equal((await rowsOf('q=%E0%A4%A')).count, '0'); // cut-off UTF-8: no crash
    assert.equal((await rowsOf('q=.*')).count, '0'); // never a regular expression
    assert.equal((await rowsOf('q=(')).count, '0');
    assert.equal((await rowsOf('q=%00%07%1Bwild')).count, '1'); // control characters removed
    assert.equal((await rowsOf('q=%F0%9F%98%80')).count, '0'); // emoji
    assert.equal((await rowsOf('q=' + 'a'.repeat(5000))).count, '0');
    assert.equal((await rowsOf('status=%20applied%20')).count, '1');
    assert.equal((await rowsOf('status=IN+REVIEW')).count, '1'); // plus sign is a space
    assert.equal((await rowsOf('status=APPLIED&status=Offer')).count, '1'); // first value wins
    assert.equal((await rowsOf('status[]=Applied')).count, '3'); // other keys ignored
    assert.equal((await rowsOf('SORT=company&Q=zzz')).count, '3'); // keys are case-sensitive
    for (const qs of ['status=%EF%BC%A1pplied', 'status=In%C2%A0Review', 'status=in%20%20review']) {
      const r = await rowsOf(qs);
      assert.match(r.body, /Unknown status, showing all applications/, qs);
      assert.equal(r.count, '3');
    }
    const echo = (await rowsOf('q=%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E')).body;
    assert.doesNotMatch(echo, /<script>alert/);
    assert.match(echo, /value="&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;"/);
    const long = (await rowsOf('q=' + 'b'.repeat(300))).body;
    assert.match(long, new RegExp(`value="b{100}"`));
    assert.doesNotMatch(long, /b{101}/);
  });
});

test('qa r2: a pipeline link for a status with special characters shows that status', async () => {
  const statuses = ['A+B', '100%', 'C#', 'Q?x', 'a&b=c', 'Café ünï', 'Wait  List'];
  const tr = CH + statuses.map((s, i) => `| ${i + 1} | 2026-12-01 | Co${i + 1} | | Dev | 4/5 | ${s} | | | |`).join('\n') + '\n';
  await withData({ 'career/data/applications.md': tr }, async (app) => {
    const dash = (await get(app.port, '/career')).body;
    const links = [...dash.matchAll(/href="(\/career\/applications\?status=[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    assert.equal(links.length, statuses.length);
    for (const [i, href] of links.entries()) {
      const r = await get(app.port, href);
      assert.doesNotMatch(r.body, /Unknown status/, href);
      assert.match(textOf(r.body), new RegExp(`1 of ${statuses.length} applications`), href);
      assert.match(r.body, new RegExp(`Co${i + 1}`), href);
    }
  });
});

// Bugs found in round 2, fixed in fix wave 2.
test('qa r2: a tracker with lower case headers (status, company) is read', async () => {
  await withData({ 'career/data/applications.md': '| # | date | company | status |\n|---|---|---|---|\n| 1 | 2026-12-01 | Low Co | Applied |\n' }, async (app) => {
    const p = textOf((await get(app.port, '/career/applications')).body);
    assert.match(p, /1 of 1 application\b/);
    assert.match(p, /Low Co/);
  });
});

test('qa r2: statuses that differ only by case link to each other and one line counts both', async () => {
  await withData({ 'career/data/applications.md': CH + '| 1 | 2026-12-01 | Co1 | | Dev | 4/5 | In review | | | |\n| 2 | 2026-12-01 | Co2 | | Dev | 4/5 | In Review | | | |\n' }, async (app) => {
    const r = await get(app.port, '/career/applications?status=In%20review');
    assert.match(r.body, /Co1/);
    assert.match(r.body, /Co2/);
    const dash = (await get(app.port, '/career')).body;
    assert.equal((dash.match(/applications\?status=/g) ?? []).length, 1);
    assert.match(textOf(dash), /In review 2/);
  });
});

test('qa r2: a duplicate application number is warned about and reaches only the first row', async () => {
  const files = {
    'career/data/applications.md': CH + '| 1 | 2026-12-01 | First Co | | Dev | 4/5 | Applied | | | |\n| 1 | 2026-12-02 | Second Co | | Dev | 4/5 | Applied | | | |\n| x | 2026-12-03 | Third Co | | Dev | 4/5 | Applied | | | |\n',
    'career/data/follow-ups.md': '| appNum | date | channel |\n|---|---|---|\n| 1 | 2026-12-04 | email |\n',
  };
  await withData(files, async (app) => {
    for (const path of ['/career', '/career/applications']) {
      const p = textOf((await get(app.port, path)).body);
      assert.match(p, /2 rows share number 1: only the first opens on its own page\./, path);
      assert.match(p, /1 row has no valid number, so it has no own page and no follow-up\./, path);
    }
    const list = (await get(app.port, '/career/applications')).body;
    assert.equal((list.match(/class="row-link" href="\/career\/applications\/1"/g) ?? []).length, 1);
    const page = textOf((await get(app.port, '/career/applications/1')).body);
    assert.match(page, /First Co/);
    assert.match(page, /Another row also uses this number\./);
    const dash = textOf((await get(app.port, '/career')).body);
    assert.equal((dash.match(/Follow-up sent/g) ?? []).length, 1);
  });
});

test('qa r2: a follow-up log row with an unreadable date is reported on the dashboard', async () => {
  const fu = '| appNum | date | channel |\n|---|---|---|\n| 1 | 2026-12-04 | email |\n| 1 | soon | email |\n| 1 | 2026-02-30 | email |\n';
  await withData({ 'career/data/applications.md': CH + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | | |\n', 'career/data/follow-ups.md': fu }, async (app) => {
    assert.match(textOf((await get(app.port, '/career')).body), /2 follow-up log rows have an unreadable date and were skipped\./);
  });
});

test('qa r2: a report file name with an impossible date is not given that date', async () => {
  const files = { 'career/data/applications.md': CH + '| 1 | 2026-12-01 | Alpha Co | | Dev | 4/5 | Applied | | 1 | |\n', 'career/reports/001-alpha-2026-11-99.md': '# Odd date report\n' };
  await withData(files, async (app) => {
    const p = textOf((await get(app.port, '/career')).body);
    assert.doesNotMatch(p.slice(p.indexOf('Recent activity'), p.indexOf('Score distribution')), /Odd date report/);
    assert.doesNotMatch(p, /2026-11-99/);
  });
});
