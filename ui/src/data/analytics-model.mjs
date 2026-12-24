import { appData } from '../look/theirs.mjs';
// What the Analytics page may show: the progress and search models (copy of the old dashboard's analytics/view-model.mjs).
// Nothing here computes a metric: it decides what may be shown, and keeps the honesty signals (small samples, no denominator).

// A rate that cannot be computed is absent, never 0.
const NO_RATE = null;

export function rateOrNull(rate, denominator) {
  if (!Number.isFinite(denominator) || denominator <= 0) return NO_RATE;
  if (!Number.isFinite(rate)) return NO_RATE;
  return rate;
}

export function progressModel(stats) {
  const tracker = stats?.tracker ?? null;
  const funnel = stats?.funnel ?? null;
  if (!tracker || !funnel) {
    // Two different facts, and collapsing them is how the Conversion block
    // disappears for every new user with no explanation. "no-core" is stats.mjs
    // not being reachable at all — a non-event worth staying quiet about.
    // "no-data" is stats.mjs running fine and reporting it has no tracker yet,
    // which is the normal starting state and needs to be said out loud.
    // stats.mjs already distinguishes them in its own metadata, so read that
    // rather than guess from the absence.
    const reason = stats ? "no-data" : "no-core";
    return { available: false, reason, totals: { tracked: 0, active: 0, offers: 0, avgScore: null, topScore: null }, funnel: { stages: [], rates: [] }, provisional: false };
  }

  const n = (v) => (Number.isFinite(v) ? v : 0);

  // Cumulative, in lifecycle order — the everApplied ⊇ everResponded ⊇
  // everInterview ⊇ everOffer nesting stats.mjs guarantees. Rendered in this
  // order so a later stage can never appear larger than an earlier one.
  const stages = [
    { key: "everApplied", label: "Applied", value: n(funnel.everApplied) },
    { key: "everResponded", label: "Responded", value: n(funnel.everResponded) },
    { key: "everInterview", label: "Interviewed", value: n(funnel.everInterview) },
    { key: "everOffer", label: "Offers", value: n(funnel.everOffer) },
  ];

  // Each rate is gated on the count it is taken over, not on its own value.
  const rates = [
    { key: "responseRate", label: "Response rate", value: rateOrNull(funnel.responseRate, funnel.everApplied) },
    { key: "interviewRate", label: "Interview rate", value: rateOrNull(funnel.interviewRate, funnel.everApplied) },
    { key: "offerRate", label: "Offer rate", value: rateOrNull(funnel.offerRate, funnel.everApplied) },
  ];

  return {
    available: true,
    reason: null,
    totals: {
      tracked: n(tracker.total),
      active: n(tracker.activeApps),
      offers: n(funnel.everOffer),
      avgScore: Number.isFinite(tracker.avgScore) && tracker.total > 0 ? tracker.avgScore : null,
      topScore: Number.isFinite(tracker.topScore) && tracker.total > 0 ? tracker.topScore : null,
    },
    funnel: { stages, rates },
    // stats.mjs's own flag. Carried through so the view can mark the rates
    // provisional instead of presenting three percentages off four applications
    // as a finding.
    provisional: funnel.smallSample === true,
  };
}

export function statsModel(patterns) {
  if (!patterns) return { state: "unavailable", progress: null, sections: [] };

  if (typeof patterns.error === "string") {
    return {
      state: "below-threshold",
      progress: {
        current: Number.isFinite(patterns.current) ? patterns.current : 0,
        threshold: Number.isFinite(patterns.threshold) ? patterns.threshold : null,
        message: patterns.error === 'No applications found in tracker.' ? appData(patterns.error) : patterns.error, // that one is a fixed line, not anyone's words
      },
      sections: [],
    };
  }

  /** @type {StatsSection[]} */
  const sections = [];

  // Quality threshold. Shown as a recommendation only when the core says the
  // sample supports one; otherwise the reasoning is shown WITHOUT the number,
  // because a "recommended 4.7" off three outcomes reads as a rule.
  const t = patterns.scoreThreshold;
  if (t && Number.isFinite(t.recommended)) {
    sections.push({
      key: "threshold",
      label: "Scores that moved forward",
      value: t.sufficientSample ? t.recommended : null,
      note: typeof t.reasoning === "string" ? t.reasoning : null,
      sampleSize: Number.isFinite(t.sampleSize) ? t.sampleSize : null,
      provisional: t.sufficientSample !== true,
    });
  }

  // Breakdowns. An "Unknown"-only breakdown is not an insight — it means the
  // reports carry no metadata for that axis, and showing a single Unknown bar at
  // 100% invites the reader to conclude something about their search from the
  // absence of a field.
  for (const [key, label, rows, dim] of [
    ["archetype", "Kinds of role", patterns.archetypeBreakdown, "archetype"],
    ["remote", "Where you may work", patterns.remotePolicy, "policy"],
    ["companySize", "Company size", patterns.companySizeBreakdown, "size"],
  ]) {
    const list = Array.isArray(rows) ? rows.filter((r) => Number.isFinite(r?.total) && r.total > 0) : [];
    const named = list.filter((r) => !isUnlabelled(r?.[dim]));
    if (named.length === 0) continue;
    sections.push({ key, label, rows: list, dimension: dim, partial: named.length < list.length });
  }

  // Per-ATS advance rate. The core states the sample it needs and how much of
  // the pipeline it could actually identify; below either, there is no claim to
  // make and the panel says why rather than rendering an empty chart.
  const v = patterns.vendorAnalysis;
  if (v) {
    const identified = Number.isFinite(v.identified) ? v.identified : 0;
    const need = Number.isFinite(v.minSampleForClaim) ? v.minSampleForClaim : 0;
    const enough = identified >= need && Array.isArray(v.breakdown) && v.breakdown.length > 0;
    sections.push({
      key: "vendor",
      label: "By application system",
      // Per ROW, not just per panel. `enough` above is an aggregate — enough of
      // the pipeline was identified for the panel to make any claim — and it
      // says nothing about an individual vendor. The core marks each row
      // `sufficientSample: total >= minSampleForClaim`, so a user with 19
      // Greenhouse applications and 1 Lever one gets a claimable panel in which
      // Lever reads 100%. Rendering that beside Greenhouse's 20% invites
      // exactly the wrong conclusion, and it is the hedged-figure-made-confident
      // failure this module exists to prevent.
      //
      // Same treatment ThresholdSection already gives it: null the value and
      // flag the row. The count still shows, so the row does not vanish — the
      // user sees "lever 1 —" and knows a rate is not yet available.
      // An absent `sufficientSample` counts as insufficient: the signal missing
      // is not the core saying the sample is fine.
      rows: enough ? v.breakdown.map((r) => ({
        ...r,
        advanceRate: r?.sufficientSample === true ? r.advanceRate : null,
        provisional: r?.sufficientSample !== true,
      })) : [],
      claimable: enough,
      coveragePct: Number.isFinite(v.coveragePct) ? v.coveragePct : 0,
      minSampleForClaim: need,
      identified,
      citation: typeof v.citation === "string" ? v.citation : null,
    });
  }

  return { state: "ready", progress: null, sections };
}

export function isUnlabelled(label) {
  const s = String(label ?? "").trim().toLowerCase();
  return s === "" || s === "unknown" || s === "n/a" || s === "—" || s === "-";
}

