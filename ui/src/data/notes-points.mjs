// Open points and done points of one topic's notes.md. Pure: text in, text out; data/notes-write.mjs writes the file.
// A point is one bullet line ("- ", "* " or "1. ", an optional "[ ]") under "## Open points", with its indented lines.
// Done moves it, as it was written, to "## Done points" (made right after Open points) with " (done YYYY-MM-DD)" at the end,
// newest first. Undo takes the tag off and puts it back at the end of Open points. Format: notes/README.md.
import { createHash } from 'node:crypto';

export const POINT_ID = /^[0-9a-f]{12}$/;
const BULLET = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$/;
const DONE_TAG = /\s*\(done (\d{4}-\d{2}-\d{2})\)\s*$/;
const NOTED = /\s*\((\d{4}-\d{2}-\d{2})\)\s*$/;
const OPEN = 'open points';
const DONE = 'done points';

export const pointId = (line) => createHash('sha256').update(line.trim()).digest('hex').slice(0, 12);
const linesOf = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
const join = (lines) => `${lines.join('\n').trimEnd()}\n`; // other blank lines in the file stay as they were

// [heading index, end index] of a "## Title" section, or null.
function rangeOf(lines, want) {
  const at = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === want);
  if (at < 0) return null;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end += 1;
  return [at, end];
}

// The points of one section: [{ id, line, at, size, text, noted, done }]. size counts the indented lines after it.
function pointsIn(lines, want) {
  const r = rangeOf(lines, want);
  if (!r) return [];
  const out = [];
  const seen = new Map(); // the same line twice gets a different id each time
  const indented = (k) => k < r[1] && /^[ \t]+\S/.test(lines[k]);
  for (let i = r[0] + 1; i < r[1]; i += 1) {
    const m = BULLET.exec(lines[i]);
    if (!m) continue;
    let size = 1;
    for (;;) { // its indented lines (sub-bullets too), also after a blank line
      let k = i + size;
      while (k < r[1] && lines[k].trim() === '') k += 1;
      if (!indented(k)) break;
      size = k - i + 1;
    }
    const n = seen.get(lines[i].trim()) ?? 0;
    seen.set(lines[i].trim(), n + 1);
    const done = DONE_TAG.exec(m[1])?.[1] ?? '';
    const text = m[1].replace(DONE_TAG, '');
    const noted = NOTED.exec(text)?.[1] ?? '';
    out.push({ id: n ? pointId(`${lines[i].trim()}#${n}`) : pointId(lines[i]), line: lines[i], at: i, size, text: text.replace(NOTED, '').trim() || text, noted, done });
    i += size - 1;
  }
  return out;
}

// { open, done, rest }: done newest first; rest is the Open points text that is not a point (kept and shown as it is).
export function readPoints(text) {
  const lines = linesOf(text);
  const open = pointsIn(lines, OPEN);
  const r = rangeOf(lines, OPEN);
  const used = new Set(open.flatMap((p) => Array.from({ length: p.size }, (_, k) => p.at + k)));
  const rest = r ? lines.slice(r[0] + 1, r[1]).filter((l, k) => !used.has(r[0] + 1 + k)).join('\n').trim() : '';
  const done = pointsIn(lines, DONE).map((p, k) => ({ ...p, k })).sort((a, b) => (a.done === b.done ? a.k - b.k : a.done < b.done ? 1 : -1));
  return { open, done, rest };
}

// Moves one open point to Done points. Returns { text, id (of the done line), point } or null when it is not there.
export function markPointDone(text, id, today) {
  const lines = linesOf(text);
  const p = pointsIn(lines, OPEN).find((x) => x.id === id);
  if (!p) return null;
  const moved = lines.splice(p.at, p.size);
  moved[0] = `${moved[0].trimEnd()} (done ${today})`;
  let d = rangeOf(lines, DONE);
  if (!d) {
    const o = rangeOf(lines, OPEN);
    lines.splice(o[1], 0, ...(lines[o[1] - 1]?.trim() ? [''] : []), '## Done points', '');
    d = rangeOf(lines, DONE);
  }
  let at = d[0] + 1;
  while (at < d[1] && lines[at].trim() === '') at += 1;
  lines.splice(at, 0, ...moved, ...(at < d[1] ? [] : ['']));
  if (at === d[0] + 1) { lines.splice(at, 0, ''); at += 1; }
  return { text: join(lines), id: pointsIn(lines, DONE).find((x) => x.at === at)?.id ?? pointId(moved[0]), point: p };
}

// Moves one done point back to the end of Open points. Returns { text, id (of the open line), point } or null.
export function undoPoint(text, id) {
  const lines = linesOf(text);
  const p = pointsIn(lines, DONE).find((x) => x.id === id);
  if (!p) return null;
  const moved = lines.splice(p.at, p.size);
  moved[0] = moved[0].replace(DONE_TAG, '');
  const text2 = appendToOpen(join(lines), moved);
  const back = pointsIn(linesOf(text2), OPEN).filter((x) => x.line === moved[0]).pop();
  return { text: text2, id: back?.id ?? pointId(moved[0]), point: p };
}

// Lines added at the end of Open points, right under the last point (the section is made at the end when missing).
export function appendToOpen(text, add) {
  const lines = linesOf(text);
  const o = rangeOf(lines, OPEN);
  if (!o) return join([...lines, '', '## Open points', '', ...add]);
  let end = o[1];
  while (end - 1 > o[0] && lines[end - 1].trim() === '') end -= 1;
  lines.splice(end, 0, ...(end === o[0] + 1 ? [''] : []), ...add);
  return join(lines);
}

// A new open point line: "- text (YYYY-MM-DD)".
export const pointLine = (text, date) => `- ${String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)} (${date})`;
