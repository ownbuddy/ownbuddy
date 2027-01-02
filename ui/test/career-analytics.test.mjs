// Analytics, skill gaps, quiet companies and remove-a-logged-follow-up (task W8, part one). Made-up data only.
// The job-search scripts are the fake ones from fake-job-search.mjs; their canned answers are rewritten here.
import { forgetReads } from '../src/run/read-cache.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { computeProgressMetrics, computeStatsMetrics, generateInsights } from '../src/data/analytics.mjs';
import { progressModel, statsModel, rateOrNull } from '../src/data/analytics-model.mjs';
import { buildPipelineSankey, layoutSankey } from '../src/data/sankey.mjs';
import { skillGapModel } from '../src/data/skill-gaps.mjs';
import { quietModel } from '../src/data/quiet-companies.mjs';
import { barChart, columnChart, sankeyChart } from '../src/pages/svg-charts.mjs';
import { canonicalizeArchetype } from '../src/data/analytics-labels.mjs';
import { mainKinds } from '../src/pages/career-analytics.mjs';
import { enrichAnalyticsApplication } from '../src/data/analytics-enrich.mjs';
import { cvGapsSection } from '../src/pages/career-cv-gaps.mjs';
import { quietCompaniesSection, loggedFollowupsSection } from '../src/pages/career-follow-ups-extra.mjs';
import { readLoggedFollowups } from '../src/data/logged-followups.mjs';

const TOKEN = 'd'.repeat(64);
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });

const TRACKER = `# Applications

| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|-----|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example <script>alert(1)</script> Co | direct | Senior Backend Engineer | 4.6/5 | Interview | no | | remote, posted $150K |
| 2 | 2026-12-02 | Sample Ltd | direct | Data Engineer | 3.9/5 | Applied | no | | hybrid Berlin |
| 3 | 2026-12-03 | Third Co | direct | Support Agent | 2.8/5 | SKIP | no | | n |
| 4 | 2026-12-04 | Fourth Co | direct | Product Manager | 4.1/5 | Rejected | no | | n |
`;
const FOLLOWUPS = `# Follow-ups

| num | appNum | date | company | role | channel | contact | notes |
|---|---|---|---|---|---|---|---|
| 1 | 2 | 2026-12-03 | Sample Ltd | Data Engineer | Email | Pat Example | secret words |
| 2 | 1 | 2026-12-05 | Example Co | Backend Engineer | Phone | | |
`;

async function setup({ tracker = TRACKER, followups = FOLLOWUPS, look } = {}) {
  const f = makeFakeRoot();
  made.push(f.root);
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  if (tracker !== null) writeFileSync(join(f.dataDir, 'career', 'data', 'applications.md'), tracker);
  if (followups !== null) writeFileSync(join(f.dataDir, 'career', 'data', 'follow-ups.md'), followups);
  const answer = (file, obj) => { forgetReads(); writeFileSync(join(f.jobSearchDir, `answer-${file}.json`), JSON.stringify(obj)); };
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, scriptReads: { clear: () => {} }, ...(look ? { look } : {}) });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  return { f, app, post, answer, ctx: { rootDir: f.root, dataDir: f.dataDir, csrf: TOKEN }, close: () => app.close() };
}

test('rates with nothing applied are absent, not zero', () => {
  assert.equal(rateOrNull(0, 0), null);
  assert.equal(rateOrNull(0, 12), 0);
  const m = computeProgressMetrics([{ n: 1, status: 'Evaluated', score: 4.2, date: '2026-12-01' }]);
  assert.equal(m.responseRate, null);
  assert.equal(m.tracked, 1);
});

test('progress metrics use the history counts when given, and status words fold', () => {
  const apps = [{ n: 1, status: 'interview', score: '4.0/5' }, { n: 2, status: 'Rejected', score: 3 }, { n: 3, status: 'Applied', score: 5 }];
  const m = computeProgressMetrics(apps, { applied: 3, responded: 2, interviews: 2, offers: 0 });
  assert.deepEqual(m.funnel.map((s) => s.count), [3, 3, 2, 2, 0]);
  assert.equal(m.activeApps, 2);
  assert.equal(m.topScore, 5);
  assert.equal(progressModel(null).reason, 'no-core');
  assert.equal(progressModel({}).reason, 'no-data');
});

