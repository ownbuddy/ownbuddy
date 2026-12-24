// Analytics numbers. Copies of the old dashboard's analytics-metrics.mjs, analytics/view-model.mjs and
// analytics-data.ts, types stripped. Pure: no file reads here (the page passes rows and report text in).
import { appData } from '../look/theirs.mjs';
import { canonStatus } from './tracker.mjs';
import { rateOrNull } from './analytics-model.mjs';
import { canonicalizeArchetype, canonicalizeLocation, deriveSeniority } from './analytics-labels.mjs';


const STAGE_ORDER = ["TRACKED", "APPLIED", "RESPONDED", "INTERVIEW", "OFFER"];
const SCORE_BUCKETS = [
  { label: "4.5–5.0", min: 4.5, max: Infinity },
  { label: "4.0–4.4", min: 4, max: 4.5 },
  { label: "3.5–3.9", min: 3.5, max: 4 },
  { label: "3.0–3.4", min: 3, max: 3.5 },
  { label: "Below 3.0", min: -Infinity, max: 3 },
];

export function scoreValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const match = String(value ?? "").match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : NaN;
}

function percentage(part, whole) {
  return whole > 0 ? (part / whole) * 100 : 0;
}

function normalizedStatus(value) {
  return canonStatus(String(value ?? "")).toUpperCase();
}

// Same set as stats.mjs ACTIVE_STATUSES: applications in flight. Evaluated
// rows were never sent and Hired is finished, so neither is active.
const ACTIVE_STATUSES = new Set(["APPLIED", "RESPONDED", "ASSESSMENT", "INTERVIEW", "OFFER"]);

function sortByCountThenLabel(a, b) {
  return b.count - a.count || a.label.localeCompare(b.label);
}

/**
 * Port of dashboard/internal/data/career.go's cumulative funnel semantics.
 * The returned object is pure so it can be parity-tested without filesystem IO.
 */
export function computeProgressMetrics(applications = [], achievements) {
  const apps = Array.isArray(applications) ? applications : [];
  const statusCounts = new Map();
  const scores = [];
  let totalOffers = 0;
  let activeApps = 0;
  let totalScore = 0;
  let topScore = 0;

  for (const app of apps) {
    const status = normalizedStatus(app?.status);
    statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
    const score = scoreValue(app?.score);
    if (Number.isFinite(score) && score > 0) {
      scores.push(score);
      totalScore += score;
      topScore = Math.max(topScore, score);
    }
    if (status === "OFFER" || status === "HIRED") totalOffers += 1;
    if (ACTIVE_STATUSES.has(status)) activeApps += 1;
  }

  const count = (status) => statusCounts.get(status) ?? 0;
  // Tracked is the inventory of every tracker row, including SKIP, as in the
  // Go dashboard. SKIP is not an applied/active stage; do not silently change
  // this denominator into an eligible-to-apply subset.
  const tracked = apps.length;
  const applied = achievements?.applied ?? count("APPLIED") + count("RESPONDED") + count("ASSESSMENT") + count("INTERVIEW") + count("OFFER") + count("HIRED") + count("REJECTED");
  const responded = achievements?.responded ?? count("RESPONDED") + count("ASSESSMENT") + count("INTERVIEW") + count("OFFER") + count("HIRED") + count("REJECTED");
  // Upstream's ledger-aware core helper recovers prior interview/offer stages
  // for applications that are now rejected or discarded.
  const interview = achievements?.interviews ?? count("INTERVIEW") + count("OFFER") + count("HIRED");
  const offer = achievements?.offers ?? count("OFFER") + count("HIRED");
  const funnelCounts = [tracked, applied, responded, interview, offer];

  const funnel = STAGE_ORDER.map((label, index) => {
    const stageCount = funnelCounts[index];
    // TUI semantics: Tracked and Applied are measured against all tracker rows;
    // downstream stages use Applied as the denominator.
    const denominator = index <= 1 ? tracked : applied;
    return { label: appData(label[0] + label.slice(1).toLowerCase()), count: stageCount, pct: percentage(stageCount, denominator) };
  });

  const scoreDistribution = SCORE_BUCKETS.map((bucket) => ({
    label: bucket.label,
    count: scores.filter((score) => score >= bucket.min && score < bucket.max).length,
    pct: 0,
  }));
  for (const bucket of scoreDistribution) bucket.pct = percentage(bucket.count, scores.length);

  const weekCounts = new Map();
  for (const app of apps) {
    const date = String(app?.date ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) continue;
    const [inputYear, inputMonth, inputDay] = date.split("-").map(Number);
    if (parsed.getUTCFullYear() !== inputYear || parsed.getUTCMonth() + 1 !== inputMonth || parsed.getUTCDate() !== inputDay) continue;
    const { year, week } = isoWeek(parsed);
    const key = `${year}-W${String(week).padStart(2, "0")}`;
    weekCounts.set(key, (weekCounts.get(key) ?? 0) + 1);
  }
  const weeklyActivity = [...weekCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-8)
    .map(([week, count]) => ({ week, shortWeek: week.slice(5), count }));

  return {
    tracked,
    avgScore: scores.length ? totalScore / scores.length : 0,
    topScore,
    activeApps,
    totalOffers: achievements?.offers ?? totalOffers,
    funnel,
    scoreDistribution,
    // null, not 0, when nothing has been applied to. percentage() answers 0 for
    // a zero denominator, and the view printed that as "0.0%" — telling a user
    // who has evaluated roles but applied to none that no employer replied to
    // them. A rate taken over nothing is absent, not measured. A REAL zero (0
    // of 12 replied) still prints, because the gate reads the denominator and
    // never the rate's own value.
    ratesDenominator: applied,
    responseRate: rateOrNull(percentage(responded, applied), applied),
    interviewRate: rateOrNull(percentage(interview, applied), applied),
    offerRate: rateOrNull(percentage(offer, applied), applied),
    weeklyActivity,
  };
}

