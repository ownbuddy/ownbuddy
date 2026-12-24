// Filter lists of portals.yml for the confirmation page (before and after). A small line reader, read only.
// The real change is made by the career tools (ui-write portals-filters); this only shows what is there now.
import { join } from 'node:path';
import { readText } from '../files.mjs';

const TIERS = [['title_filter', 'positive', 'positive'], ['title_filter', 'negative', 'negative'], ['location_filter', 'allow', 'allow'],
  ['location_filter', 'block', 'block'], ['location_filter', 'always_allow', 'alwaysAllow'], ['location_filter', 'block_hard', 'blockHard']];
const MAX_LINES = 20000;

function unquote(v) {
  const s = v.replace(/\s+#.*$/, '').trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).split("''").join("'");
  return s;
}

// { positive, negative, allow, block, alwaysAllow, blockHard } (empty lists when the file or a list is missing), or null when no file.
export function readPortalFilters(dataDir) {
  const text = readText(join(dataDir, 'career', 'portals.yml'));
  const out = Object.fromEntries(TIERS.map(([, , n]) => [n, []]));
  if (text === null) return null;
  const lines = text.split('\n').slice(0, MAX_LINES);
  for (const [section, key, name] of TIERS) {
    const head = lines.findIndex((l) => l.replace(/\s+#.*$/, '').trimEnd() === `${section}:`);
    if (head < 0) continue;
    let k = -1;
    for (let i = head + 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.trim() === '' || l.trim().startsWith('#')) continue;
      if (/^\S/.test(l)) break; // next top level key
      if (l.trim() === `${key}:`) { k = i; break; }
    }
    if (k < 0) continue;
    const indent = lines[k].length - lines[k].trimStart().length;
    for (let i = k + 1; i < lines.length; i++) {
      const l = lines[i];
      if (l.trim() === '' || l.trim().startsWith('#')) continue;
      const here = l.length - l.trimStart().length;
      const item = /^\s*-\s+(.*)$/.exec(l);
      if (!item || here < indent) break;
      const v = unquote(item[1]);
      if (v) out[name].push(v);
    }
  }
  return out;
}

// [{ name, url }] of the tracked companies, by line scan (a name line and the careers_url line inside its block).
export function readPortalCompanies(dataDir) {
  const text = readText(join(dataDir, 'career', 'portals.yml'));
  if (text === null) return [];
  const out = [];
  let cur = null;
  let curIndent = 0;
  for (const l of text.split('\n').slice(0, MAX_LINES)) {
    const head = /^(\s*)-\s+name:\s*(.*)$/.exec(l);
    if (head) {
      cur = { name: unquote(head[2]), url: '' };
      curIndent = head[1].length;
      out.push(cur);
      continue;
    }
    if (cur && l.trim() !== '' && !l.trim().startsWith('#') && l.length - l.trimStart().length <= curIndent) cur = null;
    const u = cur && /^\s*careers_url:\s*(.*)$/.exec(l);
    if (u) cur.url = unquote(u[1]);
  }
  return out.filter((c) => c.name);
}
