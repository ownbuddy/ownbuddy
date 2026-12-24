// Hostile shapes (long runs of spaces, newlines, repeated marks) fed to every reader and renderer that
// uses text patterns. Each call must finish in under 1500 ms, at 80 KB and at 400 KB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';
import { renderMarkdown, clean, sections, sectionGroup, bullets, tables } from '../src/md.mjs';
import { readTracker } from '../src/data/tracker.mjs';
import { readFollowUps, followupsDue } from '../src/data/follow-ups.mjs';
import { upcomingInterviews } from '../src/data/interviews.mjs';
import { latestReports, reportsSince, findReport } from '../src/data/reports.mjs';
import { readReminders, groupReminders } from '../src/data/reminders.mjs';
import { inboxItems } from '../src/pages/home.mjs';
import { parseLetters } from '../src/data/letters.mjs';
import { parseLearning } from '../src/data/learn.mjs';
import { parsePeople } from '../src/data/people.mjs';
import { parseCsvDetailed } from '../src/csv.mjs';
import { loadExpenses } from '../src/data/expenses.mjs';
import { parseProjectMap } from '../src/project-map.mjs';
import { recentActivity } from '../src/data/activity.mjs';
import { readInbox } from '../src/data/inbox.mjs';
import { parseReport } from '../src/data/report-sections.mjs';
import { csvCell, toCsv, csvRows } from '../src/data/csv-export.mjs';
import { parseStatusLog } from '../src/data/status-log.mjs';
import { mergeHistory } from '../src/data/history.mjs';
import { parseCadence, viewCadence, pressingSentence } from '../src/data/cadence.mjs';
import { markText } from '../src/mask.mjs';
import { contactFields, cvBlocks, cleanPhone, cleanUrl } from '../src/data/apply-fields.mjs';

// Room for a slow or busy computer (304 ms once on GitHub, 485 ms once on a busy Mac). A pattern that really
// goes wrong takes many seconds at this size, so this limit still catches it.
const LIMIT_MS = 1500;
const SIZES = [80_000, 400_000];

const sp = (n) => ' '.repeat(n);
// Each shape makes a (possibly multi line) hostile text of about n characters.
const SHAPES = {
  'hash then spaces': (n) => `#${sp(n)}`,
  'hash, word, spaces, word': (n) => `# a${sp(n)}b`,
  'hash, word, spaces': (n) => `# a${sp(n)}`,
  'dash then spaces then word': (n) => `-${sp(n)}x`,
  'dash, word, spaces, word': (n) => `- x${sp(n)}y`,
  'dash, word, spaces': (n) => `- x${sp(n)}`,
  'number then spaces': (n) => `1.${sp(n)}x`,
  'number, word, spaces, word': (n) => `1. x${sp(n)}y`,
  'pipe then spaces': (n) => `|${sp(n)}-`,
  'pipe separator cells': (n) => `|${' -'.repeat(n / 2)}x`,
  'pipes and spaces': (n) => `${'| '.repeat(n / 2)}-`,
  'score mark, spaces, word, spaces, word': (n) => `**Score:**${sp(n)}x${sp(n)}y`,
  'score mark, spaces': (n) => `**Score:**${sp(n)}`,
  'unclosed link target': (n) => `${'[a]('.repeat(n / 4)}`,
  'link with long unclosed target': (n) => `[a](${'x'.repeat(n)}`,
  'brackets and parens': (n) => `${'](' .repeat(n / 2)}`,
  'many open brackets': (n) => `${'['.repeat(n)}`,
  'bold marks': (n) => `${'**a '.repeat(n / 4)}`,
  'backticks': (n) => `${'`a'.repeat(n / 4)}`,
  'run of newlines': (n) => `${'\n'.repeat(n / 4)}x`,
  'keywords without a date': (n) => `${'call '.repeat(n / 5)}`,
  'keywords then a date': (n) => `${'interview '.repeat(n / 10)} 2026-12-12`,
  'open parens': (n) => `${'('.repeat(n)})x`,
  'comma then spaces': (n) => `,${sp(n)}`,
  'colon runs': (n) => `${': '.repeat(n / 2)}`,
  'digits': (n) => '1'.repeat(n),
  'tabs and spaces': (n) => `-${'\t '.repeat(n / 2)}x`,
};

