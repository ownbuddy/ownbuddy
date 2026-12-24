// Reads one career report (markdown text) into the parts the Application page shows.
// Pure: text in, plain object out. Every part that is not there is null, and nothing throws.
// Written line by line with indexOf and slices, no backtracking patterns, so a hostile file
// (long runs of spaces, marks or newlines) is read in linear time.
// The "Machine Summary" block is YAML, read by tiny-yaml.mjs.
import { clean } from '../md.mjs';
import { trim, parseYaml } from './tiny-yaml.mjs';

const MAX_LINE = 2000; // a line is cut to this before any text work
const PREVIEW_MAX = 140;
const APPLY_LEVEL = { critical: 0, high: 1, meaningful: 2, preferred: 3, low_signal: 4 };
const QUESTIONS = {
  strong: (r) => `Walk me through your strongest example of ${r}. What was the outcome?`,
  partial: (r) => `Where have you used ${r}, and how deep did you go?`,
  missing: (r) => `The role asks for ${r}. How would you close that gap?`,
};
const EVIDENCE_LABEL = {
  cv_match: 'CV match', north_star: 'North Star alignment', compensation: 'Compensation',
  culture: 'Culture', red_flags: 'Red flags',
};

const cut = (s, n = MAX_LINE) => (s.length > n ? s.slice(0, n) : s);
const isSpace = (c) => c === ' ' || c === '\t' || c === '\r';
const isLetter = (c) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');

// ---------------------------------------------------------------- sections

// "## Title" at line start (level 2 exactly). Returns the title or null.
function headingOf(line) {
  if (!line.startsWith('## ')) return null;
  return trim(line.slice(3));
}

// Splits the text into { before: lines, sections: [{ heading, lines }] }. A line inside a code fence
// is never a heading.
function split(text) {
  const before = [];
  const found = [];
  let cur = null;
  let fence = false;
  for (const raw of text.split('\n')) {
    const line = raw.length > 20_000 ? raw.slice(0, 20_000) : raw;
    const t = trim(line);
    if (t.startsWith('```')) fence = !fence;
    const h = fence ? null : headingOf(line);
    if (h !== null) { cur = { heading: h, lines: [] }; found.push(cur); continue; }
    (cur ? cur.lines : before).push(line);
  }
  return { before, found };
}

// Letter and display title of a heading: "A) Role Summary", "Block A - Role Summary", "Verdict (lead)".
function headingParts(h) {
  let letter = null;
  let title = h;
  const lower = h.toLowerCase();
  if (lower.startsWith('block ') && h.length > 7 && isLetter(h[6])) {
    letter = h[6].toUpperCase();
    let i = 7;
    if (h[i] === ')' || h[i] === '.' || h[i] === ':') i++;
    while (i < h.length && (isSpace(h[i]) || h[i] === '-' || h[i] === '—' || h[i] === '–')) i++;
    title = h.slice(i);
  } else if (h.length > 1 && isLetter(h[0]) && (h[1] === ')' || h[1] === '.' || h[1] === ':')) {
    letter = h[0].toUpperCase();
    title = trim(h.slice(2));
  }
  let lead = false;
  const low = title.toLowerCase();
  for (const mark of ['(lead)', '(verdict)']) {
    if (low.endsWith(mark)) { lead = true; title = trim(title.slice(0, title.length - mark.length)); break; }
  }
  return { letter, title: title || h, marked: lead };
}

const isTechnical = (h) => {
  const l = h.toLowerCase();
  return l.includes('machine summary') || l.includes('submitted') || l.includes('submit log') || l.includes('submit-log') || l.includes('submit  log');
};

// First readable line of a section, cleaned and cut. Tables, rules, headings and code fences are skipped.
function previewOf(lines) {
  for (const raw of lines) {
    const t = trim(cut(raw));
    if (!t || t[0] === '|' || t[0] === '#' || t.startsWith('```') || t.startsWith('---') || t.startsWith('***')) continue;
    const c = clean(t);
    if (!c) continue;
    return c.length > PREVIEW_MAX ? `${c.slice(0, PREVIEW_MAX - 1)}…` : c;
  }
  return null;
}

