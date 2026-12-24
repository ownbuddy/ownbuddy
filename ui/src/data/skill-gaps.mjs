// Copy of the old dashboard's skill-gaps.mjs (types stripped). Pure shaping of a script answer.
// Shaping for the skill-gap panel.
//
// Pure .mjs so the CV page can import it and `node --test` can cover it.
//
// upskill.mjs does the weighting; nothing is recomputed here. What this module
// decides is when the map is trustworthy enough to show as advice, because two
// of its metadata fields describe conditions where the gaps are misleading
// rather than merely sparse — and both produce a map that LOOKS fine.


export function skillGapModel(payload, limit = 8) {
  if (!payload?.available || !payload.data) {
    return {
      available: false,
      reason: typeof payload?.reason === "string" ? payload.reason : "unavailable",
      gaps: [],
      caveats: [],
      blockers: [],
      skips: 0,
      reportsWithMachineSummary: 0,
      reportsRead: 0,
    };
  }

  // Too few scored jobs: the script answers with an error and the counts, not with a map. Say so, never "no gaps".
  if (typeof payload.data.error === "string") {
    const { current, threshold } = payload.data;
    const have = num(current);
    return {
      ...skillGapModel({ available: false }),
      reason: num(threshold) > 0
        ? `Skill gaps show after ${num(threshold)} scored jobs. You have ${have} so far.`
        : "Skill gaps show once you have scored a few jobs.",
    };
  }

  const d = payload.data;
  const m = d.metadata ?? {};
  const gaps = (Array.isArray(d.gaps) ? d.gaps : [])
    .filter((g) => g && typeof g.skill === "string" && g.skill.trim() !== "")
    .slice(0, Math.max(1, Math.trunc(limit)));

  /** @type {Caveat[]} */
  const caveats = [];

  // upskill.mjs's own comment: a CV that yields no known skills "would flood the
  // gap map with false gaps", because nothing can be subtracted as already-held.
  // The map still renders, which is exactly why this has to be said out loud —
  // a list of skills you already have, presented as things to learn, is worse
  // than no list.
  if (num(m.knownSkillCount) === 0) {
    caveats.push({
      kind: "no-known-skills",
      text:
        "Your CV shows no skills Ownbuddy recognises, so this list can hold skills you already have.",
    });
  }

  // When most reports carry no Machine Summary, the map is drawn from a minority
  // of the pipeline and says less about the search than its confident ordering
  // suggests.
  //
  // The gate is on GAPS, not on withMs. upskill.mjs reads a report's Gap TABLE
  // as well as its Machine Summary, so a pipeline with zero summaries can still
  // produce a full gap map — and the previous `withMs > 0` condition suppressed
  // the warning in exactly that case, the one where coverage is thinnest.
  // Verified against the core: parseReportGaps() on a report with only a Gap
  // table returns hasMachineSummary false and the gap text all the same.
  const withMs = num(m.reportsWithMachineSummary);
  const read = num(m.reportsRead);
  if (gaps.length > 0 && read > 0 && withMs * 2 < read) {
    caveats.push({
      kind: "thin-coverage",
      text:
        withMs === 0
          ? `These come only from the Gaps part of the ${read} match reports, so the list can miss some.`
          : `Based on ${withMs} of ${read} reports. The others are in an older form that cannot be read fully.`,
    });
  }

  const sb = d.skipBlockers ?? {};
  const blockers = (Array.isArray(sb.blockers) ? sb.blockers : [])
    .filter((b) => b && typeof b.label === "string" && b.label.trim() !== "" && num(b.skips) > 0);

  return {
    available: true,
    reason: null,
    gaps,
    caveats,
    blockers,
    skips: num(sb.skips),
    reportsWithMachineSummary: withMs,
    reportsRead: read,
  };
}

export function barPct(gap, all) {
  const top = Math.max(...all.map((g) => (Number.isFinite(g.weightedScore) ? g.weightedScore : 0)), 0);
  if (top <= 0) return 0;
  const v = Number.isFinite(gap.weightedScore) ? gap.weightedScore : 0;
  return Math.max(2, Math.round((v / top) * 100));
}

const NUDGE = {
  learn: "Your CV does not show this. Learn it, or aim at roles that do not ask for it.",
  evidence: "Your CV shows some of this. If you have done more, add a bullet with the scope and the result.",
};

export function blockerText(b) {
  const parts = [];
  if (b.missing === b.skips) parts.push(`missing in all ${b.skips}`);
  else if (b.partial === b.skips) parts.push(`partial in all ${b.skips}`);
  else parts.push(`missing in ${b.missing}, partial in ${b.partial}`);
  if (b.closeCalls > 0) parts.push(`${b.closeCalls} scored 3.5 or higher`);
  return { verdict: parts.join(" · "), nudge: NUDGE[b.nudge] ?? NUDGE.learn };
}

function num(v) {
  return Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
}
