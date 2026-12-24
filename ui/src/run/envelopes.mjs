// Pure parsers for what Claude writes inline (the evaluation report and the tailored CV HTML), plus the run outcome checks.
// Nothing here reads or writes a file.

// ---- Evaluation report ----
export const REPORT_OPEN = '<<report-md>>';
export const REPORT_CLOSE = '<</report-md>>';
const REPORT_OPENER = /^<<report-md>>[ \t]*$/gm;
const REPORT_CLOSER = /^<<\/report-md>>[ \t]*$/gm;

export const REPORT_ENVELOPE_INSTRUCTION =
  `Do NOT save or edit any file, and do not run reserve-report-num.mjs or merge-tracker.mjs. The platform shows your output to the user, who decides what is saved. Instead OUTPUT the finished report markdown inline, between two marker lines. The first line contains only \`${REPORT_OPEN}\`, then the complete report (header, Machine Summary YAML fence, blocks A to G), then a final line containing only \`${REPORT_CLOSE}\`. Each marker appears exactly once. Emit the WHOLE report. Never abbreviate, summarize, or write "unchanged".`;

export function parseReportEnvelope(text) {
  if (typeof text !== 'string') return { ok: false, error: 'No agent output to read a report from.' };
  const normalized = text.replace(/\r\n/g, '\n');
  const openers = [...normalized.matchAll(REPORT_OPENER)];
  if (openers.length === 0) return { ok: false, error: 'Claude gave no report block, so there is no report to save.' };
  if (openers.length > 1) return { ok: false, error: `Found ${openers.length} report blocks; refusing to guess which is the real report.` };
  const opener = openers[0];
  const afterOpener = normalized.slice(opener.index + opener[0].length);
  const closers = [...afterOpener.matchAll(REPORT_CLOSER)];
  if (closers.length === 0) return { ok: false, error: 'The report block was never closed, so the report is incomplete.' };
  if (closers.length !== 1) return { ok: false, error: `Found ${closers.length} report block ends; refusing to guess where the report ends.` };
  const markdown = afterOpener.slice(0, closers[0].index).replace(/^\n/, '').replace(/\n$/, '');
  if (!markdown.trim()) return { ok: false, error: 'The report block was empty.' };
  if (!/^#\s/m.test(markdown)) return { ok: false, error: 'The report has no title, so the output is incomplete.' };
  if (!/##\s*Machine Summary/i.test(markdown)) return { ok: false, error: 'The report has no Machine Summary, so the tracker row cannot be built from it.' };
  return { ok: true, markdown };
}

// ---- Tailored CV ----
export const PAGE_FORMATS = new Set(['a4', 'letter']);
export const DEFAULT_PAGE_FORMAT = 'letter';
export const CV_OPEN = '<<cv-html';
export const CV_CLOSE = '<</cv-html>>';
const CV_OPENER = /^<<cv-html(?:[ \t]+format="([^"\n]*)")?>>[ \t]*$/gm;
const CV_CLOSER = /^<<\/cv-html>>[ \t]*$/m;

export const CV_ENVELOPE_INSTRUCTION =
  `Do NOT save or edit any file. The platform keeps your output for the user to review. Instead OUTPUT the finished HTML inline, between two marker lines. The first line contains only the opening marker carrying your chosen page format, \`${CV_OPEN} format="a4">>\` or \`${CV_OPEN} format="letter">>\`, and nothing else on that line. Choose letter for a US or Canada company, otherwise a4. Then the complete HTML document, then a final line containing only \`${CV_CLOSE}\`. Each marker appears exactly once. Emit the WHOLE document from <!DOCTYPE html> to </html>. Never abbreviate, summarize, or write "unchanged".`;

export function parseCvEnvelope(text) {
  if (typeof text !== 'string') return { ok: false, error: 'No agent output to read a CV from.' };
  const normalized = text.replace(/\r\n/g, '\n');
  const openers = [...normalized.matchAll(CV_OPENER)];
  if (openers.length === 0) return { ok: false, error: 'Claude gave no CV block, so there is no CV to render.' };
  if (openers.length > 1) return { ok: false, error: `Found ${openers.length} CV blocks; refusing to guess which is the real CV.` };
  const opener = openers[0];
  const afterOpener = normalized.slice(opener.index + opener[0].length);
  const closer = CV_CLOSER.exec(afterOpener);
  if (!closer) return { ok: false, error: 'The CV block was never closed, so the CV output is incomplete.' };
  const html = afterOpener.slice(0, closer.index).replace(/^\n/, '').replace(/\n$/, '');
  if (!html.trim()) return { ok: false, error: 'The CV block was empty.' };
  if (!/<\/html\s*>/i.test(html)) return { ok: false, error: 'The CV was cut off before its closing html tag, so the output is incomplete.' };
  const warnings = [];
  let format = DEFAULT_PAGE_FORMAT;
  if (opener[1] === undefined) warnings.push(`Claude declared no page format, so ${DEFAULT_PAGE_FORMAT} is used.`);
  else if (PAGE_FORMATS.has(opener[1].trim().toLowerCase())) format = opener[1].trim().toLowerCase();
  else warnings.push(`Unrecognized page format "${opener[1]}", so ${DEFAULT_PAGE_FORMAT} is used.`);
  return { ok: true, html, format, warnings };
}

// The tailored CV as content (JSON), not HTML. Our code puts it into the chosen design (cv-design.mjs build).
export const CV_JSON_OPEN = '<<cv-json>>';
export const CV_JSON_CLOSE = '<</cv-json>>';
export const MAX_CV_JSON = 500 * 1024;
const CV_JSON_OPENER = /^<<cv-json>>[ \t]*$/gm;
const CV_JSON_CLOSER = /^<<\/cv-json>>[ \t]*$/m;

export const CV_JSON_INSTRUCTION =
  `Do NOT save or edit any file, and do not write HTML. OUTPUT the tailored CV as ONE JSON object in the "JSON Input Schema" of modes/pdf.md, between two marker lines. The first line contains only \`${CV_JSON_OPEN}\`, then the JSON, then a final line containing only \`${CV_JSON_CLOSE}\`. Each marker appears exactly once. Leave out page_format; put the employer's two letter country code in "country" when it is known. The JSON must be complete: never abbreviate or write "unchanged".`;

export function parseCvJsonEnvelope(text) {
  if (typeof text !== 'string') return { ok: false, error: 'No agent output to read a CV from.' };
  const normalized = text.replace(/\r\n/g, '\n');
  const openers = [...normalized.matchAll(CV_JSON_OPENER)];
  if (openers.length === 0) return { ok: false, error: 'Claude gave no CV content block, so there is no CV to build.' };
  if (openers.length > 1) return { ok: false, error: `Found ${openers.length} CV content blocks; refusing to guess which is the real CV.` };
  const rest = normalized.slice(openers[0].index + openers[0][0].length);
  const closer = CV_JSON_CLOSER.exec(rest);
  if (!closer) return { ok: false, error: 'The CV content was cut off before its closing marker, so it is incomplete.' };
  const body = rest.slice(0, closer.index).trim().replace(/^```(?:json)?\s*\n/, '').replace(/\n```$/, '').trim();
  if (!body) return { ok: false, error: 'The CV content block was empty.' };
  if (body.length > MAX_CV_JSON) return { ok: false, error: 'The CV content is too big.' };
  let payload;
  try { payload = JSON.parse(body); } catch { return { ok: false, error: 'The CV content is not valid JSON, so it may have been cut off.' }; }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'The CV content must be one JSON object.' };
  return { ok: true, payload };
}

