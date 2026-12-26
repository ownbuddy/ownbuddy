import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, writeFiles } from './helpers.mjs';

const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | Acme Example | Engineer | 4.2/5 | Applied | | [001](reports/001-acme-2026-12-01.md) | first note |
| 2 | 2026-12-02 | Beta Example | Analyst | 3.0/5 | Applied | | | |
| 3 | 2026-12-03 | Gamma Example | Writer | 3.5/5 | Applied | | [003](reports/003-gamma-2026-12-03.md) | |
| 4 | 2026-12-03 | Delta Example | Writer | 3.5/5 | Interview | | [004](reports/004-delta-2026-12-03.md) | |
`;
const FOLLOW = `# Follow-ups

| appNum | date | channel | contact | notes |
|---|---|---|---|---|
| 1 | 2026-12-05 | email | hr@example.com | sent a nudge |

- next #1 2026-12-20 (set 2026-12-06)
`;
const INTERVIEWS = `| Company | Role | Date/Time | Round |
|---|---|---|---|
| Acme Example | Engineer | 2026-12-12 9:30 | Phone |
| Other Example | Engineer | 2026-12-12 10:00 | Phone |
`;
const REPORT = `# Report for Acme

Body text <script>alert(1)</script> and [a link](https://example.com/x).
`;

// A made-up answer of the follow-up script for job 1.
const scriptSays = (date, picked = null) => ({ clear() {}, companyHistory: async () => ({ ok: false, message: 'none' }), keywordMatch: async () => ({ ok: false, message: 'none' }),
  followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [{ num: 1, company: 'Acme Example', role: 'Engineer', status: 'Applied',
    urgency: 'waiting', nextFollowupDate: date, nextOverride: picked, daysSinceApplication: 5, followupCount: 1 }] } }) });

async function setup(extra = {}, opts = {}) {
  const app = await startApp(opts);
  writeFiles(app.temp.dataDir, {
    'career/data/applications.md': TRACKER,
    'career/data/follow-ups.md': FOLLOW,
    'career/data/active-interviews.md': INTERVIEWS,
    'career/reports/001-acme-2026-12-01.md': REPORT,
    'career/reports/004-delta-2026-12-03.md': 'x',
    ...extra,
  });
  return app;
}

test('detail shows row, follow-ups, interview and escaped report', async () => {
  const app = await setup({}, { scriptReads: scriptSays('2026-12-20', '2026-12-20') });
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.equal(r.status, 200);
    assert.match(r.body, /Acme Example/);
    assert.match(r.body, /first note/);
    assert.match(r.body, /sent a nudge/);
    assert.match(r.body, /Pinned date: 2026-12-20 \(set 2026-12-06\)/);
    assert.match(r.body, /Next follow-up: 2026-12-20 \(pinned date\)/);
    assert.match(r.body, /2026-12-12/);
    assert.match(r.body, /09:30/);
    assert.doesNotMatch(r.body, /Other Example/);
    assert.match(r.body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(r.body, /<script>alert/);
    assert.match(r.body, /a link/);
    assert.doesNotMatch(r.body, /href="https:\/\/example\.com/);
    assert.match(r.body, /href="\/career\/applications"/);
    assert.match(r.body, /href="\/career"/);
    assert.doesNotMatch(r.body, /localhost:3000|job-search/);
    assert.equal((await get(app.port, '/career/applications/0001')).status, 200);
  } finally { await app.close(); }
});

test('no report linked, missing file, too big', async () => {
  const app = await setup();
  try {
    assert.match((await get(app.port, '/career/applications/2')).body, /No report linked/);
    assert.match((await get(app.port, '/career/applications/3')).body, /The report file was not found/);
    writeFileSync(join(app.temp.dataDir, 'career/reports/004-delta-2026-12-03.md'), Buffer.alloc(5 * 1024 * 1024 + 10, 97));
    const r = await get(app.port, '/career/applications/4');
    assert.equal(r.status, 200);
    assert.match(r.body, /too big to show/);
    assert.match(r.body, /004-delta-2026-12-03\.md/);
  } finally { await app.close(); }
});

test('unknown number gives 404', async () => {
  const app = await setup();
  try {
    const r = await get(app.port, '/career/applications/99');
    assert.equal(r.status, 404);
    assert.match(r.body, /No application with number 99/);
  } finally { await app.close(); }
});

test('works with no tracker at all', async () => {
  const app = await startApp();
  try {
    assert.equal((await get(app.port, '/career/applications/1')).status, 404);
  } finally { await app.close(); }
});

test('pin no longer in force says so; two applications at one company match by number', async () => {
  const tracker = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-01 | Acme Example | Engineer | 4/5 | Applied | | | |
| 2 | 2026-12-01 | Acme Example | Analyst | 4/5 | Interview | | | phone call booked 2026-12-12 9:30 |
`;
  const follow = `| appNum | date | channel | contact | notes |
|---|---|---|---|---|
| 1 | 2026-12-07 | email | hr@example.com | nudge |

- next #1 2026-12-20 (set 2026-12-06)
`;
  const app = await startApp({ scriptReads: scriptSays('2026-12-14') });
  try {
    writeFiles(app.temp.dataDir, { 'career/data/applications.md': tracker, 'career/data/follow-ups.md': follow });
    const a = await get(app.port, '/career/applications/1');
    assert.match(a.body, /Pinned date: 2026-12-20 \(not used: a follow-up was logged after its set date\)/);
    assert.doesNotMatch(a.body, /09:30/);
    const b = await get(app.port, '/career/applications/2');
    assert.match(b.body, /09:30/);
  } finally { await app.close(); }
});