const one = (h) => h.replace(/[\r\n]+/g, ' ');

// Readers that need files call timed(() => ...) so that writing the files is not counted.
let spent = null;
function timed(f) {
  const t0 = performance.now();
  try { return f(); } finally { spent = (spent ?? 0) + performance.now() - t0; }
}

// Runs fn(hostile) for every shape and size; fails when any call is slower than the limit.
function check(label, fn) {
  test(`slow patterns: ${label} stays under ${LIMIT_MS} ms on every hostile shape`, () => {
    let worst = { ms: 0, shape: '', size: 0 };
    for (const n of SIZES) {
      for (const [shape, make] of Object.entries(SHAPES)) {
        const h = make(n);
        spent = null;
        const t0 = performance.now();
        fn(h);
        const ms = spent ?? performance.now() - t0;
        if (ms > worst.ms) worst = { ms, shape, size: n };
        assert.ok(ms < LIMIT_MS, `${label}: "${shape}" at ${n} took ${ms.toFixed(0)} ms`);
      }
    }
    console.log(`slow-patterns timing: ${label} worst ${worst.ms.toFixed(1)} ms ("${worst.shape}", ${worst.size})`);
  });
}

// Writes files into a fresh temp data folder, runs fn(dataDir), always cleans up.
function withData(files, fn) {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, files);
    return fn(t.dataDir);
  } finally { t.cleanup(); }
}

const TRACKER_HEAD = '| # | Date | Company | Status | Report | Notes |\n|---|---|---|---|---|---|\n';

check('renderMarkdown', (h) => { renderMarkdown(`${h}\n\n# T ${one(h)}\n\n- ${one(h)}\n\n${TRACKER_HEAD}| 1 | x | ${one(h)} | y | z | w |\n`); });
check('clean', (h) => { clean(h); clean(one(h)); });
check('sections, sectionGroup, bullets, tables', (h) => {
  const text = `## Open\n${h}\n## Other\n${h}\n### Sub ${one(h)}\n- ${one(h)}\n${TRACKER_HEAD}| 1 | ${one(h)} | a | b | c | d |\n`;
  sections(text); sectionGroup(text, 'open'); bullets(text); tables(text);
});

check('readTracker and upcomingInterviews', (h) => withData({
  'career/data/applications.md': `${TRACKER_HEAD}| 1 | 2026-12-09 | Co | Interview | ${one(h)} | ${one(h)} |\n| 2 | 2026-12-09 | Co ${one(h)} | Applied | [x](reports/002-${one(h)} | call ${one(h)} |\n\n${h}\n`,
  'career/data/active-interviews.md': `| Company | Role | Date/Time | Round |\n|---|---|---|---|\n| ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} |\n${h}\n`,
}, (dir) => {
  timed(() => upcomingInterviews(dir, readTracker(dir), TODAY));
}));

// One variant per check keeps each file under the 5 MB limit even for the biggest shape.
const FU_HEAD = '| appNum | date | channel | contact | notes |\n|---|---|---|---|---|\n';
const FU_VARIANTS = {
  'log table cells': (h) => `${FU_HEAD}| 1 | 2026-12-07 | ${one(h)} | ${one(h)} | ${one(h)} |\n`,
  'raw hostile text': (h) => `${FU_HEAD}${h}\n`,
  'pin line': (h) => `- next #1 2026-12-20${one(h)}\n- next #1 2026-12-20 (set${one(h)}\n`,
  'bullet line': (h) => `- ${one(h)}\n* cleared #1 2026-12-01${one(h)}\n`,
};
for (const [name, make] of Object.entries(FU_VARIANTS)) {
  check(`readFollowUps, followupsDue and recentActivity (${name})`, (h) => withData({ 'career/data/follow-ups.md': make(h) }, (dir) => {
    timed(() => {
      const fu = readFollowUps(dir);
      const rows = [{ num: 1, date: '2026-12-01', company: 'Co', role: 'R', status: 'Applied', notes: '' }];
      followupsDue(rows, fu, TODAY);
      recentActivity(rows, fu, [], TODAY);
    });
  }));
}