// ---- Run outcome checks ----
export function evaluateRunOutcome({ envelope, noOutputMessage, sawError, cleanExit }) {
  if (noOutputMessage) return { ok: false, message: noOutputMessage };
  if (envelope?.ok !== true || !cleanExit || sawError) {
    const why = envelope && envelope.ok === false ? ` (${envelope.error})` : '';
    return { ok: false, message: `This evaluation did not produce a report to save, so nothing was proposed. Run it again to check.${why}` };
  }
  return { ok: true };
}

export function pdfRunOutcome({ envelope, noOutputMessage, sawError, cleanExit }) {
  if (noOutputMessage) return { ok: false, message: noOutputMessage };
  if (envelope?.ok !== true || !cleanExit || sawError) {
    const why = envelope && envelope.ok === false ? ` (${envelope.error})` : '';
    return { ok: false, message: `This run did not produce a tailored CV to render, so no PDF was proposed. Run it again to check.${why}` };
  }
  return { ok: true };
}

// ---- Report fields (company, role, score) for the proposal sentence ----
const YAML_FENCE = /##\s*Machine Summary\s*\n+```(?:yaml|yml)?\s*\n([\s\S]*?)\n```/i;
const TITLE_RE = /^#\s+Evaluation:\s+(.+?)\s+(?:—|--|–|-)\s+(.+)$/m;
const TSV_BREAK = /[\t\r\n]/;

export function yamlScalar(block, key) {
  const m = String(block ?? '').match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
  if (!m) return null;
  let v = m[1].trim();
  if (!v || v === 'null' || v === '~') return null;
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v.trim() || null;
}

