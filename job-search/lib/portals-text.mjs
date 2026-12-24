// Line edits of portals.yml that keep every comment and every commented-out company.
// Copied from the old dashboard (web/src/lib/portals-config.mjs) and cut down: no yaml.dump fallback,
// because a dump would drop the comments. A shape these edits cannot place is refused instead.
import { isDeepStrictEqual } from 'node:util';
import { loadYaml } from './yaml-document.mjs';

export const isMapping = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isTopLevelKey = (line) => /^[^\s#-]/.test(line);
const isNote = (line) => line.trim() === '' || line.trim().startsWith('#');
const indentOf = (line) => line.length - line.trimStart().length;

// Filter lists the page may change: [section, key, name used by the page].
export const FILTER_TIERS = [
  ['title_filter', 'positive', 'positive'],
  ['title_filter', 'negative', 'negative'],
  ['location_filter', 'allow', 'allow'],
  ['location_filter', 'block', 'block'],
  ['location_filter', 'always_allow', 'alwaysAllow'],
  ['location_filter', 'block_hard', 'blockHard'],
];

export function parsePortals(text) {
  const doc = loadYaml(text);
  return isMapping(doc) ? doc : null;
}

// Replace (or add) one list, section.key, in the lines. null for a shape this edit does not handle.
export function setListInText(lines, section, key, items) {
  const head = lines.findIndex((l) => new RegExp(`^${section}:\\s*(#.*)?$`).test(l));
  if (head < 0) {
    if (lines.some((l) => l.startsWith(`${section}:`))) return null;
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push(`${section}:`, `  ${key}:`, ...items.map((i) => `    - ${JSON.stringify(i)}`), '');
    return lines;
  }
  let end = head + 1;
  while (end < lines.length && !isTopLevelKey(lines[end])) end++;
  const child = lines.slice(head + 1, end).find((l) => !isNote(l));
  const childIndent = child ? ' '.repeat(indentOf(child)) : '  ';
  const at = lines.findIndex((l, i) => i > head && i < end && l.startsWith(`${childIndent}${key}:`));
  if (at < 0) {
    lines.splice(head + 1, 0, `${childIndent}${key}:`, ...items.map((i) => `${childIndent}  - ${JSON.stringify(i)}`));
    return lines;
  }
  const value = lines[at].slice(childIndent.length + key.length + 1).replace(/\s+#.*$/, '').trim();
  if (value !== '' && !/^\[.*\]$/.test(value)) return null;
  let last = at;
  for (let i = at + 1; i < end; i++) {
    if (isNote(lines[i])) continue;
    const sameIndentItem = indentOf(lines[i]) === childIndent.length && lines[i].trimStart().startsWith('- ');
    if (indentOf(lines[i]) <= childIndent.length && !sameIndentItem) break;
    last = i;
  }
  const body = lines.slice(at + 1, last + 1);
  const firstItem = body.find((l) => !isNote(l));
  const itemIndent = firstItem ? ' '.repeat(indentOf(firstItem)) : `${childIndent}  `;
  lines.splice(at, last - at + 1, `${childIndent}${key}:`, ...body.filter(isNote), ...items.map((i) => `${itemIndent}- ${JSON.stringify(i)}`));
  return lines;
}

// lists: { positive, negative, allow, block, alwaysAllow, blockHard } (only the given ones change).
// Returns { text } or { error }. The result must parse to exactly the expected document.
export function patchFilters(source, lists) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  let lines = source.split(/\r?\n/);
  const before = parsePortals(source) ?? {};
  const expected = structuredClone(before);
  for (const [section, key, name] of FILTER_TIERS) {
    if (!Array.isArray(lists[name])) continue;
    if (lists[name].length === 0 && !(isMapping(before[section]) && key in before[section])) continue; // nothing to clear
    lines = setListInText(lines, section, key, lists[name]);
    if (!lines) return { error: 'portals.yml has a shape this page cannot edit safely. Change it by hand.' };
    if (!isMapping(expected[section])) expected[section] = {};
    expected[section][key] = [...lists[name]];
  }
  const text = lines.join(eol);
  try {
    if (!isDeepStrictEqual(loadYaml(text), expected)) return { error: 'The edit did not come out as planned, so nothing was written.' };
  } catch {
    return { error: 'The edit did not come out as valid YAML, so nothing was written.' };
  }
  return { text };
}

// Point one tracked company at a new careers_url (a line edit inside its own block).
export function patchCompanyUrl(source, name, url) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const heads = [];
  lines.forEach((l, i) => {
    const m = /^(\s*)-\s+name:\s*(.*?)\s*(?:#.*)?$/.exec(l);
    if (m) {
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (v === name) heads.push({ i, indent: m[1].length });
    }
  });
  if (heads.length === 0) return { error: 'That company is not in portals.yml' };
  if (heads.length > 1) return { error: 'More than one company has that name' };
  const { i, indent } = heads[0];
  let end = i + 1;
  while (end < lines.length && !(lines[end].trim() !== '' && !isNote(lines[end]) && indentOf(lines[end]) <= indent)) end++;
  const at = lines.findIndex((l, k) => k > i && k < end && /^\s*careers_url:/.test(l));
  const keyIndent = ' '.repeat(indent + 2);
  if (at >= 0) lines[at] = `${lines[at].match(/^\s*/)[0]}careers_url: ${JSON.stringify(url)}`;
  else lines.splice(i + 1, 0, `${keyIndent}careers_url: ${JSON.stringify(url)}`);
  const text = lines.join(eol);
  try {
    const doc = parsePortals(text);
    const hit = (doc?.tracked_companies ?? []).filter((c) => isMapping(c) && c.name === name);
    if (hit.length !== 1 || hit[0].careers_url !== url) return { error: 'The edit did not come out as planned, so nothing was written.' };
  } catch {
    return { error: 'The edit did not come out as valid YAML, so nothing was written.' };
  }
  return { text };
}
