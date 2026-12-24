// Adapted from the job-search web dashboard.
import { isDeepStrictEqual } from "node:util";
import { loadYaml } from "./yaml-document.mjs";

// Comment-preserving writes to config/profile.yml. js-yaml never emits
// comments, so a parse → merge → yaml.dump round trip drops every one of them,
// including the commented-out opt-in keys profile.example.yml documents. The
// routes that write this file only ever set known keys one level under a
// top-level section, so they edit those lines as text instead and leave every
// other line byte for byte (the approach onboard-write.mjs and fix-slugs.mjs
// take for the same reason).

/** @typedef {string | number | boolean | string[]} ProfileValue */

const q = (/** @type {string} */ s) => JSON.stringify(s);

/** @param {Exclude<ProfileValue, string[]>} value */
function scalar(value) {
  return typeof value === "string" ? q(value) : String(value);
}

/** @param {string} line */
function indentOf(line) {
  return /^[ ]*/.exec(line)?.[0] ?? "";
}

/** @param {string} line */
function isBlankOrComment(line) {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

/**
 * The trailing `# comment` of a `key: value` line, with its leading space.
 * A `#` inside a quoted scalar, including one inside a flow list such as
 * `["Role #1"]`, is not a comment. A quote opens a scalar only where a scalar
 * starts: at the start of the value, or inside a flow list or mapping after
 * `[ { ,` or a mapping `:` (one followed by a space, a flow indicator or the
 * end, or one right after a quoted key). The quotes in a plain `O'Brien`,
 * `John "Jack` or flow `[a:"b]` open nothing.
 * @param {string} value
 */
function trailingComment(value) {
  const flow = /^\s*[[{]/.test(value);
  let quote = "";
  let closedAt = -1;
  let scalarStart = true;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    const prev = i === 0 ? " " : value[i - 1];
    if (quote) {
      if (quote === '"' && c === "\\") i++;
      else if (c === quote && quote === "'" && value[i + 1] === "'") i++;
      else if (c === quote) [quote, closedAt] = ["", i];
    } else if (/\s/.test(c)) {
      continue;
    } else if ((c === '"' || c === "'") && scalarStart) {
      quote = c;
      scalarStart = false;
    } else if (c !== "#" || !/\s/.test(prev)) {
      const mappingColon = c === ":" && (closedAt === i - 1 || /^$|[\s,[\]{}]/.test(value[i + 1] ?? ""));
      scalarStart = flow && (/[[{,]/.test(c) || mappingColon);
    } else {
      let start = i;
      while (start > 0 && /\s/.test(value[start - 1])) start--;
      return value.slice(start);
    }
  }
  return "";
}

/**
 * The lines of one top-level block mapping: `[header, end)`, where `end` is
 * the next line that starts another top-level key. -1 when the section is
 * absent; null when its header is not a plain `section:` line.
 * @param {string[]} lines
 * @param {string} section
 */
function findSection(lines, section) {
  const headers = lines.flatMap((line, i) => (line.startsWith(`${section}:`) ? [i] : []));
  if (headers.length === 0) return -1;
  if (headers.length > 1 || !/^\s*(#.*)?$/.test(lines[headers[0]].slice(section.length + 1))) return null;
  const start = headers[0];
  let end = start + 1;
  while (end < lines.length && (isBlankOrComment(lines[end]) || /^\s/.test(lines[end]))) end++;
  // Comment lines at column 0 just before the next section document that
  // section, so they are not part of this one.
  while (end > start + 1 && (lines[end - 1].trim() === "" || /^#/.test(lines[end - 1]))) end--;
  return { start, end };
}

/**
 * The block-list items under the key at `at`. Comment lines between them, and
 * the trailing comment of an item line (`- "Old" # note`, which has no new
 * item to stay on), are returned as comment lines to keep ahead of the new
 * items.
 * @param {string[]} lines
 * @param {number} at
 * @param {number} end
 * @param {string} indent the key's own indent
 */
function listItems(lines, at, end, indent) {
  let last = at;
  for (let i = at + 1; i < end; i++) {
    if (isBlankOrComment(lines[i])) continue;
    if (/^\s*- /.test(lines[i]) && indentOf(lines[i]).length >= indent.length) last = i;
    else break;
  }
  const kept = lines.slice(at + 1, last + 1).flatMap((line) => {
    if (line.trim().startsWith("#")) return [line];
    const comment = /^\s*- /.test(line) ? trailingComment(line.replace(/^\s*-/, "")).trim() : "";
    return comment ? [`${indentOf(line)}${comment}`] : [];
  });
  const itemIndent = lines.slice(at + 1, last + 1).find((line) => /^\s*- /.test(line));
  return { last, kept, itemIndent: itemIndent ? indentOf(itemIndent) : `${indent}  ` };
}

/**
 * @param {string[]} lines
 * @param {string} section
 * @param {Record<string, ProfileValue>} values
 * @returns {boolean} false when the section has a shape this edit does not place
 */
function setSection(lines, section, values) {
  const found = findSection(lines, section);
  if (found === null) return false;
  if (found === -1) {
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length > 0 && lines[lines.length - 1].trim() !== "") lines.push("");
    lines.push(`${section}:`, "");
    return setSection(lines, section, values);
  }

  const { start } = found;
  let { end } = found;
  const firstChild = lines.slice(start + 1, end).find((line) => !isBlankOrComment(line));
  const indent = firstChild ? indentOf(firstChild) : "  ";
  for (const [key, value] of Object.entries(values)) {
    let at = -1;
    for (let i = start + 1; i < end && at === -1; i++) {
      if (lines[i].startsWith(`${indent}${key}:`)) at = i;
    }
    let block;
    if (Array.isArray(value)) {
      const items = value.map((item) => q(item));
      if (at === -1) {
        block = items.length ? [`${indent}${key}:`, ...items.map((item) => `${indent}  - ${item}`)] : [`${indent}${key}: []`];
      } else {
        const rest = lines[at].slice(indent.length + key.length + 1);
        const comment = trailingComment(rest);
        if (rest.slice(0, rest.length - comment.length).trim() === "") {
          const { last, kept, itemIndent } = listItems(lines, at, end, indent);
          const next = items.length
            ? [`${indent}${key}:${comment}`, ...kept, ...items.map((item) => `${itemIndent}- ${item}`)]
            : [`${indent}${key}: []${comment}`, ...kept];
          lines.splice(at, last - at + 1, ...next);
          end += next.length - (last - at + 1);
          continue;
        }
        lines[at] = `${indent}${key}: [${items.join(", ")}]${comment}`;
        continue;
      }
    } else if (at !== -1) {
      const rest = lines[at].slice(indent.length + key.length + 1);
      const comment = trailingComment(rest);
      // A block list under the key is replaced as a whole; own-line comments between its items stay.
      if (rest.slice(0, rest.length - comment.length).trim() === "") {
        const { last, kept } = listItems(lines, at, end, indent);
        if (last > at) {
          lines.splice(at, last - at + 1, `${indent}${key}: ${scalar(value)}${comment}`, ...kept);
          end -= last - at - kept.length;
          continue;
        }
      }
      lines[at] = `${indent}${key}: ${scalar(value)}${comment}`;
      continue;
    } else {
      block = [`${indent}${key}: ${scalar(value)}`];
    }
    // A new key goes after the section's last indented line.
    let insert = start + 1;
    for (let i = start + 1; i < end; i++) if (/^\s+\S/.test(lines[i])) insert = i + 1;
    lines.splice(insert, 0, ...block);
    end += block.length;
  }
  return true;
}

/**
 * Set `section.key` values in profile.yml text, keeping every other line.
 *
 * The edited text must parse to exactly `expected`, the document the route's
 * own merge produced. When it does not, or the file uses a shape the line edit
 * does not place (a flow `section: { … }`, a block scalar, an anchor), this
 * returns null and the caller writes `yaml.dump(expected)` as before, so no
 * input writes a different document than the merge did.
 *
 * @param {string} source the profile text the route parsed
 * @param {Record<string, Record<string, ProfileValue>>} patch section → key → value
 * @param {unknown} expected
 * @returns {string | null}
 */
export function patchProfileText(source, patch, expected) {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  for (const [section, values] of Object.entries(patch)) {
    if (!setSection(lines, section, values)) return null;
  }
  if (lines[lines.length - 1] !== "") lines.push("");
  const text = lines.join(eol);
  try {
    return isDeepStrictEqual(loadYaml(text), expected) ? text : null;
  } catch {
    return null;
  }
}

/**
 * Remove `section.key` (or a top level `key` when section is null) as lines.
 * Refuses a value that spans more lines (list, block text): the caller names the line.
 * @param {string[]} lines
 * @param {string | null} section
 * @param {string} key
 * @returns {{ error?: string, line?: number, emptied?: "deleted" | "null" | false }}
 */
function removeKey(lines, section, key) {
  let start = -1;
  let end = lines.length;
  let indent = "";
  if (section !== null) {
    const found = findSection(lines, section);
    if (found === -1) return {};
    if (found === null) {
      const at = lines.findIndex((l) => l.startsWith(`${section}:`));
      return { error: `"${section}:" is not written as plain lines`, line: at + 1 };
    }
    ({ start, end } = found);
    const child = lines.slice(start + 1, end).find((l) => !isBlankOrComment(l));
    indent = child ? indentOf(child) : "  ";
  }
  let at = -1;
  for (let i = start + 1; i < end; i++) if (lines[i].startsWith(`${indent}${key}:`)) at = i;
  if (at === -1) return {};
  let last = at;
  const keptComments = [];
  for (let i = at + 1; i < end; i++) {
    if (isBlankOrComment(lines[i])) continue;
    const deeper = indentOf(lines[i]).length > indent.length;
    // A block list (`- item` lines) goes with its key; own-line comments between its items stay.
    if (/^\s*- /.test(lines[i]) && indentOf(lines[i]).length >= indent.length) {
      ({ last } = listItems(lines, at, end, indent));
      for (let j = at + 1; j <= last; j++) if (lines[j].trim().startsWith("#")) keptComments.push(lines[j]);
      break;
    }
    if (deeper) return { error: `"${key}" is a group or text written over several lines (line ${at + 1})`, line: at + 1 };
    break;
  }
  lines.splice(at, last - at + 1, ...keptComments);
  end -= last - at + 1 - keptComments.length;
  if (section === null) return {};
  const rest = lines.slice(start + 1, end);
  if (rest.some((l) => !isBlankOrComment(l))) return { emptied: false };
  if (rest.every((l) => l.trim() === "")) {
    lines.splice(start, end - start);
    dropSeparator(lines, start);
    return { emptied: "deleted" };
  }
  return { emptied: "null" };
}

/**
 * A section was deleted at `start`: take one blank separator with it, so no double
 * blank line is left, and no stray blank line at the end of the file.
 * @param {string[]} lines
 * @param {number} start
 */
function dropSeparator(lines, start) {
  let j = start;
  while (j < lines.length && lines[j].trim() === "") j++;
  const blankBefore = start === 0 || lines[start - 1].trim() === "";
  if (j === lines.length) {
    // Only blank lines to the end: keep the last element (the file's own end), drop the rest.
    if (j - start > 1) lines.splice(start, j - start - 1);
    if (start >= 1 && blankBefore && lines.length > start - 1 + 1) lines.splice(start - 1, 1);
    else if (start >= 1 && blankBefore && lines.length === start) lines.splice(start - 1, 1);
  } else if (blankBefore && j > start) {
    lines.splice(start, j - start);
  }
}

/**
 * The 1-based line of `section.key` when its value is a group or a block text over several lines
 * (not a one line value and not a block list), else 0.
 * @param {string[]} lines
 * @param {string} section
 * @param {string} key
 */
function groupValueLine(lines, section, key) {
  const found = findSection(lines, section);
  if (found === null || found === -1) return 0;
  const child = lines.slice(found.start + 1, found.end).find((l) => !isBlankOrComment(l));
  const indent = child ? indentOf(child) : "  ";
  for (let at = found.start + 1; at < found.end; at++) {
    if (!lines[at].startsWith(`${indent}${key}:`)) continue;
    const rest = lines[at].slice(indent.length + key.length + 1);
    const value = rest.slice(0, rest.length - trailingComment(rest).length).trim();
    if (value !== "" && !/^[|>]/.test(value)) return 0;
    const next = lines.slice(at + 1, found.end).find((l) => !isBlankOrComment(l));
    if (next === undefined || indentOf(next).length <= indent.length) return 0;
    return /^\s*- /.test(next) && value === "" ? 0 : at + 1;
  }
  return 0;
}

/**
 * Change profile.yml text by key: set values and remove keys, one line each, so
 * every other line and every comment stays byte for byte. A path is [section, key]
 * or [key] (top level). Values are text or true/false.
 *
 * Refuses (never guesses) when the file has a shape the line edit does not place,
 * when a section is not a mapping, or when the edited text does not parse to
 * exactly the intended document. The answer then names a line to change by hand.
 *
 * @param {string} source
 * @param {{ set?: { path: string[], value: string | boolean }[], remove?: string[][] }} edits
 * @returns {{ text: string } | { error: string, line: number | null }}
 */
export function editProfileKeys(source, { set = [], remove = [] } = {}) {
  const refuse = (error, line = null) => ({ error, line });
  if (source.includes("\r\n") && /(^|[^\r])\n/.test(source)) return refuse("The file mixes two kinds of line ends, so it was not changed.");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  let doc;
  try { doc = loadYaml(source); } catch (e) {
    return refuse("The file is not valid YAML, so it was not changed.", Number.isInteger(e?.mark?.line) ? e.mark.line + 1 : null);
  }
  if (doc === null || doc === undefined) doc = {};
  if (typeof doc !== "object" || Array.isArray(doc)) return refuse("The file must hold named settings, so it was not changed.");
  const expected = structuredClone(doc);
  const lines = source.split(eol);
  const sectionLine = (s) => lines.findIndex((l) => l.startsWith(`${s}:`)) + 1 || null;
  const isMap = (v) => v && typeof v === "object" && !Array.isArray(v);

  for (const path of remove) {
    const [section, key] = path.length === 2 ? path : [null, path[0]];
    if (section !== null && expected[section] !== undefined && expected[section] !== null && !isMap(expected[section])) {
      return refuse(`"${section}" is not a group of settings, so it was not changed.`, sectionLine(section));
    }
    const r = removeKey(lines, section, key);
    if (r.error) return refuse(`${r.error}. Change it by hand.`, r.line);
    if (section === null) delete expected[key];
    else if (isMap(expected[section])) {
      delete expected[section][key];
      if (r.emptied === "deleted") delete expected[section];
      else if (r.emptied === "null") expected[section] = null;
    }
  }

  for (const { path, value } of set) {
    if (path.length === 2) {
      const [section, key] = path;
      if (expected[section] !== undefined && expected[section] !== null && !isMap(expected[section])) {
        return refuse(`"${section}" is not a group of settings, so it was not changed.`, sectionLine(section));
      }
      const group = groupValueLine(lines, section, key);
      if (group) return refuse(`"${key}" is a group of settings written over several lines, so it was not changed. Change line ${group} by hand.`, group);
      if (!setSection(lines, section, { [key]: value })) {
        return refuse(`"${section}:" is not written as plain lines, so it was not changed. Change it by hand.`, sectionLine(section));
      }
      expected[section] = { ...(expected[section] ?? {}), [key]: value };
    } else {
      const [key] = path;
      const at = lines.findIndex((l) => l.startsWith(`${key}:`));
      if (at === -1) {
        const last = lines.length > 0 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
        lines.splice(last, 0, `${key}: ${scalar(value)}`);
      } else {
        const next = lines.slice(at + 1).find((l) => !isBlankOrComment(l));
        if (next !== undefined && /^\s/.test(next)) return refuse(`"${key}" spans several lines. Change it by hand.`, at + 1);
        lines[at] = `${key}: ${scalar(value)}${trailingComment(lines[at].slice(key.length + 1))}`;
      }
      expected[key] = value;
    }
  }

  const text = lines.join(eol);
  try {
    if (isDeepStrictEqual(loadYaml(text) ?? {}, expected)) return { text };
  } catch { /* falls to the refusal */ }
  const firstPath = [...remove, ...set.map((s) => s.path)][0];
  return refuse("The file has a shape that cannot be changed line by line, so it was not changed. Change the look keys by hand.", firstPath ? sectionLine(firstPath[0]) : null);
}