export function formatScore(raw) {
  const m = String(raw ?? '').trim().match(/^(\d+(?:\.\d+)?)(?:\/5)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 5 ? `${n.toFixed(1)}/5` : null;
}

export function parseReportMeta(markdown) {
  const text = String(markdown ?? '');
  const fence = text.match(YAML_FENCE)?.[1] ?? '';
  const title = text.match(TITLE_RE);
  const company = yamlScalar(fence, 'company') || title?.[1]?.trim() || null;
  const role = yamlScalar(fence, 'role') || title?.[2]?.trim() || null;
  const score = formatScore(yamlScalar(fence, 'score'));
  const via = yamlScalar(fence, 'via');
  if (!company || !role) return { ok: false, error: 'The report is missing a company or a role, so the tracker row cannot be built.' };
  if (!score) return { ok: false, error: 'The report is missing a numeric score, so the tracker row cannot be built.' };
  for (const [field, value] of [['company', company], ['role', role], ['score', score], ['via', via]]) {
    if (typeof value === 'string' && TSV_BREAK.test(value)) return { ok: false, error: `The report has a tab or a new line in ${field}, so the tracker row cannot be built.` };
  }
  return { ok: true, company, role, score, via };
}

// ---- JSON out of a text answer ----
export function extractJsonObject(text) {
  // Strip only a fence that WRAPS the message, never every fence in it.
  //
  // A global strip reaches inside JSON string values: an answer containing a
  // code block arrives as {"answer":"...```js\nfoo()\n```..."} and comes back
  // as "...js\nfoo()\n...", with `cutOff: false` — clean success, corrupted
  // text, straight into a prefilled application form. Applicants describing
  // technical work are exactly the population that pastes code fences.
  //
  // Anchored replacements cannot reach a value, because a fence inside a JSON
  // string is neither at the start nor the end of the message. Prose before the
  // fence is fine either way: the scanner below seeks the first `{`, and a
  // trailing fence sits past the matching `}`.
  const s = text
    .replace(/^\s*```(?:json)?[^\S\n]*\n?/i, "")
    .replace(/\n?[^\S\n]*```\s*$/, "");
  const start = s.indexOf("{");
  if (start === -1) return { obj: null, cutOff: false };

  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end !== -1) {
    try {
      return { obj: JSON.parse(s.slice(start, end + 1)), cutOff: false };
    } catch {
      /* malformed even though balanced — fall through to salvage */
    }
  }

  // Truncated / unbalanced: walk back from successive STRUCTURAL commas
  // (commas outside any string), closing the JSON at each candidate boundary
  // and parsing the largest prefix that is valid.
  //
  // Each candidate prefix gets ITS OWN pad, computed from that prefix's own
  // open/close count — not the whole fragment's. An earlier field is usually
  // closed at a shallower depth than whatever the cutOff tail was mid-way
  // through, so a pad sized for the full (broken) fragment almost never
  // matches what an earlier, complete field needs to close.
  //
  // Both the brace count and the backtrack points must ignore STRING content:
  // a completed field's own string value can legitimately contain a literal
  // '{', '}', or ',' (free text, a code snippet, a JSON example in prose), and
  // counting those as structural corrupts the pad for an otherwise perfectly
  // valid, already-complete field, or picks a backtrack point that lands
  // mid-string.
  //
  // `start` is an offset into `s`; every index used below (`prevComma`, loop
  // positions) is relative to `frag = s.slice(start)`, i.e. 0-based from a
  // DIFFERENT origin. Comparing a frag-relative index against `start` (an
  // s-relative one) is a unit mismatch: whenever there is enough leading
  // prose that `start` alone exceeds `frag.length`, EVERY frag-relative
  // comma index satisfies `<= start` trivially, so backtracking stops on its
  // first attempt even when a valid earlier candidate exists inside frag.
  //
  // A backtrack candidate must also land at ROOT-OBJECT depth (depth 1, i.e.
  // directly inside the outer `{`) — not at any structural comma regardless
  // of nesting. A comma one level deeper separates two properties WITHIN one
  // field's own value object ("value" from "needs_confirmation", say), and
  // that field is only complete once BOTH have arrived. Accepting a
  // depth-2+ comma as a boundary can close that field early and hand back a
  // FABRICATED partial answer that looks complete but silently dropped
  // content the planner never finished writing — worse than omitting the
  // field, because the caller has no way to tell the two apart.
  const frag = s.slice(start);
  const structural = new Array(frag.length).fill(false);
  const depths = new Array(frag.length).fill(0);
  {
    let inStr2 = false;
    let esc2 = false;
    let depth2 = 0;
    for (let i = 0; i < frag.length; i++) {
      const c = frag[i];
      structural[i] = !inStr2;
      depths[i] = depth2;
      if (inStr2) {
        if (esc2) esc2 = false;
        else if (c === "\\") esc2 = true;
        else if (c === '"') inStr2 = false;
      } else if (c === '"') inStr2 = true;
      else if (c === "{") depth2++;
      else if (c === "}") depth2--;
    }
  }
  const lastStructuralComma = (before) => {
    for (let i = before - 1; i >= 0; i--) {
      if (frag[i] === "," && structural[i] && depths[i] === 1) return i;
    }
    return -1;
  };

  for (let tryEnd = frag.length; tryEnd > 0; ) {
    const body = frag.slice(0, tryEnd).replace(/,\s*$/, "");
    let open = 0;
    let close = 0;
    for (let i = 0; i < body.length; i++) {
      if (!structural[i]) continue;
      if (body[i] === "{") open++;
      else if (body[i] === "}") close++;
    }
    const pad = "}".repeat(Math.max(0, open - close));
    try {
      return { obj: JSON.parse(body + pad), cutOff: true };
    } catch {
      const prevComma = lastStructuralComma(tryEnd);
      if (prevComma < 0) break;
      tryEnd = prevComma;
    }
  }
  return { obj: null, cutOff: true };
}