test('detail: report headings sit below the Report heading, small tables do not stack', async () => {
  const app = await setup();
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.match(r.body, /<summary>Report<\/summary>[\s\S]*<h3 class="private">Report for Acme<\/h3>/);
    assert.doesNotMatch(r.body, /<h1>Report for Acme/);
    const details = r.body.slice(r.body.indexOf('<summary>Details'), r.body.indexOf('<summary>Follow-ups'));
    assert.match(details, /<table>/);
    assert.doesNotMatch(details, /class="stack"/);
  } finally { await app.close(); }
});

// ---- A9: verdict box, folded sections, keyword and company boxes, PDF links
import { makeFakeRoot } from './fake-job-search.mjs';

const RICH = (score, url = 'https://example.com/job') => `# Report for Acme

**URL:** ${url}
**Archetype:** Platform
**Score:** ${score}/5
**Legitimacy:** High Confidence

## A) Role Summary
Role summary text here.

## B) CV Match
CV match text here.

## C) Level Strategy
Level text here.

## Verdict (lead)
Apply because the fit is strong.

## Machine Summary
\`\`\`yaml
archetype: Platform
\`\`\`
`;

async function richSetup(score, mode = 'ok', extra = {}, url) {
  const fake = makeFakeRoot();
  fake.setMode(mode);
  const app = await startApp({ dataDir: fake.dataDir, rootDir: fake.root });
  writeFiles(fake.dataDir, {
    'career/data/applications.md': TRACKER,
    'career/reports/001-acme-2026-12-01.md': RICH(score, url),
    ...extra,
  });
  return { app, fake };
}

test('verdict box above the apply line, folds, keyword and company boxes, link rules', async () => {
  const { app, fake } = await richSetup('4.2');
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.equal(r.status, 200);
    assert.match(r.body, /verdict-good/);
    assert.match(r.body, /Above the apply line of 4\.0/);
    assert.match(r.body, /href="https:\/\/example\.com\/job" target="_blank" rel="noopener noreferrer"/);
    assert.match(r.body, /<details class="fold"><summary>[^]*?CV Match/);
    assert.doesNotMatch(r.body, /<details class="fold" open>/);
    assert.ok(r.body.indexOf('Technical details') > r.body.indexOf('Level Strategy'));
    assert.match(r.body, /3 of 4 keywords of the job posting found in your CV/);
    assert.match(r.body, /Kubernetes/);
    assert.match(r.body, /silent-on-you/);
    assert.match(r.body, /Score methodology/);
    assert.match(r.body, /href="\/career\/inbox"/); // shared menu
    assert.doesNotMatch(r.body, /\/pdf\/cv/);
    assert.equal(fake.calls().length, 3); // keywords, company history and the check-in date
  } finally { await app.close(); }
});

test('below the apply line, and a non https link is not shown', async () => {
  const { app } = await richSetup('3.2', 'ok', {}, 'http://example.com/job');
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.match(r.body, /verdict-bad/);
    assert.match(r.body, /Below the apply line of 4\.0/);
    assert.doesNotMatch(r.body, /example\.com\/job/);
  } finally { await app.close(); }
});

test('failed scripts give friendly notes and the page still builds', async () => {
  const { app } = await richSetup('4.2', 'fail');
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.equal(r.status, 200);
    assert.match(r.body, /Keyword coverage is not available right now/);
    assert.match(r.body, /Company history is not available right now/);
    assert.match(r.body, /Follow-ups/);
  } finally { await app.close(); }
});

test('PDF links appear only when the file exists', async () => {
  const { app } = await richSetup('4.2', 'ok', {
    'career/data/pdf-index.tsv': '1\toutput/cv-001-acme.pdf\t\t\t\tcv\n',
    'career/output/cv-001-acme.pdf': '%PDF-1.4 fake',
  });
  try {
    const r = await get(app.port, '/career/applications/1');
    assert.match(r.body, /href="\/career\/applications\/1\/pdf\/cv"/);
    assert.doesNotMatch(r.body, /href="[^"]*\/pdf\/cover/);
    assert.match(r.body, /href="\/career\/applications\/1\/pdf\/cv\/download"/);
    assert.match(r.body, /<span class="btn btn-secondary is-disabled" aria-disabled="true"[^>]*>View cover letter/);
    assert.match(r.body, /target="_blank" rel="noopener noreferrer">View tailored CV/);
  } finally { await app.close(); }
});

