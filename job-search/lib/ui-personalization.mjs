// Adapted from the job-search web dashboard.
// Section writer for modes/_profile.md: check the input, render each section, splice only those bodies.
import { NOTES_START, NOTES_END } from "./ui-write-notes.mjs";
import { SECTIONS } from "./personalization.mjs";

const str = (v, max = 600) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : undefined);
const strList = (v, max = 8) =>
  Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, max) : undefined;
// Markdown table cells cannot contain a pipe or a newline; scrub rather than reject.
const cell = (v) => (str(v, 200) ?? "").replace(/\|/g, "/");

/**
 * Hand-validate a raw setPersonalization payload (house style: no zod; keep
 * only well-formed fields). Unknown keys are dropped, junk rows are dropped,
 * and an empty result means "nothing to write".
 */
export function coercePersonalization(raw) {
  if (!raw || typeof raw !== "object") return {};
  const out = {};

  if (Array.isArray(raw.targetRoles)) {
    const rows = raw.targetRoles
      .map((r) => (r && typeof r === "object" ? { archetype: str(r.archetype, 80), axes: str(r.axes, 200), buys: str(r.buys, 200) } : null))
      .filter((r) => r && r.archetype)
      .slice(0, 8);
    if (rows.length) out.targetRoles = rows;
  }
  if (Array.isArray(raw.adaptiveFraming)) {
    const rows = raw.adaptiveFraming
      .map((r) => (r && typeof r === "object" ? { role: str(r.role, 80), emphasize: str(r.emphasize, 200), proof: str(r.proof, 160) } : null))
      .filter((r) => r && r.role && r.emphasize)
      .slice(0, 8);
    if (rows.length) out.adaptiveFraming = rows;
  }
  const exit = str(raw.exitNarrative, 1200);
  if (exit) out.exitNarrative = exit;
  const cross = str(raw.crossCuttingAdvantage, 600);
  if (cross) out.crossCuttingAdvantage = cross;
  if (raw.portfolio && typeof raw.portfolio === "object") {
    const url = str(raw.portfolio.url, 300);
    if (url && /^https?:\/\//i.test(url)) {
      out.portfolio = { url, description: str(raw.portfolio.description, 300), whenToShare: str(raw.portfolio.whenToShare, 200) };
    }
  }
  const comp = str(raw.compTargets, 800);
  if (comp) out.compTargets = comp;
  const scripts = strList(raw.negotiationScripts, 6);
  if (scripts?.length) out.negotiationScripts = scripts;
  const loc = strList(raw.locationPolicy, 8);
  if (loc?.length) out.locationPolicy = loc;
  return out;
}