// First paragraph line that is not a field line, table or rule.
const proseLine = (lines) => {
  for (const raw of lines) {
    const t = trim(cut(raw));
    if (!t || t[0] === '|' || t[0] === '#' || t.startsWith('```') || t.startsWith('---') || t.startsWith('**') && t.includes(':**')) continue;
    const c = clean(t);
    if (c) return c;
  }
  return null;
};

// ---------------------------------------------------------------- header fields

// Reads "**Label:** value" (also "**Label**: value") lines. Only the first value of a label counts.
function headerFields(lines) {
  const out = {};
  for (const raw of lines) {
    const t = trim(cut(raw));
    if (!t.startsWith('**')) continue;
    const end = t.indexOf('**', 2);
    if (end < 0) continue;
    let label = t.slice(2, end);
    let rest = t.slice(end + 2);
    if (label.endsWith(':')) label = label.slice(0, -1);
    else if (rest.startsWith(':')) rest = rest.slice(1);
    else continue;
    const key = label.toLowerCase();
    if (!(key in out)) out[key] = trim(rest);
  }
  return out;
}

const safeUrl = (s) => {
  if (!s) return null;
  let u = s;
  if (u.startsWith('<') && u.endsWith('>')) u = u.slice(1, -1);
  const close = u.indexOf('](');
  if (u.startsWith('[') && close > 0 && u.endsWith(')')) u = u.slice(close + 2, -1);
  u = trim(u);
  const at = u.indexOf(':/' + '/');
  const scheme = at > 0 ? u.slice(0, at).toLowerCase() : '';
  if (scheme !== 'http' && scheme !== 'https') return null;
  if (u.length > 2000) return null;
  for (const c of u) if (c <= ' ') return null;
  return u;
};

function parseScore(s) {
  if (!s) return null;
  const t = clean(s);
  let i = 0;
  while (i < t.length && !(t[i] >= '0' && t[i] <= '9')) { if (i > 40) return null; i++; }
  if (i >= t.length) return null;
  let j = i;
  let dots = 0;
  while (j < t.length && ((t[j] >= '0' && t[j] <= '9') || (t[j] === '.' && ++dots < 2))) j++;
  const n = Number(t.slice(i, j));
  return Number.isFinite(n) && n >= 0 && n <= 5 ? n : null;
}

// The YAML lines inside the first code fence of the Machine Summary section, or null.
function machineLines(technical) {
  const sec = technical.find((s) => s.heading.toLowerCase().includes('machine summary'));
  if (!sec) return null;
  const body = [];
  let inside = false;
  for (const l of sec.content.split('\n')) {
    if (trim(l).startsWith('```')) { if (inside) break; inside = true; continue; }
    if (inside) body.push(l);
  }
  return inside ? body : null;
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : []);

function readSummary(raw) {
  const evidence = raw.score_evidence && typeof raw.score_evidence === 'object' && !Array.isArray(raw.score_evidence) ? raw.score_evidence : {};
  const reqs = (Array.isArray(raw.requirement_importance) ? raw.requirement_importance : [])
    .filter((r) => r && typeof r === 'object' && text(r.requirement) && Object.hasOwn(APPLY_LEVEL, text(r.importance)))
    .map((r) => ({ requirement: text(r.requirement), importance: text(r.importance), match: text(r.match) }));
  return {
    score: text(raw.score), legitimacy: text(raw.legitimacy_tier), archetype: text(raw.archetype), decision: text(raw.final_decision),
    strengths: strings(raw.top_strengths), hardStops: strings(raw.hard_stops), softGaps: strings(raw.soft_gaps),
    confidenceGaps: strings(raw.confidence_gaps), requirements: reqs,
    unknownEvidence: Object.entries(EVIDENCE_LABEL).filter(([k]) => evidence[k] === 'unknown').map(([, label]) => label),
  };
}

const rank = (a, b) => APPLY_LEVEL[a.importance] - APPLY_LEVEL[b.importance];
const pick = (reqs, match) => reqs.filter((r) => r.match === match && APPLY_LEVEL[r.importance] <= APPLY_LEVEL.meaningful).sort(rank);