test('without a report: no verdict box, no keyword run, notes shown', async () => {
  const { app, fake } = await richSetup('4.2');
  try {
    const r = await get(app.port, '/career/applications/2');
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.body, /class="verdict/);
    assert.match(r.body, /No report to check keywords against/);
    assert.equal(fake.calls().filter((c) => c.script === 'keyword-match.mjs').length, 0);
  } finally { await app.close(); }
});

test('header comes before the verdict card; status form posts back to this page; no old change box', async () => {
  const { app } = await richSetup('4.2', 'ok', {});
  try {
    const r = await get(app.port, '/career/applications/1');
    const b = r.body;
    assert.ok(b.indexOf('class="page-head app-head"') < b.indexOf('class="verdict'));
    assert.match(b, /href="\/career\/applications">[^]*?Pipeline<\/a>/);
    assert.match(b, /#1<\/p>/);
    assert.match(b, /class="avatar av-\d avatar-lg"/);
    assert.match(b, /<form method="post" action="\/career\/do\/status"[^>]*>[^]*?name="back" value="\/career\/applications\/1"[^]*?>Change<\/button>/);
    assert.match(b, /href="\/career\/applications\/1\/apply"/);
    assert.match(b, /No tailored CV yet/);
    assert.match(b, /Mark PDF ready/);
    assert.match(b, /ATS keyword coverage/);
    assert.doesNotMatch(b, /Change this application/);
    assert.doesNotMatch(b, /style=/);
    assert.ok(b.indexOf('Danger zone') > b.indexOf('Score methodology'));
    assert.match(b, /action="\/career\/do\/delete"/);
  } finally { await app.close(); }
});

test('PDF ready mark replaces the Mark PDF ready button; a shared number switches Delete off', async () => {
  const app = await startApp();
  try {
    writeFiles(app.temp.dataDir, {
      'career/data/applications.md': TRACKER.replace('| 4.2/5 | Applied | |', '| 4.2/5 | Applied | ✅ |') + '| 1 | 2026-12-04 | Dup Example | Clerk | 3.0/5 | Applied | | | |\n',
      'career/reports/001-acme-2026-12-01.md': REPORT,
    });
    const r = await get(app.port, '/career/applications/1');
    assert.match(r.body, /PDF ready/);
    assert.doesNotMatch(r.body, /Mark PDF ready/);
    assert.doesNotMatch(r.body, /action="\/career\/do\/delete"/);
    assert.match(r.body, /deleting by number is switched off/);
  } finally { await app.close(); }
});

test('report: Match with CV table with marks, Gaps list, folded sections with previews, top actions', async () => {
  const text = `# Report\n\n**Score:** 4.4/5\n**Archetype:** Platform Engineer\n\n## Role Summary\nA short summary line.\n\n## B) Match with CV\n| Requirement | Importance | Match | JD signal | Evidence / gap |\n|---|---|---|---|---|\n| TypeScript <b> | critical | Strong | "TS" | 12 years |\n| Cypress | low_signal | Partial | "e2e" | none |\n| English | critical | N/A | "good" | ok |\n\n## Gaps\n1. **First gap** here.\n2. Second gap.\n\n## Level and Strategy\nLevel line.\n`;
  const app = await setup({ 'career/reports/001-acme-2026-12-01.md': text });
  try {
    const b = (await get(app.port, '/career/applications/1')).body;
    assert.match(b, /<h2>Match with CV<\/h2>/);
    assert.match(b, /badge badge-good">Strong/);
    assert.match(b, /badge badge-warn">Partial/);
    assert.match(b, /badge badge-neutral">N\/A/);
    assert.match(b, /TypeScript &lt;b&gt;/);
    assert.match(b, /<h2>Gaps<\/h2>[^]*?<ol>/);
    assert.match(b, /<summary>The job in short <span class="preview">A short summary line\./);
    assert.match(b, /<summary>Your level and how to present yourself/);
    assert.match(b, /Platform Engineer/);
    assert.match(b, /href="\/career\/applications\/\d+\/cv-studio"[^>]*>Review and customize/);
    assert.match(b, /href="\/career\/applications\/\d+\/cover-draft"[^>]*>Draft cover letter/);
    assert.equal((b.match(/Remove from tracker<\/button>/g) ?? []).length, 2);
    assert.ok(b.indexOf('Remove from tracker') < b.indexOf('class="verdict'));
    assert.ok(b.indexOf('ATS keyword coverage') > b.indexOf('<h2>Gaps</h2>'));
    assert.match(b, /What you already know about Acme Example/);
    assert.equal((b.match(/name="csrf"|name="_csrf"/g) ?? []).length >= 4, true);
  } finally { await app.close(); }
});