/** Render one section body (no heading) from its coerced value. */
export function renderSection(id, value) {
  switch (id) {
    case "targetRoles":
      return [
        "| Archetype | Thematic axes | What they buy |",
        "|-----------|---------------|---------------|",
        ...value.map((r) => `| **${cell(r.archetype)}** | ${cell(r.axes)} | ${cell(r.buys)} |`),
      ].join("\n");
    case "adaptiveFraming":
      return [
        "| If the role is... | Emphasize about you... | Proof point sources |",
        "|-------------------|------------------------|---------------------|",
        ...value.map((r) => `| ${cell(r.role)} | ${cell(r.emphasize)} | ${cell(r.proof) || "cv.md"} |`),
      ].join("\n");
    case "exitNarrative":
    case "crossCuttingAdvantage":
    case "compTargets":
      // Prose passthrough — but never let a body open with its own `## `: the
      // merge finds sections by heading, so that would silently start a new
      // section instead of filling this one.
      return String(value).replace(/^\s*#{1,6}\s+/, "");
    case "portfolio":
      return [
        `- url: ${value.url}`,
        value.description ? `- what: ${value.description}` : null,
        value.whenToShare ? `- when_to_share: ${value.whenToShare}` : null,
      ].filter(Boolean).join("\n");
    case "negotiationScripts":
      return value.map((s) => `> "${s.replace(/^["“]|["”]$/g, "")}"`).join("\n\n");
    case "locationPolicy":
      return value.map((l) => `- ${l}`).join("\n");
    default:
      return "";
  }
}


export class UnsureProfileParseError extends Error {
  constructor(reason) {
    super(`modes/_profile.md was left untouched: ${reason}`);
    this.name = "UnsureProfileParseError";
    this.code = "PROFILE_PARSE_UNSURE";
  }
}


/**
 * Replace only the bodies of the given sections, by source offset: every byte
 * outside a replaced body — other sections, line endings, blank lines, the
 * notes block, hand edits — is the byte that was there. A section whose heading
 * is absent is appended — before the assistant's notes block when that lives in
 * its own section, so the notes stay last the way rememberFact() expects.
 * Throws UnsureProfileParseError rather than guess at a boundary.
 */
export function mergeSections(existingMd, rendered, core) {
  const { scanHeadings, SECTIONS } = core;
  // Contract: bodies arrive already rendered (renderSection). Fail loudly here
  // rather than let an array or object stringify into the user's file.
  for (const [id, body] of Object.entries(rendered ?? {})) {
    if (typeof body !== "string") throw new TypeError(`mergeSections: rendered["${id}"] must be a string (call renderSection first)`);
  }
  const text = String(existingMd ?? "");
  const { heads, unsure } = scanHeadings(text);
  if (unsure) throw new UnsureProfileParseError(unsure);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const bodyOf = (id) => rendered[id].replace(/\r?\n/g, eol);

  const edits = [];
  const missing = [];
  for (const s of SECTIONS) {
    if (rendered?.[s.id] === undefined) continue;
    const found = heads.filter((h) => h.level === 2 && h.heading === s.heading);
    if (found.length > 1) throw new UnsureProfileParseError(`"${s.heading}" appears ${found.length} times`);
    if (found.length === 0) {
      missing.push(s);
      continue;
    }
    const h = found[0];
    const region = text.slice(h.bodyStart, h.end);
    if (region.includes(NOTES_START) || region.includes(NOTES_END)) {
      throw new UnsureProfileParseError(`"${s.heading}" contains the assistant's notes block`);
    }
    // Keep the blank lines around the old body; swap only what sits between them.
    const lead = /^(?:[ \t]*\r?\n)*/.exec(region)[0];
    const trail = /\s*$/.exec(region.slice(lead.length))[0];
    if (lead.length === region.length) {
      // No body yet: there is no spacing to keep, so lay out a normal one.
      const open = h.bodyStart > h.start && text[h.bodyStart - 1] === "\n" ? eol : eol + eol;
      edits.push({ start: h.bodyStart, end: h.end, text: open + bodyOf(s.id) + eol + (h.end < text.length ? eol : "") });
    } else {
      edits.push({ start: h.bodyStart + lead.length, end: h.end - trail.length, text: bodyOf(s.id) });
    }
  }

  const notes = heads.findIndex((h) => h.level === 2 && text.slice(h.bodyStart, h.end).includes(NOTES_START));
  if (missing.length) {
    const at = notes === -1 ? text.length : heads[notes].start;
    const before = text.slice(0, at);
    const gap = !before ? "" : !before.endsWith("\n") ? eol + eol : /(?:^|\n)[ \t]*\r?\n$/.test(before) ? "" : eol;
    const block = missing.map((s) => `${s.heading}${eol}${eol}${bodyOf(s.id)}${eol}`).join(eol);
    edits.push({ start: at, end: at, text: gap + block + (at < text.length ? eol : "") });
  }

  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  // Last gate: the result must parse cleanly into exactly the headings we meant
  // to leave. A body that opens a fence or a comment would otherwise swallow
  // the sections after it on the NEXT read.
  const names = heads.map((h) => h.heading);
  names.splice(notes === -1 ? names.length : notes, 0, ...missing.map((s) => s.heading));
  const after = scanHeadings(out);
  if (after.unsure || after.heads.length !== names.length || after.heads.some((h, i) => h.heading !== names[i])) {
    throw new UnsureProfileParseError("the new text would change where the file's sections begin and end");
  }
  return out;
}