check('reports: title, score, latestReports, reportsSince, findReport', (h) => withData({
  'career/reports/001-first-2026-12-01.md': `${h}\n# Title\n**Score:** 4/5\n`,
  'career/reports/002-second-2026-12-02.md': `# ${one(h)}\n\n**Score:**${one(h)}\n\n${h}\n`,
  'career/reports/003-third-2026-12-03.md': `${h}\n`,
}, (dir) => {
  timed(() => {
    latestReports(dir);
    reportsSince(dir, '2026-11-09');
    for (const n of [1, 2, 3]) {
      const r = findReport(dir, { reportNum: n });
      if (r.state === 'ok') renderMarkdown(r.text, { headingOffset: 2 });
    }
  });
}));

check('readReminders and groupReminders', (h) => withData({
  'reminders.md': `## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-10 | ${one(h)} | x | x | open | ${one(h)} |\n${h}\n\n## Done\n\n| Due | What | Module | Done on | Note |\n|---|---|---|---|---|\n| 2026-12-01 | ${one(h)} | x | 2026-12-02 | ${one(h)} |\n`,
}, (dir) => {
  timed(() => groupReminders(readReminders(dir).open, TODAY));
}));

check('Home inbox reader', (h) => {
  inboxItems(`## Open\n\n${h}\n- ${one(h)}\n* ${one(h)}\n1. ${one(h)}\n### ${one(h)}\n`);
});

check('letters', (h) => {
  parseLetters(`| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n| 2026-12-01 | ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} | open | ${one(h)} |\n${h}\n`, TODAY);
});

check('learn', (h) => {
  parseLearning(`## ${one(h)}\n\n| Topic | Next review |\n|---|---|\n| ${one(h)} | ${one(h)} |\n${h}\n`, TODAY);
});

check('people', (h) => {
  parsePeople(`| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n| ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} | ${one(h)} |\n${h}\n`, TODAY);
});

check('expenses', (h) => withData({
  'expenses/transactions.csv': `date,amount,currency,category,merchant,note\n2026-12-09,1.00,EUR,${one(h).replace(/,/g, ' ')},m,${one(h).replace(/,/g, ' ')}\n${one(h)}\n`,
}, (dir) => {
  parseCsvDetailed(`date,amount\n${one(h)},${one(h)}\n`);
  timed(() => loadExpenses(dir, TODAY));
}));

check('project map parse', (h) => {
  const m = one(h);
  parseProjectMap(`## 3. Modules\n\n| Module | Status |\n|---|---|\n| ${m} | working; ${m} Phase 4 |\n| b | ${m}; later in Phase 5 |\n\n## 6. Roadmap\n\n### Phase 1: ${m} ✅ (${m}), target ${m}\n\n### Phase 2: ${m}\n\n### Phase ${m}\n\n${h}\n`);
});

// Inbox reader: pipeline.md and scan-history.tsv. One variant per check keeps each file under 5 MB.
const INBOX_VARIANTS = {
  'raw hostile text': (h) => `## Pending\n\n${h}\n`,
  'checkbox lines': (h) => `## Pending\n\n- [ ] ${one(h)}\n- [!] https://example.com/a | ${one(h)} | ${one(h)}\n- [x] ${one(h)}\n`,
  'url first line': (h) => `## Pending\n\n- [ ] https://example.com/${one(h)} | note: ${one(h)} | posted: ${one(h)}\n`,
  'headings': (h) => `##${h}\n## Pending\n### ${one(h)}\n- [ ] ${one(h)}\n`,
  'labels': (h) => `## Pending\n\n- [ ] Co | Role | Berlin | posted:${one(h)} | trust:${one(h)} | yrs:${one(h)}\n`,
};
for (const [name, make] of Object.entries(INBOX_VARIANTS)) {
  check(`readInbox (${name})`, (h) => withData({
    'career/data/pipeline.md': make(h),
    'career/data/scan-history.tsv': `url\tfirst_seen\n${one(h)}\t2026-12-01\n${h}\n`,
  }, (dir) => { timed(() => readInbox(dir, TODAY)); }));
}

