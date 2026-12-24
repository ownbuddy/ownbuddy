// Analytics page: /career/analytics?view=progress|insights|search (Insights is the outcome patterns, Search stats the roles overview, as in the old dashboard). Every chart is a server made SVG with a table version.
// Numbers come from the tracker, the reports and the career scripts stats and analyze-patterns (read only).
import { html, sens, tabs, table } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader } from '../components.mjs';
import { attempt } from '../files.mjs';
import { readTracker } from '../data/tracker.mjs';
import { readStatusLog } from '../data/status-log.mjs';
import { findReport } from '../data/reports.mjs';
import { readInsight } from '../data/insight-reads.mjs';
import { adviceView } from './career-analytics-advice.mjs';
import { computeProgressMetrics, computeStatsMetrics, generateInsights, formatMoney, CURRENCY_NAMES } from '../data/analytics.mjs';
import { progressModel, statsModel } from '../data/analytics-model.mjs';
import { enrichAnalyticsApplication } from '../data/analytics-enrich.mjs';
import { buildPipelineSankey, layoutSankey } from '../data/sankey.mjs';
import { barChart, columnChart, sankeyChart, chartBlock } from './svg-charts.mjs';

const PATH = '/career/analytics';
const VIEWS = [['progress', 'Progress'], ['insights', 'Insights'], ['search', 'Search stats'], ['advice', 'What should I change?']];
const pct = (n) => (n === null || n === undefined ? 'not enough data yet' : `${Math.round(n)}%`);
const num1 = (n) => (Number.isFinite(n) && n > 0 ? n.toFixed(1) : 'none');

function tile(label, value) {
  return html`<div class="stat-tile"><p class="eyebrow">${label}</p><p class="stat-value">${value}</p></div>`;
}

const rowsOf = (list) => list.map((r) => [r.label, r.count, `${Math.round(r.pct ?? 0)}%`]);

// How the top of the Progress view is drawn. Another look passes its own; the numbers stay the same.
const DRAW = {
  top: (m) => html`<div class="stat-tiles">${tile('Tracked', m.tracked)}${tile('In progress', m.activeApps)}${tile('Offers', m.totalOffers)}${tile('Average score', num1(m.avgScore))}${tile('Top score', num1(m.topScore))}</div>`,
  funnel: (m) => barChart(m.funnel.map((s) => ({ label: s.label, count: s.count, pct: s.pct })), { title: 'How far the applications got' }),
  flow: (sankey) => sankeyChart(layoutSankey(sankey), { title: 'Flow of applications from tracked to their latest stage' }),
  page: (p) => html`${p.top}
    ${p.rates}
    ${p.funnel}
    ${p.flow}
    ${p.scores}
    ${p.weekly}`,
};

function progressView(apps, log, model, draw) {
  if (apps.length === 0) return html`<p class="empty">The tracker is empty, so there is nothing to chart yet. Add an application and come back.</p>`;
  // The history-aware counts of stats.mjs when it answered, else the tracker alone.
  const f = model.available ? model.funnel.stages : null;
  const achievements = f ? { applied: f[0].value, responded: f[1].value, interviews: f[2].value, offers: f[3].value } : undefined;
  const m = computeProgressMetrics(apps, achievements);
  const rates = m.ratesDenominator > 0
    ? html`<p class="chart-note">Of ${m.ratesDenominator} applications sent: ${pct(m.responseRate)} got a reply, ${pct(m.interviewRate)} reached an interview, ${pct(m.offerRate)} led to an offer.${model.provisional ? ' This is a small sample, so read these rates with care.' : ''}</p>`
    : html`<p class="chart-note">No application has been sent yet, so there are no reply rates to show.</p>`;
  const sankey = buildPipelineSankey(apps, log);
  return draw.page({
    top: draw.top(m),
    rates,
    funnel: chartBlock('How far your jobs get', draw.funnel(m), ['Stage', 'Count', 'Share'], rowsOf(m.funnel)),
    flow: chartBlock('Where every application ended up', draw.flow(sankey), ['Stage', 'Count'], sankey.nodes.map((n) => [n.label, n.value])),
    scores: chartBlock('Scores', barChart(m.scoreDistribution.map((s) => ({ label: s.label, count: s.count, pct: s.pct })), { title: 'How many applications fall in each score band' }), ['Score band', 'Count', 'Share'], rowsOf(m.scoreDistribution)),
    weekly: chartBlock('Applications added per week', columnChart(m.weeklyActivity.map((w) => ({ label: w.shortWeek, count: w.count })), { title: 'Applications added in the last eight weeks' }), ['Week', 'Count'], m.weeklyActivity.map((w) => [w.week, w.count]), 'No dated applications yet.'),
  });
}