test('stats metrics and insights come out of made-up rows; patterns below the threshold are a result, not an error', () => {
  const apps = [
    { n: 1, status: 'Applied', score: 4.5, role: 'Senior AI Engineer', archetype: 'AI engineer', workMode: 'Remote', location: 'Berlin', payMax: 150000, paySource: 'POSTED' },
    { n: 2, status: 'Applied', score: 3.2, role: 'Junior Analyst', archetype: 'Data analytics', workMode: 'Hybrid', location: 'Berlin', payMax: 90000, paySource: 'est' },
  ];
  const s = computeStatsMetrics(apps);
  assert.equal(s.locations[0].label, 'Berlin');
  assert.equal(s.pay.count, 2);
  assert.ok(generateInsights(s).length >= 2);
  assert.equal(statsModel({ error: 'Not enough data', current: 3, threshold: 5 }).state, 'below-threshold');
  assert.equal(statsModel(null).state, 'unavailable');
});

test('sankey counts every row once and lays out ribbons', () => {
  const g = buildPipelineSankey([{ n: 1, status: 'Interview' }, { n: 2, status: 'Applied' }, { n: 3, status: 'SKIP' }, { n: 4, status: 'Rejected' }], [{ num: 4, from: 'Interview', to: 'Rejected' }]);
  assert.equal(g.total, 4);
  assert.equal(g.nodes.find((n) => n.id === 'rejectedInterview').value, 1);
  const l = layoutSankey(g);
  assert.ok(l.links.length >= 3 && l.links.every((k) => /^M/.test(k.d)));
});

test('charts use classes only and have a name for a screen reader', () => {
  const svg = barChart([{ label: 'A <b>', count: 3, pct: 60 }, { label: 'B', count: 2, pct: 40 }], { title: 'Chart' }).__html;
  assert.match(svg, /^<ul class="chart-list" aria-label="Chart">/);
  assert.ok(!/style=/.test(svg));
  assert.ok(!/A <b>/.test(svg));
  assert.ok(columnChart([{ label: 'W1', count: 2 }], { title: 'c' }).__html.includes('<rect'));
  assert.ok(sankeyChart(layoutSankey(buildPipelineSankey([{ n: 1, status: 'Applied' }])), { title: 's' }).__html.includes('sk-node'));
  assert.equal(barChart([], { title: 'x' }), '');
});

test('a very long name stays whole in the bars, and long lists say how many more there are', () => {
  const long = 'Senior Full-Stack / Software Engineer + AI Engineer / LLM Product Integration and Platform (backend)';
  const rows = [{ label: long, count: 9 }, ...Array.from({ length: 19 }, (_, i) => ({ label: `Kind ${i}`, count: 1 }))];
  const h = barChart(rows, { title: 'Kinds' }).__html;
  assert.ok(h.includes(`<span class="cl-name">${long}</span>`));
  assert.ok(!/<svg|<title/.test(h), 'no picture text that can be cut, no hover tip over a name');
  assert.match(h, /And 8 more in the table below/);
  assert.equal(barChart(rows.slice(0, 13), { title: 'Kinds' }).__html.match(/<li>/g).length, 13);
});

test('kinds of role: remarks and second kinds do not make a new bar', () => {
  assert.deepEqual(mainKinds([{ label: 'Senior Full-Stack (backend) + AI Engineer', count: 3 }, { label: 'Unknown', count: 4 }, { label: 'senior full-stack', count: 2 }]),
    [{ label: 'Senior Full-Stack', count: 5 }, { label: 'Not named in the report', count: 4 }]);
});