// What holds the score down, near misses, what to verify, and the strengths. null when all are empty.
function leversOf(s) {
  const partial = pick(s.requirements, 'partial').map((r) => ({ text: r.requirement, importance: r.importance }));
  const listed = new Set(partial.map((r) => r.text.toLowerCase()));
  const levers = {
    holding: [
      ...s.hardStops.map((t) => ({ text: t, importance: null })),
      ...pick(s.requirements, 'missing').map((r) => ({ text: r.requirement, importance: r.importance })),
    ],
    close: [
      ...partial,
      ...[...new Set(s.softGaps)].filter((t) => !listed.has(t.toLowerCase())).map((t) => ({ text: t, importance: null })),
    ],
    verify: [...s.confidenceGaps, ...s.unknownEvidence.map((l) => `${l} evidence is unknown`)],
    strengths: s.strengths,
  };
  return levers.holding.length + levers.close.length + levers.verify.length + levers.strengths.length ? levers : null;
}

// Likely screening questions, most important requirement first, each requirement once.
function prepPackOf(s, limit = 6) {
  const seen = new Set();
  const out = [];
  for (const r of s.requirements.filter((x) => Object.hasOwn(QUESTIONS, x.match) && APPLY_LEVEL[x.importance] <= APPLY_LEVEL.meaningful).sort(rank)) {
    if (seen.has(r.requirement)) continue;
    seen.add(r.requirement);
    out.push({ ...r, question: QUESTIONS[r.match](r.requirement) });
    if (out.length >= limit) break;
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------- the parser

// Returns
//   { url, archetype, score, scoreText, legitimacy, decision, verdictLine,
//     levers, prepPack, sections, technical }
// score is a number from 0 to 5 or null. sections is a list of
//   { heading, title, letter, preview, lead, verdict, content }
// in file order (lead is true for the CV match block; verdict for the "(lead)" verdict block).
// technical is a list of { heading, content } (Machine Summary, submit log) or null.
// Everything missing is null; non text input gives the all null result.
export function parseReport(input) {
  const result = {
    url: null, archetype: null, score: null, scoreText: null, legitimacy: null, decision: null, verdictLine: null,
    levers: null, prepPack: null, sections: [], technical: null,
  };
  if (typeof input !== 'string' || !input) return result;
  try {
    const { before, found } = split(input);
    const fields = headerFields(before);
    const body = [];
    const tech = [];
    for (const f of found) {
      const content = f.lines.join('\n');
      if (isTechnical(f.heading)) { tech.push({ heading: f.heading, content }); continue; }
      const p = headingParts(f.heading);
      const cvMatch = p.title.toLowerCase().includes('cv match') || p.title.toLowerCase().includes('match with cv');
      body.push({
        heading: f.heading, title: p.title, letter: p.letter, preview: previewOf(f.lines),
        lead: p.letter === 'B' || cvMatch, verdict: p.marked && p.title.toLowerCase().startsWith('verdict'), content,
      });
    }
    result.sections = body;
    result.technical = tech.length ? tech : null;

    let summary = null;
    const yaml = machineLines(tech);
    if (yaml) summary = readSummary(parseYaml(yaml));

    const pickField = (name, fallback) => clean(fields[name] ?? '') || fallback || null;
    result.url = safeUrl(fields.url ?? '');
    result.archetype = pickField('archetype', summary?.archetype);
    result.scoreText = pickField('score', summary?.score);
    result.score = parseScore(fields.score) ?? parseScore(summary?.score);
    result.legitimacy = pickField('legitimacy', summary?.legitimacy);
    result.decision = pickField('decision', summary?.decision);

    const verdict = body.find((s) => s.verdict);
    result.verdictLine = (verdict && proseLine(verdict.content.split('\n'))) || proseLine(before.slice(0, 200).filter((l) => !trim(l).startsWith('# '))) || null;

    if (summary) {
      result.levers = leversOf(summary);
      result.prepPack = prepPackOf(summary);
    }
  } catch {
    return { ...result, sections: [], technical: null };
  }
  return result;
}
