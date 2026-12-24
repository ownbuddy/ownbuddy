import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';

test('mask: /static/mask.js is served as JavaScript with no network or inline-eval code', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/static/mask.js');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /javascript/);
    assert.match(r.body, /ownbuddy-ui-mask/);
    assert.match(r.body, /mask-toggle/);
    assert.doesNotMatch(r.body, /fetch\(|XMLHttpRequest|eval\(|document\.write|http/);
  } finally { await app.close(); }
});

// ---------------------------------------------------------------------------------------------
// Task 8: whole-app acceptance. A made-up data folder holds every Scope 4 and 5 example; every page
// is loaded; what is left after the marked parts are cut out must hold none of it.

const FIXTURE = {
  'career/data/applications.md': `# Applications

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | Platform Engineer | 4.0/5 | Applied | x | [1](reports/001-example-co-2026-12-01.md) | Recruiter said salary 95-100k, call +49 170 1234567 |
| 2 | 2026-12-02 | Demo Inc | Compensation Analyst | 4.2/5 | Interview | x | x | phone call booked 2026-12-12 10:30; write to jane.doe@example.com |
| 3 | 2026-12-03 | Sample Ltd | Lead Engineer | 3.9/5 | Offer | x | x | IBAN DE89370400440532013000; 10% bonus; Offer: Base salary 85,000 |
| 4 | 2026-12-04 | Equity Partners | Data Analyst | 3.5/5 | Evaluated | x | | EUR 85k expected, 5,000 euro sign-on |
`,
  'career/data/pipeline.md': '# Pipeline\n\n## Pending\n\n- [ ] https://example.com/jobs/1 | Sample Co | Engineer | Berlin\n\n## Processed\n\n',
  'career/data/active-interviews.md': '# Active interviews\n\n| Company | Role | Round | Date/Time |\n|---|---|---|---|\n| Demo Inc | Compensation Analyst | Round 2 | 2026-12-12 10:30 |\n',
  'career/data/follow-ups.md': '# Follow-ups\n\n| Date | App | Channel | Contact | Notes |\n|---|---|---|---|---|\n| 2026-12-05 | 1 | email | hr@example.com | asked about the package of $120,000 |\n',
  'career/reports/001-example-co-2026-12-01.md': `# Evaluation: Example Co - Platform Engineer

**Date:** 2026-12-01
**URL:** https://jobs.example.com/platform-engineer
**Score:** 4.2/5
**Decision:** Apply

**Apply.** Strong match on infrastructure.

---

## A) Role Summary
Example Co builds payment tools. The team is small. Write to careers@example.com for questions.

## B) Match with CV
| Requirement | Importance | Match | Evidence |
|---|---|---|---|
| Kubernetes | high | strong | ran clusters |

## Salary
The range is 95-100k. Nothing else is known.

## Compensation
| Item | Value |
|---|---|
| Base salary | 85,000 |
| Joining bonus | €5,000 |

Joining bonus €5,000 due Friday. Call +49 30 1234 5678.

## Interview Plan
Ask about the stack and the team.
`,
  'career/interview-prep/example-co/prep.md': '# Prep\n\n## Salary\nAsk for 95-100k.\n\n## Questions\nWhat does the team build?\n',
  'career/output/cv-example-001.pdf': '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n',
  'learning/index.md': `# Learning index

## Topics
| Topic | Level | Notes |
|---|---|---|
| Graphs | basics | negotiating a raise of 5% |

## Questions
| Question | Topic | Next review |
|---|---|---|
| What is a graph? | Graphs | 2026-12-09 |
`,
  'learning/topics/graphs.md': '# Graphs\n\nNodes and edges. Stock options are not graphs.\n',
  'learning/questions/what-is-a-graph.md': '# What is a graph?\n\nA set of nodes and edges.\n',
  'letters/register.md': `| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |
|---|---|---|---|---|---|---|---|
| 2026-12-01 | Sample Authority | Bonus statement 1,200 EUR | 1 | Reply to office@example.com | 2026-12-15 | open | originals/form.md |
`,
  'reminders.md': `# Reminders

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-11 | Joining bonus €5,000 due Friday | career | manual | open | |
| 2026-12-10 | Call Sample Ltd | career | manual | open | ring +49 30 1234 5678 |
| 2026-12-14 | Pay invoice 120 EUR | expenses | manual | open | IBAN DE89 3704 0044 0532 0130 00 |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
| 2026-11-30 | Finished thing | career | 2026-11-30 | ok |
`,
  'expenses/transactions.csv': 'date,amount,currency,category,merchant,note,source\n2026-12-01,7.80,EUR,Food,Shop A,,manual\n2026-12-02,1234.56,EUR,Travel,Rail,"ticket, return",manual\n',
  'expenses/recurring.md': '# Recurring\n\n- Example subscription, 5.00 EUR monthly\n',
  'people/people.md': `| Name | Relation | Birthday | Notes | Gift ideas | Last contact |
|---|---|---|---|---|---|
| Ann Example | friend | 12-10 | mail ann@example.com, phone +49 151 2345 6789 | book | 2026-11-01 |
`,
};
const FIXTURE_ROOT = {
  'project/PROJECT-MAP.md': readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8'),
  'project/status.md': '# Status\n\n## Current milestone\nSample milestone. Budget is 5,000 euro. Salary talks are paused.\n',
  'project/founder-inbox.md': '# Founder inbox\n\n## Open\n\nNothing open.\n',
  'project/decisions.md': '# Decisions\n\n- 2026-12-09 Sample decision.\n',
  'project/team-log/2026-12-09.md': '### 14:05 PM to tech-lead\nTask: sample.\n',
};