test('weekly bars: many weeks leave names out, they never touch', () => {
  const h = columnChart(Array.from({ length: 30 }, (_, i) => ({ label: `W${i + 1}`, count: 2 })), { title: 'c' }).__html;
  const at = [...h.matchAll(/chart-label" x="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(at.length > 3 && at.every((x, i) => i === 0 || x - at[i - 1] >= 40));
});

test('a software job is not put under Other or product management', () => {
  assert.deepEqual(['Senior Full-Stack / Software Engineer', 'Product Engineer / Founding Engineer', 'AI Engineer', 'Product Manager'].map(canonicalizeArchetype), ['Software Engineering', 'Software Engineering', 'AI & ML Engineering', 'Product & Program Mgmt']);
});

test('money of a company is not read as pay', () => {
  assert.equal(enrichAnalyticsApplication({ num: 1, notes: '$1.2B in sales, pays $120K' }).pays.USD.value, 120000);
});

test('pay in euros is read as people write it, and two currencies are never mixed', () => {
  const eur = (notes) => enrichAnalyticsApplication({ num: 1, notes }).pays.EUR?.value;
  for (const [notes, want] of [['EUR 85-100K posted', 100000], ['€80K–€95K', 95000], ['up to 75.000 €', 75000], ['EUR 90,000 a year', 90000], ['70k EUR', 70000], ['55 EUR/h', undefined], ['EUR 6.5k a month', undefined], ['€90M raised', undefined], ['$120K', undefined]]) assert.equal(eur(notes), want, notes);
  const apps = ['EUR 80K', 'EUR 100K', '$150K'].map((notes, i) => enrichAnalyticsApplication({ num: i, notes, role: 'Engineer', scoreText: '4.0' }));
  const m = computeStatsMetrics(apps);
  assert.deepEqual([m.pay.currency, m.pay.count, m.pay.maxPayMax], ['EUR', 2, 100000]);
  assert.match(generateInsights(m).join(' '), /The middle top pay is €90K and the highest is €100K, from 2 jobs with pay in euros/);
});

test('analytics: empty data folder shows empty states on all three views', async () => {
  const t = await setup({ tracker: null, followups: null });
  try {
    for (const q of ['', '?view=insights', '?view=search']) {
      const r = await get(t.app.port, `/career/analytics${q}`);
      assert.equal(r.status, 200, q);
      assert.match(r.body, /<h1>Analytics<\/h1>/);
      assert.match(r.body, /class="empty"|class="note"/);
    }
  } finally { await t.close(); }
});

test('analytics progress: charts, table versions, escaping and no inline style', async () => {
  const t = await setup();
  try {
    t.answer('stats.mjs', { tracker: { total: 4, activeApps: 2, avgScore: 3.9, topScore: 4.6 }, funnel: { everApplied: 3, everResponded: 2, everInterview: 1, everOffer: 0, responseRate: 66.7, interviewRate: 33.3, offerRate: 0, smallSample: true } });
    const r = await get(t.app.port, '/career/analytics');
    assert.equal(r.status, 200);
    assert.match(r.body, /<ul class="chart-list"/);
    assert.match(r.body, /<svg class="chart chart-sankey"/);
    assert.match(r.body, /Show as a table/);
    assert.match(r.body, /small sample/);
    assert.ok(!/<script>alert/.test(r.body));
    assert.ok(!/ style=/.test(r.body));
  } finally { await t.close(); }
});

test('analytics insights and search views from the tracker and fake script output', async () => {
  const t = await setup();
  try {
    const ins = await get(t.app.port, '/career/analytics?view=search');
    assert.match(ins.body, /Roles by seniority/);
    assert.ok(ins.body.indexOf('>Insights<') < ins.body.indexOf('>Search stats<'));
    t.answer('analyze-patterns.mjs', { scoreThreshold: { recommended: 4.2, sufficientSample: true, reasoning: 'Offers came from roles above 4.2.', sampleSize: 12 }, archetypeBreakdown: [{ archetype: 'AI engineer', total: 5 }, { archetype: 'Unknown', total: 1 }] });
    const s = await get(t.app.port, '/career/analytics?view=insights');
    assert.match(s.body, /The lowest score that moved forward is 4.2\. Ownbuddy advises to apply from 4\.0/);
    assert.match(s.body, /Kinds of role/);
    t.answer('analyze-patterns.mjs', { error: 'Not enough outcomes yet', current: 2, threshold: 5 });
    const b = await get(t.app.port, '/career/analytics?view=insights');
    assert.match(b.body, /You have 2 of the 5 outcomes needed/);
    t.answer('analyze-patterns.mjs', { error: 'Not enough data: 3/5 applications sent. Keep applying and come back later.', current: 3, threshold: 5 });
    t.f.setMode('exit1');
    const low = await get(t.app.port, '/career/analytics?view=insights');
    assert.match(low.body, /Not enough data: 3\/5 applications sent/);
    assert.ok(!/not available right now/.test(low.body));
  } finally { await t.close(); }
});

test('new look: Skill gaps has its own name on My CV and stands above the questions on the Skills tab', async () => {
  const t = await setup({ look: 'route' });
  try {
    writeFileSync(join(t.f.dataDir, 'career', 'cv.md'), '# CV\n\nPat Example\n');
    t.answer('upskill.mjs', { metadata: { knownSkillCount: 5, reportsRead: 6, reportsWithMachineSummary: 6 }, gaps: [{ skill: 'Kubernetes', reports: 4, lowFitReports: 1, weightedScore: 9 }] });
    const cv = (await get(t.app.port, '/career/cv')).body;
    assert.match(cv, />Skill gaps</);
    assert.ok(!cv.includes('What keeps costing you jobs'));
    const skills = (await get(t.app.port, '/career/skills')).body;
    const [gaps, link, form] = ['>Skill gaps<', 'href="#skill-answers"', 'id="skill-answers"'].map((x) => skills.indexOf(x));
    assert.ok(gaps > 0 && link > gaps && form > link, `${gaps} ${link} ${form}`);
  } finally { await t.close(); }
});

test('skill gaps section: chart, caveat for a CV with no known skills, blockers', async () => {
  const t = await setup();
  try {
    t.answer('upskill.mjs', { metadata: { knownSkillCount: 0, reportsRead: 10, reportsWithMachineSummary: 2 }, gaps: [{ skill: 'Kubernetes', reports: 4, lowFitReports: 1, weightedScore: 9 }, { skill: 'Go', reports: 2, lowFitReports: 0, weightedScore: 3 }],
      skipBlockers: { skips: 3, blockers: [{ label: 'German <b>fluency</b>', skips: 3, missing: 3, partial: 0, closeCalls: 1, nudge: 'learn' }] } });
    const h = (await cvGapsSection(t.ctx)).__html;
    assert.match(h, /Kubernetes/);
    assert.match(h, /Your CV shows no skills Ownbuddy recognises/);
    assert.match(h, /Based on 2 of 10 reports/);
    assert.match(h, /missing in all 3/);
    assert.ok(!/<b>fluency/.test(h));
    t.answer('upskill.mjs', { metadata: { knownSkillCount: 5 }, gaps: [] });
    assert.match((await cvGapsSection(t.ctx)).__html, /No gaps found/);
  } finally { await t.close(); }
});

test('skill gaps shows a plain line when the script fails', async () => {
  const t = await setup();
  try {
    t.f.setMode('fail');
    assert.match((await cvGapsSection(t.ctx)).__html, /not available right now/);
  } finally { await t.close(); }
});

test('quiet companies: observation only, the disclaimer travels, Copy blacklist row uses copyBlock', async () => {
  const t = await setup();
  try {
    t.answer('rejection-latency.mjs', { metadata: { companiesChecked: 7, courtesyDays: 21, disclaimer: 'Elapsed-time observation only.' },
      flags: [{ company: 'Quiet <i>Co</i>', role: 'Dev', daysSinceLastInterview: 40, lastInterviewDate: '2026-11-01', blacklistSuggestion: '| Quiet Co | no reply | 2026-12-10 |' }, { company: 'Newer Co', daysSinceLastInterview: 25 }] });
    const h = (await quietCompaniesSection(t.ctx)).__html;
    assert.ok(h.indexOf('Quiet &lt;i&gt;Co') < h.indexOf('Newer Co'), 'longest silence first');
    assert.match(h, /no reply for 40 days/);
    assert.match(h, /Elapsed-time observation only\./);
    assert.match(h, /class="copy-block"/);
    assert.match(h, /data-copy="blacklist-row-0"/);
    assert.ok(!/ghost/i.test(h));
    assert.ok(!/ style=/.test(h));
  } finally { await t.close(); }
});

test('logged follow-ups list has a Remove button that posts to the right action', async () => {
  const t = await setup();
  try {
    assert.deepEqual(readLoggedFollowups(t.f.dataDir).map((r) => r.num), [2, 1]);
    const h = loggedFollowupsSection(t.ctx).__html;
    assert.match(h, /action="\/career\/do\/followup-remove"/);
    assert.match(h, /name="num" value="2"/);
    assert.ok(!/Pat Example|secret words/.test(h), 'the contact and the note are not shown');
  } finally { await t.close(); }
});

test('followup-remove end to end: confirm page, dry run, exact argv, stale guard, unknown number', async () => {
  const t = await setup();
  try {
    const r = await t.post('/career/do/followup-remove', 'num=1&back=/career/follow-ups');
    assert.equal(r.status, 303, r.body);
    const page = await get(t.app.port, r.headers.location);
    assert.match(page.body, /Remove the follow-up logged on 2026-12-03 for Sample Ltd by Email/);
    assert.deepEqual(t.f.calls().map((c) => c.argv), [['remove', '1', '--dry-run', '--json']]);
    const c = await t.post(r.headers.location);
    assert.equal(c.status, 303);
    const real = t.f.calls().filter((x) => !x.argv.includes('--dry-run'));
    assert.deepEqual(real.map((x) => x.argv), [['remove', '1', '--json']]);
    // stale: the file changes between asking and confirming
    const r2 = await t.post('/career/do/followup-remove', 'num=2&back=/career/follow-ups');
    writeFileSync(join(t.f.dataDir, 'career', 'data', 'follow-ups.md'), FOLLOWUPS.replace('| 2 | 1 | 2026-12-05', '| 2 | 1 | 2026-12-06'));
    const c2 = await t.post(r2.headers.location);
    assert.equal(c2.status, 303);
    assert.equal(t.f.calls().filter((x) => !x.argv.includes('--dry-run')).length, 1, 'a changed row is not removed');
    assert.equal((await t.post('/career/do/followup-remove', 'num=99')).status, 400);
    assert.equal((await t.post('/career/do/followup-remove', 'num=abc')).status, 400);
  } finally { await t.close(); }
});

test('model helpers: skill gaps and quiet companies absent payloads', () => {
  assert.equal(skillGapModel(null).available, false);
  assert.equal(quietModel({ available: true, data: { flags: [] } }).companies.length, 0);
});
