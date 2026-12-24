// Changing and deleting what the Notes tab saved: one dated note in notes.md, one call file, or a whole topic.
// A dated note is known by the hash of its own text, so a note that changed in the meantime is never touched by mistake.
// A deleted note, call or topic, and the old text of a changed note, is kept to {DATA}/notes/_deleted (the app never shows it), so a wrong click can be put right in Finder.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { clean } from '../md.mjs';
import { ENTRY, TOPIC } from './notes.mjs';
import { cell, changeNotes, writeWhole } from './notes-write.mjs';

export const NOTE_ID = /^[0-9a-f]{12}$/;
const HEAD = /^(#{2,6})\s+(\d{4}-\d{2}-\d{2})\b\s*[:\-–]?\s*(.*)$/;

// The line numbers inside code blocks. A block counts only when it is closed again before the next dated note, so a stray
// ``` never makes one note swallow the ones after it.
function codeLines(lines) {
  const inside = new Set();
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*(`{3,}|~{3,})([^`]*)$/.exec(lines[i]);
    if (!m) continue;
    const shut = new RegExp(`^\\s*${m[1][0]}{${m[1].length},}\\s*$`);
    let end = i + 1;
    while (end < lines.length && !shut.test(lines[end]) && !HEAD.test(lines[end])) end += 1;
    if (end >= lines.length || !shut.test(lines[end])) continue;
    for (let k = i; k <= end; k += 1) inside.add(k);
    i = end;
  }
  return inside;
}

// The text of an edited note: headings of its own stay below the note's heading, code stays as typed, an open code block is closed.
export function editedText(text, level) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').trim().split('\n');
  const code = codeLines(lines);
  const out = lines.map((l, i) => {
    const m = code.has(i) ? null : /^(#{1,6})(\s+.*)$/.exec(l);
    if (!m || m[1].length > level) return l;
    return level >= 6 ? m[2].trim() : `${'#'.repeat(level + 1)}${m[2]}`;
  });
  const stray = lines.findLast((l, i) => !code.has(i) && /^\s*(`{3,}|~{3,})[^`]*$/.test(l));
  if (stray) out.push(/(`{3,}|~{3,})/.exec(stray)[1]);
  return out.join('\n');
}

// Every dated note: { id, date, title, body, level, at, end } (at and end are line numbers).
export function noteBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const code = codeLines(lines);
  let open = null;
  const close = (end) => {
    if (!open) return;
    const own = lines.slice(open.at, end).join('\n').trimEnd();
    out.push({ ...open, end, body: lines.slice(open.at + 1, end).join('\n').trim(), id: createHash('sha256').update(own).digest('hex').slice(0, 12) });
    open = null;
  };
  lines.forEach((line, i) => {
    const h = code.has(i) ? null : /^(#{1,6})\s/.exec(line);
    if (!h) return;
    if (open && h[1].length <= open.level) close(i);
    const m = HEAD.exec(line);
    if (m && !open) open = { level: m[1].length, date: m[2], title: m[3].trim() || 'Note', at: i };
  });
  close(lines.length);
  return out;
}

// next: { title, text } to change the note, or null to delete it. Returns false when the note is not there (any more).
export function changeNote(dataDir, folder, id, next) {
  let found = false;
  changeNotes(dataDir, folder, (text) => {
    const b = noteBlocks(text).find((x) => x.id === id);
    if (!b) return null;
    found = true;
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const block = next ? [`${'#'.repeat(b.level)} ${b.date}: ${cell(next.title, 120) || 'Note'}`, '', ...editedText(next.text, b.level).split('\n'), ''] : [];
    writeWhole(bin(dataDir, stampOf(), `${folder}-${b.date}-note.md`), `${lines.slice(b.at, b.end).join('\n').trimEnd()}\n`); // the text from before is kept
    lines.splice(b.at, b.end - b.at, ...block);
    return `${lines.join('\n').trimEnd()}\n`;
  });
  return found;
}

function bin(dataDir, stamp, name) {
  const dir = join(dataDir, 'notes', '_deleted', stamp);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return join(dir, name);
}
const stampOf = () => `${new Date().toISOString().replace(/[:.]/g, '-')}`;

// A call or note file with its recordings and transcripts (the files that start with the same name).
export function deleteEntry(dataDir, folder, id) {
  if (!TOPIC.test(folder) || !ENTRY.test(id)) return false;
  const dir = join(dataDir, 'notes', folder);
  if (!existsSync(join(dir, `${id}.md`))) return false;
  const stamp = stampOf();
  const rec = join(dir, 'recordings');
  for (const f of existsSync(rec) ? readdirSync(rec) : []) if (f.startsWith(`${id}.`)) renameSync(join(rec, f), bin(dataDir, stamp, f));
  renameSync(join(dir, `${id}.md`), bin(dataDir, stamp, `${id}.md`));
  return true;
}

// The topic leaves the list and its folder moves away.
export function deleteTopic(dataDir, folder) {
  if (!TOPIC.test(folder)) return false;
  const index = join(dataDir, 'notes', 'index.md');
  const text = readData(index);
  const dir = join(dataDir, 'notes', folder);
  if (text === null || !existsSync(dir)) return false;
  const next = withoutRow(text, folder); // worked out first: a list that cannot be read stops here, with nothing moved
  const kept = bin(dataDir, stampOf(), folder);
  renameSync(dir, kept);
  try { writeWhole(index, next); } catch (err) { renameSync(kept, dir); throw err; }
  return true;
}

function withoutRow(text, folder) {
  let col = -1;
  let head = true;
  return text.split('\n').filter((line) => {
    if (!line.trim().startsWith('|')) { head = true; return true; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().toLowerCase());
    if (head) { col = cells.indexOf('folder'); head = false; return true; }
    return col < 0 || clean(cells[col] ?? '').toLowerCase().replace(/\/+$/, '') !== folder;
  }).join('\n');
}