const ROUTES = ['/', '/career', '/career/applications', '/career/applications?q=x&sort=score', '/career/applications/1',
  '/career/applications/2', '/career/applications/3', '/career/applications/4', '/career/inbox', '/career/inbox?tab=all',
  '/career/compare?n=1&n=2&n=3', '/career/follow-ups', '/career/history', '/career/runs', '/career/settings', '/career/cv',
  '/career/scan', '/career/apply-helper', '/career/analytics', '/career/analytics?view=progress', '/career/portals',
  '/career/documents', '/career/assistant', '/career/applications/1/cv-studio', '/career/applications/1/cover-draft',
  '/learn', '/letters', '/reminders', '/expenses', '/people', '/people/ann-example', '/people/ann-example/gifts', '/project'];

// Strings that must never show outside a mark. Each is searched with spaces and tags ignored.
const SECRETS = ['€5,000', '5,000 euro', '95-100k', '85,000', '85k', '$120,000', '120 EUR', '1,200 EUR', '+49 170 1234567',
  '+49 30 1234 5678', '+49 151 2345 6789', 'jane.doe@example.com', 'careers@example.com', 'hr@example.com', 'ann@example.com',
  'office@example.com', 'DE89370400440532013000', 'DE89 3704 0044 0532 0130 00', '7.80', '1234.56', '1,234.56', '5.00 EUR',
  'Joining bonus', 'Base salary', 'Budget is', 'raise of 5%'];
const PAY_WORD = /(?<![\p{L}\p{N}_])(?:salary|bonus|joining|sign-on|compensation|raise|equity|stock options|package|gehalt|vergütung)(?![\p{L}\p{N}_])/iu;
// Names that may keep a pay word because they sit in a name column (Scope 5).
const NAME_OK = ['Compensation Analyst', 'Equity Partners'];
const SKIP_TEXT = new Set(['script', 'style', 'textarea', 'option', 'title']);
const NO_MARK_IN = new Set(['textarea', 'option', 'title', 'script', 'style', 'text', 'tspan', 'textpath']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line']);

const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e]));

// Walks the page. Returns { visible: text outside marks, marks: [text of each mark], problems: [...] }.
function scan(page) {
  const out = { visible: '', marks: [], problems: [] };
  const stack = [];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  let m;
  let markText = '';
  while ((m = re.exec(page))) {
    if (m[4] !== undefined) {
      const t = decode(m[4]);
      if (stack.some((e) => e.sens || e.block)) markText += t;
      else if (!stack.some((e) => SKIP_TEXT.has(e.name))) out.visible += t;
      continue;
    }
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    if (m[1]) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].name !== name) i--;
      if (i >= 0) {
        const closed = stack.splice(i);
        if (closed[0].sens) { out.marks.push(markText); markText = ''; }
      }
      out.visible += ' ';
      continue;
    }
    const attrs = m[3];
    const cls = (/\bclass\s*=\s*"([^"]*)"/.exec(attrs)?.[1] ?? '').split(/\s+/);
    for (const [, , v] of attrs.matchAll(/\s([\w:-]+)\s*=\s*"([^"]*)"/g)) {
      if (/sens/.test(v) && /&lt;|<span/.test(v)) out.problems.push(`mark inside an attribute: ${v.slice(0, 60)}`);
    }
    const sens = cls.includes('sens');
    const block = cls.includes('sens-block');
    if (sens) {
      if (stack.some((e) => e.sens)) out.problems.push('nested mark');
      const bad = stack.find((e) => NO_MARK_IN.has(e.name));
      if (bad) out.problems.push(`mark inside <${bad.name}>`);
    }
    if (!VOID.has(name) && !attrs.trimEnd().endsWith('/')) stack.push({ name, sens, block });
    out.visible += ' ';
  }
  return out;
}