/** Match main's URL-driven views; unknown/missing values keep Progress useful. */
export function resolveAnalyticsView(raw) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === "search-stats" || value === "insights" ? value : "progress";
}

function isoWeek(date) {
  const day = date.getUTCDay() || 7;
  const thursday = new Date(date);
  thursday.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  return {
    year: thursday.getUTCFullYear(),
    week: Math.ceil((((thursday - yearStart) / 86400000) + 1) / 7),
  };
}

function payBand(value) {
  if (value < 100000) return "< $100K";
  if (value <= 140000) return "$100K – $140K";
  if (value <= 180000) return "$140K – $180K";
  if (value <= 220000) return "$180K – $220K";
  return "$220K+";
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// { USD: { value, source } } per job; a job with only payMax has it in dollars.
const paysOf = (app) => app?.pays ?? (Number(app?.payMax) > 0 ? { USD: { value: app.payMax, source: app.paySource } } : {});
const payIn = (app, currency) => paysOf(app)[currency];
// The currency most jobs name; the numbers of two currencies are never put together.
function mainCurrency(apps) {
  const count = (c) => apps.filter((a) => payIn(a, c)).length;
  return ['USD', 'EUR', 'GBP'].sort((a, b) => count(b) - count(a))[0];
}
export const CURRENCY_NAMES = { USD: 'US dollars', EUR: 'euros', GBP: 'British pounds' };
const SIGNS = { USD: '$', EUR: '€', GBP: '£' };

export function computeStatsMetrics(applications = []) {
  const apps = Array.isArray(applications) ? applications : [];
  const archetypeMap = new Map();
  const workModeMap = new Map();
  const locationMap = new Map();
  const seniorityMap = new Map();
  const payValues = [];
  const currency = mainCurrency(apps);
  const payBands = new Map([["< $100K", 0], ["$100K – $140K", 0], ["$140K – $180K", 0], ["$180K – $220K", 0], ["$220K+", 0]]);
  const quality = new Map([["Elite (≥4.5)", 0], ["Strong (4.0–4.4)", 0], ["Viable (3.5–3.9)", 0], ["Moderate (3.0–3.4)", 0], ["Below Bar (<3.0)", 0]]);
  let archetypeTotal = 0;
  let workModeTotal = 0;
  let locationTotal = 0;
  let seniorityTotal = 0;
  let postedCount = 0;
  let estimatedCount = 0;
  let scoredCount = 0;

  for (const app of apps) {
    const score = scoreValue(app?.score);
    const rawArchetype = String(app?.archetype ?? "").trim();
    if (rawArchetype) {
      const archetype = canonicalizeArchetype(rawArchetype);
      const archetypeEntry = archetypeMap.get(archetype) ?? { count: 0, scoreSum: 0, scoreCount: 0 };
      archetypeEntry.count += 1;
      if (Number.isFinite(score) && score > 0) { archetypeEntry.scoreSum += score; archetypeEntry.scoreCount += 1; }
      archetypeMap.set(archetype, archetypeEntry);
      archetypeTotal += 1;
    }

    const mode = String(app?.workMode ?? "").trim();
    if (mode) { workModeMap.set(mode, (workModeMap.get(mode) ?? 0) + 1); workModeTotal += 1; }
    const location = canonicalizeLocation(app?.location);
    if (location) { locationMap.set(location, (locationMap.get(location) ?? 0) + 1); locationTotal += 1; }

    if (app?.role) {
      const seniority = deriveSeniority(app.role);
      seniorityMap.set(seniority, (seniorityMap.get(seniority) ?? 0) + 1);
      seniorityTotal += 1;
    }

    if (Number.isFinite(score) && score > 0) {
      scoredCount += 1;
      const tier = score >= 4.5 ? "Elite (≥4.5)" : score >= 4 ? "Strong (4.0–4.4)" : score >= 3.5 ? "Viable (3.5–3.9)" : score >= 3 ? "Moderate (3.0–3.4)" : "Below Bar (<3.0)";
      quality.set(tier, quality.get(tier) + 1);
    }
    const named = payIn(app, currency);
    const pay = Number(named?.value);
    if (Number.isFinite(pay) && pay > 0) {
      payValues.push(pay);
      payBands.set(payBand(pay), payBands.get(payBand(pay)) + 1);
      if (String(named.source).toUpperCase() === "POSTED") postedCount += 1;
      else if (String(named.source).toLowerCase() === "est") estimatedCount += 1;
    }
  }

  const mapRows = (map, total, limit = Infinity) => [...map.entries()]
    .map(([label, count]) => ({ label, count, pct: percentage(count, total) }))
    .sort(sortByCountThenLabel)
    .slice(0, limit);

  const archetypes = [...archetypeMap.entries()]
    .map(([label, entry]) => ({ label, count: entry.count, pct: percentage(entry.count, archetypeTotal), avgScore: entry.scoreCount ? entry.scoreSum / entry.scoreCount : 0 }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const qualityTiers = [...quality.entries()]
    .filter(([, count]) => count > 0)
    .map(([label, count]) => ({ label, count, pct: percentage(count, scoredCount) }));
  const seniorityOrder = ["Executive", "Staff / Principal", "Lead / Manager", "Senior", "Mid-Level", "Junior / Entry"];
  const seniorityMix = seniorityOrder.filter((label) => seniorityMap.has(label)).map((label) => ({ label, count: seniorityMap.get(label), pct: percentage(seniorityMap.get(label), seniorityTotal) }));
  const payHistogram = [...payBands.entries()].map(([label, count]) => ({ label, count, pct: percentage(count, payValues.length) }));

  return {
    archetypes,
    workModes: mapRows(workModeMap, workModeTotal),
    locations: mapRows(locationMap, locationTotal, 8),
    qualityTiers,
    qualityBarPct: percentage((quality.get("Elite (≥4.5)") ?? 0) + (quality.get("Strong (4.0–4.4)") ?? 0), scoredCount),
    seniorityMix,
    pay: {
      currency,
      count: payValues.length,
      postedCount,
      estimatedCount,
      avgPayMax: payValues.length ? payValues.reduce((sum, value) => sum + value, 0) / payValues.length : 0,
      medianPayMax: median(payValues),
      maxPayMax: payValues.length ? Math.max(...payValues) : 0,
    },
    payHistogram,
  };
}

export function generateInsights(metrics) {
  const insights = [];
  if (metrics?.archetypes?.length) {
    const top = metrics.archetypes[0];
    const best = metrics.archetypes
      .filter((row) => row.count >= 3 && row.avgScore > 0 && row.label !== "Unclassified")
      .sort((a, b) => b.avgScore - a.avgScore || b.count - a.count)[0];
    insights.push(best && best.label !== top.label
      ? `Most of your jobs are ${top.label} (${top.count} jobs, ${Math.round(top.pct)}%). The best average score is for ${best.label} (${best.avgScore.toFixed(1)} out of 5).`
      : `Most of your jobs are ${top.label} (${top.count} jobs, ${Math.round(top.pct)}%).`);
  }
  if (metrics?.workModes?.length) {
    const mode = metrics.workModes[0];
    insights.push(`${Math.round(mode.pct)}% of the jobs that name a way of working are ${mode.label}.`);
  }
  if (metrics?.pay?.count) {
    insights.push(`The middle top pay is ${formatMoney(metrics.pay.medianPayMax, metrics.pay.currency)} and the highest is ${formatMoney(metrics.pay.maxPayMax, metrics.pay.currency)}, from ${metrics.pay.count} ${metrics.pay.count === 1 ? 'job' : 'jobs'} with pay in ${CURRENCY_NAMES[metrics.pay.currency] ?? 'US dollars'}.`);
  }
  return insights;
}

export function formatMoney(value, currency = 'USD') {
  const sign = SIGNS[currency] ?? '$';
  if (!value) return "—";
  return value >= 1000 ? `${sign}${Math.round(value / 1000)}K` : `${sign}${Math.round(value)}`;
}