// Report sections reader: parseReport (and the small YAML reader it uses).
const FENCE = (body) => `# T\n\n## Technical\n\n### Machine Summary\n\n\`\`\`yaml\n${body}\n\`\`\`\n`;
const REPORT_VARIANTS = {
  'raw hostile text': (h) => h,
  'headings and header fields': (h) => `# ${one(h)}\n\n**URL:**${one(h)}\n**Score:**${one(h)}\n\n## A)${one(h)}\n${h}\n## Block B -${one(h)}\n`,
  'yaml keys and lists': (h) => FENCE(`score: ${one(h)}\nstrengths:\n  - ${one(h)}\nrequirement_importance:\n  - requirement: ${one(h)}\n    importance: high\n    match: ${one(h)}\n${h}`),
  'yaml quotes and comments': (h) => FENCE(`a: "${one(h)}\nb: '${one(h)}\nc: x #${one(h)}\nd:${one(h)}\n${': '.repeat(100)}`),
  'yaml unclosed fence': (h) => `## Technical\n\n### Machine Summary\n\n\`\`\`yaml\n${h}\n`,
};
for (const [name, make] of Object.entries(REPORT_VARIANTS)) {
  check(`parseReport (${name})`, (h) => { parseReport(make(h)); });
}

// CSV export: cell quoting, table text and the rows built from the tracker.
check('csv export: csvCell, toCsv and csvRows', (h) => withData({
  'career/reports/001-first-2026-12-01.md': `**URL:** https://example.com/${one(h)}\n\n${h}\n`,
}, (dir) => {
  csvCell(h); csvCell(one(h)); csvCell(`=${one(h)}`);
  toCsv(['a', 'b'], [[h, one(h)], [`"${one(h)}`, `,${one(h)}`]]);
  timed(() => csvRows(dir, [{ num: 1, date: '2026-12-01', company: one(h), role: one(h), scoreText: one(h), status: 'Applied', reportNum: 1, notes: '' }]));
}));

// Status log and History merge.
const SL_VARIANTS = {
  'raw hostile text': (h) => h,
  'cells': (h) => `1\t2026-12-01\t${one(h)}\t${one(h)}\tweb\t${one(h)}\n2\t${one(h)}\t-\tApplied\t${one(h)}\n`,
  'many tabs': (h) => `1${'\t'.repeat(h.length)}x\n#${h}\n`,
};
for (const [name, make] of Object.entries(SL_VARIANTS)) {
  check(`parseStatusLog and mergeHistory (${name})`, (h) => {
    const { entries } = parseStatusLog(make(h));
    mergeHistory(entries, [{ num: 1, company: one(h), role: one(h) }], [{ id: 'a', time: '2026-12-01T10:00:00Z', action: 'pdf', ok: true, sentence: one(h) }]);
  });
}

// Cadence reader: the shape check, search, sort and the sentence.
check('cadence reader', (h) => {
  const e = { num: 1, company: one(h), role: one(h), status: one(h), urgency: 'overdue', daysSinceApplication: 1, followupCount: 0 };
  const parsed = parseCadence({ error: one(h), entries: [e, { ...e, num: 2 }, { num: one(h) }] }, [{ num: 1, status: one(h) }]);
  const ok = parseCadence({ metadata: {}, entries: [e, { ...e, num: 2 }] }, [{ num: 1, status: one(h) }]);
  for (const sort of ['next', 'company', 'role', 'status', 'urgency']) viewCadence(ok.entries, { q: one(h).slice(0, 100), sort, dir: 'desc' });
  pressingSentence(ok.entries); void parsed;
});

// Apply fields: profile and cv.md text, phone and URL cleaning.
check('apply fields', (h) => {
  contactFields(`candidate:\n  full_name: "${one(h)}"\n  phone: ${one(h)}\n  linkedin: ${one(h)}\n  github: ${one(h)}\nlocation:\n  visa_status: ${one(h)}\n${h}\n`);
  contactFields(h);
  cvBlocks(`## Work Experience\n\n### ${one(h)}\n\n- ${one(h)}\n  - ${one(h)}\n1. ${one(h)}\n${h}\n\n## Education\n${h}\n`);
  cvBlocks(h);
  cleanPhone(h); cleanUrl(h); cleanUrl(one(h), { www: true });
});

// Mask matcher: pay words, money, emails, phones, IBANs and sentence splitting on hostile text.
check('markText (mask matcher)', (h) => {
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const text of [h, one(h), `${one(h)} 10% ${one(h)}`, `${one(h)}@${one(h)}`, `+${one(h)}1`, `DE12${one(h)}`, `${one(h)} EUR 5`]) {
    markText(text, esc);
  }
  markText(h, esc, { unit: 'whole', payWords: false });
});