const squash = (s) => s.replace(/\s+/g, ' ');

test('mask pages: every route keeps every Scope 4 and 5 example inside a mark', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, FIXTURE);
  writeFiles(t.rootDir, FIXTURE_ROOT);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  const marksSeen = new Set();
  try {
    for (const p of ROUTES) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      // header pieces on every page
      assert.match(r.body, /id="mask-toggle"/, p);
      assert.match(r.body, /class="mask-flag"/, p);
      assert.match(r.body, /<script src="\/static\/mask\.js"><\/script>[\s\S]*<\/head>/, p);
      const s = scan(r.body);
      assert.deepEqual(s.problems, [], `${p}: ${s.problems.join('; ')}`);
      let visible = squash(s.visible);
      for (const n of NAME_OK) visible = visible.split(n).join('NAME');
      for (const secret of SECRETS) {
        assert.ok(!visible.includes(secret), `${p}: "${secret}" is visible outside a mark`);
      }
      const hit = PAY_WORD.exec(visible);
      assert.equal(hit, null, `${p}: pay word "${hit?.[0]}" visible near "${visible.slice(Math.max(0, (hit?.index ?? 0) - 40), (hit?.index ?? 0) + 60)}"`);
      for (const m of s.marks) marksSeen.add(squash(m));
    }
  } finally { await app.close(); t.cleanup(); }
  const seen = [...marksSeen].join(' | ');
  // each example really was marked somewhere (not just missing from the pages)
  for (const must of ['Joining bonus €5,000 due Friday', '95-100k', 'Base salary', '85,000', 'jane.doe@example.com',
    '+49 170 1234567', 'DE89370400440532013000', 'ann@example.com', '7.80']) {
    assert.ok(seen.includes(must), `no mark holds "${must}"`);
  }
  for (const marks of marksSeen) assert.ok(marks.length > 0);
});

test('mask pages: dates, scores, report numbers, company names and job titles stay outside marks', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, FIXTURE);
  writeFiles(t.rootDir, FIXTURE_ROOT);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const expect = {
      '/career/applications': ['Example Co', 'Platform Engineer', 'Demo Inc', 'Compensation Analyst', 'Equity Partners', 'Lead Engineer', '3.9', '2026-12-02'],
      '/career/applications/1': ['Example Co', 'Platform Engineer', '2026-12-01'],
      '/reminders': ['Call Sample Ltd', '2026-12-11', '2026-12-10', 'Finished thing'],
      '/people': ['Ann Example'],
      '/letters': ['Sample Authority', '2026-12-15'],
      '/expenses': ['Shop A'],
    };
    for (const [p, words] of Object.entries(expect)) {
      const r = await get(app.port, p);
      const s = scan(r.body);
      const visible = squash(s.visible);
      for (const w of words) {
        assert.ok(visible.includes(w), `${p}: "${w}" should stay visible`);
      }
    }
  } finally { await app.close(); t.cleanup(); }
});

test('mask pages: the page scanner itself sees leaks, nesting and marks in forbidden places', () => {
  const ok = scan('<p>Hello <span class="sens"><span>salary 85k</span></span> there</p>');
  assert.equal(squash(ok.visible).includes('85k'), false);
  assert.deepEqual(ok.problems, []);
  assert.equal(squash(scan('<p>salary 85k</p>').visible).includes('85k'), true);
  assert.ok(scan('<span class="sens"><span class="sens"><span>x</span></span></span>').problems.includes('nested mark'));
  assert.ok(scan('<textarea><span class="sens"><span>x</span></span></textarea>').problems.some((p) => /textarea/.test(p)));
  assert.ok(scan('<input value="&lt;span class=&quot;sens&quot;&gt;">').problems.length > 0);
});