// The numbers keep their own names; a person reads these.
const PLAIN = { 'Other / Cross-Functional': 'Other', 'AI & ML Engineering': 'AI engineering', 'Product & Program Mgmt': 'Product and project management', 'AI Platform & LLMOps': 'AI platforms', 'Agentic & Automation': 'AI agents and automation', 'AI Solutions & FDE': 'AI solutions, at the customer', 'Technical AI PM': 'AI product management', 'Data & Analytics': 'Data', 'Software Engineering': 'Software engineering', RemoteFlex: 'Remote, with some freedom', Full: 'In the office', Unclassified: 'Not named in the report', 'Elite (≥4.5)': '4.5 and up', 'Strong (4.0–4.4)': '4.0 to 4.4', 'Viable (3.5–3.9)': '3.5 to 3.9', 'Moderate (3.0–3.4)': '3.0 to 3.4', 'Below Bar (<3.0)': 'Below 3.0' };
const payWords = (label, currency) => label.replace(/^< /, 'Below ').replace('–', 'to').replace('+', ' and more').replaceAll('$', formatMoney(1, currency).slice(0, 1));
const plain = (rows) => rows.map((r) => ({ ...r, label: PLAIN[r.label] ?? r.label }));

function statsView(apps) {
  if (apps.length === 0) return html`<p class="empty">The tracker is empty, so there are no insights yet.</p>`;
  const full = computeStatsMetrics(apps);
  const s = { ...full, archetypes: plain(full.archetypes), workModes: plain(full.workModes), qualityTiers: plain(full.qualityTiers), payHistogram: full.payHistogram.map((b) => ({ ...b, label: payWords(b.label, full.pay.currency) })) };
  const sentences = generateInsights(s);
  return html`${sentences.length ? html`<ul class="blist">${sentences.map((t) => html`<li>${t}</li>`)}</ul>` : html`<p class="empty">Not enough detail in the reports and notes yet to say anything.</p>`}
    ${chartBlock('Job families', barChart(s.archetypes.map((a) => ({ label: a.label, count: a.count, pct: a.pct })), { title: 'Job families' }), ['Job family', 'Count', 'Share', 'Average score'], s.archetypes.map((a) => [a.label, a.count, `${Math.round(a.pct)}%`, num1(a.avgScore)]), 'No kind of role is written in the reports yet.')}
    ${chartBlock('Way of working, from your notes', barChart(s.workModes, { title: 'Roles by way of working' }), ['Way of working', 'Count', 'Share'], rowsOf(s.workModes), 'No way of working is named in the notes yet.')}
    ${chartBlock('Places', barChart(s.locations, { title: 'Roles by place' }), ['Place', 'Count', 'Share'], rowsOf(s.locations), 'No place is named in the notes yet.')}
    ${chartBlock('Seniority', barChart(s.seniorityMix, { title: 'Roles by seniority' }), ['Level', 'Count', 'Share'], rowsOf(s.seniorityMix))}
    ${chartBlock('Match scores', barChart(s.qualityTiers, { title: 'Roles by score' }), ['Score', 'Count', 'Share'], rowsOf(s.qualityTiers), 'No scores yet.')}
    ${chartBlock(`Pay a year, in ${CURRENCY_NAMES[s.pay.currency]}`, barChart(s.payHistogram.filter((b) => b.count > 0), { title: 'Roles by top pay band' }), ['Band', 'Count', 'Share'], rowsOf(s.payHistogram), 'No pay is named in the notes of My jobs yet.', { blur: true })}
    ${s.pay.count ? html`<p class="chart-note">${sens(`The middle top pay is ${formatMoney(s.pay.medianPayMax, s.pay.currency)}, highest ${formatMoney(s.pay.maxPayMax, s.pay.currency)}, from ${s.pay.count} notes (${s.pay.postedCount} posted, ${s.pay.estimatedCount} estimated).`)}</p>` : ''}`;
}

// "Senior Full-Stack (backend) + AI Engineer" counts as "Senior Full-Stack". Same kind, one bar, biggest first.
export function mainKinds(rows) {
  const sum = new Map();
  for (const r of rows) {
    const first = r.label.replace(/\s*\([^()]*\)/g, '').split(' + ')[0].trim();
    const kind = !first || /^unknown$/i.test(first) ? 'Not named in the report' : /^not a target\b/i.test(first) ? 'Not one of your target roles' : first;
    const key = kind.toLowerCase();
    sum.set(key, { label: sum.get(key)?.label ?? kind, count: (sum.get(key)?.count ?? 0) + r.count });
  }
  return [...sum.values()].sort((a, b) => b.count - a.count);
}

const WHERE = { unknown: 'Not named in the report', 'hybrid/onsite': 'Some or all days in the office', 'regional remote': 'Remote, in one region', 'geo-restricted': 'Remote, only from some countries', 'global remote': 'Remote, from anywhere' };
const wherePlain = (label) => WHERE[label.toLowerCase()] ?? label;

function insightsView(patterns) {
  const m = statsModel(patterns.available ? patterns.data : null);
  if (m.state === 'unavailable') return html`<p class="empty">${patterns.reason || 'Search patterns are not available right now.'}</p>`;
  if (m.state === 'below-threshold') {
    return html`<p class="note">${m.progress.message}${m.progress.threshold ? html` You have ${m.progress.current} of the ${m.progress.threshold} outcomes needed.` : ''}</p>`;
  }
  if (m.sections.length === 0) return html`<p class="empty">The reports carry no detail to find patterns in yet.</p>`;
  return html`${m.sections.map((sec) => {
    if (sec.key === 'threshold') {
      return html`<section class="chart-block"><h3>${sec.label}</h3><p>${sec.value === null ? 'There is not enough history to say more yet.' : `The lowest score that moved forward is ${sec.value}. Ownbuddy advises to apply from 4.0.`}${sec.note ? html` ${sec.note.replace(/\b(\d+)( [a-z]+)? application\(s\)/g, (all, n, w) => `${n}${w ?? ''} application${n === '1' ? '' : 's'}`)}` : ''}</p></section>`;
    }
    if (sec.key === 'vendor') {
      if (!sec.claimable) return html`<section class="chart-block"><h3>${sec.label}</h3><p class="empty">Not enough applications with a known application system yet (${sec.identified} known, ${sec.minSampleForClaim} needed).</p></section>`;
      const rows = sec.rows.map((r) => [r.vendor ?? r.ats ?? r.label ?? '', r.total ?? '', r.advanceRate === null ? 'too few to say' : `${Math.round(r.advanceRate)}%`]);
      return chartBlock(sec.label, barChart(sec.rows.map((r) => ({ label: String(r.vendor ?? r.ats ?? r.label ?? ''), count: Number(r.total) || 0 })), { title: 'Applications by application system' }), ['System', 'Applications', 'Moved on'], rows);
    }
    const rows = sec.rows.map((r) => ({ label: wherePlain(String(r[sec.dimension] ?? 'unknown')), count: Number(r.total) || 0 }));
    // Reports often name two or three kinds with a remark in brackets: the bars count the first one, the table has every name.
    if (sec.key === 'archetype') return html`${chartBlock('Kinds of role', barChart(mainKinds(rows), { title: 'Kinds of role' }), ['Kind of role', 'Applications'], rows.map((r) => [r.label, r.count]))}<p class="chart-note">A job with two kinds is counted under the first one.</p>`;
    return chartBlock(sec.label, barChart(rows, { title: sec.label }), [sec.label, 'Applications'], rows.map((r) => [r.label, r.count]));
  })}`;
}

export async function render(ctx, draw = {}) {
  const raw = ctx.query?.get('view');
  const view = VIEWS.some(([k]) => k === raw) ? raw : 'progress';
  const tracker = attempt(() => readTracker(ctx.dataDir));
  const rows = (tracker.value ?? []).filter((r) => !r.dup);
  let apps = [];
  let log = [];
  let stats = { available: false };
  let patterns = { available: false };
  if (view === 'progress' || view === 'search') {
    apps = rows.map((r) => {
      const rep = attempt(() => findReport(ctx.dataDir, r));
      return enrichAnalyticsApplication(r, rep.value?.state === 'ok' ? rep.value.text ?? '' : '');
    });
  }
  if (view === 'progress') {
    log = (attempt(() => readStatusLog(ctx.dataDir)).value?.entries ?? []).filter((e) => !e.undone).map((e) => ({ num: e.num, from: e.from ?? '', to: e.to }));
    stats = await readInsight(ctx, 'stats');
  }
  if (view === 'insights') patterns = await readInsight(ctx, 'analyzePatterns');
  const model = progressModel(stats.available ? stats.data : null);
  const body = view === 'advice' ? adviceView(ctx, ctx.query ?? new URLSearchParams(), rows.length) : view === 'progress' ? progressView(apps, log, model, { ...DRAW, ...draw }) : view === 'search' ? statsView(apps) : insightsView(patterns);
  return careerPage(PATH, {
    title: 'Analytics',
    next: trackerStep(ctx),
    header: pageHeader({ title: 'Analytics', sub: 'How your search is going, from your tracker and reports' }),
    body: html`${tabs(VIEWS.map(([k, label]) => [k, label, undefined, k === 'progress' ? PATH : `${PATH}?view=${k}`]), view)}${tracker.error ? html`<p class="note">The tracker file is too big to read here.</p>` : ''}${body}`,
  });
}
