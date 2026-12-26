// Writes {DATA}/notes/ for the Notes tab: a dated note, a new topic, a recording's place, the result of a call summary
// and the reminder rows it brings. Only fixed file names inside one topic folder, the index and reminders.md are written.
// Formats: notes/README.md. Every file is written whole through a temporary file, so a crash never leaves half a file.
// With state.mjs it is the only file of ui/src that writes (the acceptance test checks it): the upload stream and the
// notes actions use the helpers at the end of this file.
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { TOPIC, ENTRY, readIndex } from './notes.mjs';
import { nameSlug } from './name-slug.mjs';
import { appendToOpen, readPoints } from './notes-points.mjs';
import { section } from '../md.mjs';

export const NEW_GROUPS = Object.freeze(['Early projects', 'Personal']);
export const RESERVED = Object.freeze(['do', 'confirm']); // the app's own /notes/do and /notes/confirm addresses
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INDEX_HEAD = '# Notes index\n\n| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n';
const REMINDERS_HEAD = '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n';

// A table cell or a one-line value: no pipe, no line break, trimmed and cut.
export const cell = (s, n = 200) => String(s ?? '').replace(/[|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// Lower case letters, digits and single hyphens. '' when nothing is left.
export const slugOf = (s, n = 50) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n).replace(/-+$/, '');
// Free text inside a note: line ends made plain, and no line may start a heading of its own.
export const bodyText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/^\s*#+\s*/gm, '').trim();

export function writeWhole(path, text) {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 }); // wx: never through a file or link already there; only this account reads it
  renameSync(tmp, path);
}

const topicDir = (dataDir, folder) => {
  if (!TOPIC.test(folder)) throw new Error('notes: bad topic folder');
  return join(dataDir, 'notes', folder);
};

// Lines of a "## Title" section: [heading line index, end index] or null.
function sectionAt(lines, title) {
  const want = title.toLowerCase();
  const at = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === want);
  if (at < 0) return null;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end += 1;
  return [at, end];
}

// Puts block right under the heading (top: true) or at the end of the section; adds the section at the end when missing.
export function addToSection(text, title, block, { top = false } = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const s = sectionAt(lines, title);
  if (!s) return `${lines.join('\n').trimEnd()}\n\n## ${title}\n\n${block.trim()}\n`;
  let [at, end] = s;
  while (end - 1 > at && lines[end - 1].trim() === '') end -= 1;
  const insert = top ? at + 1 : end;
  lines.splice(insert, 0, '', ...block.trim().split('\n'), ...(top ? [''] : []));
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// Replaces the body of a section (or adds the section after the title when missing).
export function setSection(text, title, body) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const s = sectionAt(lines, title);
  if (!s) return addToSection(text, title, body);
  lines.splice(s[0] + 1, s[1] - s[0] - 1, '', ...body.trim().split('\n'), '');
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// Sets one column of the topic's index row. Returns the new text, or the old text when the row is not there.
export function setIndexCell(text, folder, column, value) {
  const lines = String(text ?? '').split('\n');
  let cols = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trim().startsWith('|')) { cols = null; continue; }
    const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!cols) { cols = cells.map((c) => c.toLowerCase()); continue; }
    const f = cols.indexOf('folder');
    const c = cols.indexOf(column.toLowerCase());
    if (f < 0 || c < 0 || cells[f].toLowerCase() !== folder) continue;
    cells[c] = cell(value);
    lines[i] = `| ${cells.join(' | ')} |`;
  }
  return lines.join('\n');
}

function setLastNote(dataDir, folder, date) {
  const path = join(dataDir, 'notes', 'index.md');
  const text = readData(path);
  const now = (readIndex(dataDir) ?? []).find((r) => r.folder === folder)?.last ?? '';
  if (text !== null && !(DAY.test(now) && now > date)) writeWhole(path, setIndexCell(text, folder, 'Last note', date)); // an older call never moves it back
}

export function setStatus(dataDir, folder, status) {
  const path = join(dataDir, 'notes', 'index.md');
  const text = readData(path);
  if (text !== null) writeWhole(path, setIndexCell(text, folder, 'Status', status));
}

// A dated note under "## Notes", newest first.
export function addNote(dataDir, folder, { date, title, text }) {
  if (!DAY.test(date)) throw new Error('notes: bad date');
  const path = join(topicDir(dataDir, folder), 'notes.md');
  const now = readData(path);
  if (now === null) throw new Error('notes: the topic has no notes.md');
  writeWhole(path, addToSection(now, 'Notes', `### ${date}: ${cell(title, 120) || 'Note'}\n\n${bodyText(text)}`, { top: true }));
  setLastNote(dataDir, folder, date);
}

// Changes notes.md through fn(text) -> new text, or null to leave it as it is. Returns what fn gave back.
export function changeNotes(dataDir, folder, fn) {
  const path = join(topicDir(dataDir, folder), 'notes.md');
  const now = readData(path);
  if (now === null) throw new Error('notes: the topic has no notes.md');
  const next = fn(now);
  if (typeof next === 'string' && next !== now) writeWhole(path, next);
  return next;
}

// Claude's topic summary, saved after the founder's Save: a dated note, the new open points ticked, and Where it stands
// when asked. s: { stands, decisions: [], open: [], add: [] }. Returns nothing; throws when the topic is gone.
export function saveSummary(dataDir, folder, date, s, { replace = false } = {}) {
  if (!DAY.test(date)) throw new Error('notes: bad date');
  const list = (a) => a.map((x) => `- ${cell(x, 300)}`).join('\n');
  changeNotes(dataDir, folder, (text) => {
    const old = replace ? bodyText(section(text, 'Where it stands')?.body ?? '') : ''; // kept in the note, never lost
    const body = [`**Where it stands**\n\n${bodyText(s.stands)}`, old ? `**Where it stood before**\n\n${old}` : '', s.decisions.length ? `**Decisions**\n\n${list(s.decisions)}` : '', s.open.length ? `**Open points**\n\n${list(s.open)}` : ''].filter(Boolean).join('\n\n');
    const have = new Set(readPoints(text).open.map((p) => p.text.toLowerCase()));
    let t = addToSection(text, 'Notes', `### ${date}: Summary by ${s.by ?? 'Claude'}\n\n${body}`, { top: true });
    if (replace && bodyText(s.stands)) t = setSection(t, 'Where it stands', bodyText(s.stands));
    const add = s.add.map((o) => cell(o, 300)).filter((o) => o && !have.has(o.toLowerCase())).slice(0, 15);
    return add.length ? appendToOpen(t, add.map((o) => `- ${o} (${date})`)) : t;
  });
  setLastNote(dataDir, folder, date);
}

// A new topic: its folder, notes.md with the README headings, and an index row. Returns the folder name.
export function newTopic(dataDir, { name, what, group, today }) {
  const folder = nameSlug(name);
  if (!TOPIC.test(folder) || RESERVED.includes(folder)) throw new Error('notes: bad topic name');
  const dir = join(dataDir, 'notes', folder);
  if (existsSync(dir) || (readIndex(dataDir) ?? []).some((r) => r.folder === folder)) throw new Error('notes: the topic exists');
  mkdirSync(join(dir, 'recordings'), { recursive: true });
  writeWhole(join(dir, 'notes.md'), `# ${cell(name, 60)}\n\n## Where it stands\n\n${cell(what) || 'Just started.'}\n\n## People\n\n## Open points\n\n## Decisions\n\n## Notes\n`);
  const path = join(dataDir, 'notes', 'index.md');
  const index = readData(path) ?? INDEX_HEAD;
  const row = `| ${cell(name, 60)} | ${cell(what)} | ${folder} | ${today} | ${NEW_GROUPS.includes(group) ? group : NEW_GROUPS[0]} | Idea |`;
  writeWhole(path, `${index.trimEnd()}\n${row}\n`);
  return folder;
}

// A free name for a recording: YYYY-MM-DD-name, then -2, -3 ... when any file of the topic already starts with it.
export function recordingBase(dataDir, folder, date, name) {
  const dir = topicDir(dataDir, folder);
  let names = [];
  try { names = [...readdirSync(dir), ...readdirSync(join(dir, 'recordings'))]; } catch { /* a missing folder is made later */ }
  const stem = `${date}-${slugOf(name, 40) || 'call'}`;
  for (let n = 1; n < 100; n += 1) {
    const base = n === 1 ? stem : `${stem}-${n}`;
    if (ENTRY.test(base) && !names.some((f) => f === `${base}.md` || f.startsWith(`${base}.`))) return base;
  }
  throw new Error('notes: no free recording name');
}

// Adds rows to the Open table of reminders.md (module notes, or reminders when a row says so). rows: [{ due, what, source, note, module? }].
export function addReminders(dataDir, rows) {
  const good = rows.filter((r) => DAY.test(r.due) && cell(r.what));
  if (!good.length) return 0;
  const path = join(dataDir, 'reminders.md');
  const lines = (readData(path) ?? REMINDERS_HEAD).replace(/\r\n?/g, '\n').split('\n');
  const s = sectionAt(lines, 'Open');
  const add = good.map((r) => `| ${r.due} | ${cell(r.what)} | ${r.module === 'reminders' ? 'reminders' : 'notes'} | ${cell(r.source)} | open | ${cell(r.note)} |`);
  if (!s) lines.push('', '## Open', '', '| Due | What | Module | Source | Status | Note |', '|---|---|---|---|---|---|', ...add);
  else {
    let last = -1;
    for (let i = s[0] + 1; i < s[1]; i += 1) if (lines[i].trim().startsWith('|')) last = i;
    if (last < 0) lines.splice(s[0] + 1, 0, '', '| Due | What | Module | Source | Status | Note |', '|---|---|---|---|---|---|', ...add);
    else lines.splice(last + 1, 0, ...add);
  }
  writeWhole(path, `${lines.join('\n').trimEnd()}\n`);
  return add.length;
}

// The result of a call summary: the call file, Where it stands, new open points, Last note and reminders.
// call: { markdown, stands, open: [], reminders: [{ due, what }] }. Returns what was written, in plain words.
export function saveCall(dataDir, folder, base, date, call) {
  const dir = topicDir(dataDir, folder);
  if (!ENTRY.test(base) || !DAY.test(date)) throw new Error('notes: bad call name');
  const file = join(dir, `${base}.md`);
  if (existsSync(file)) throw new Error('notes: the call file exists');
  const path = join(dir, 'notes.md');
  let text = readData(path);
  if (text !== null) {
    if (cell(call.stands, 600)) text = setSection(text, 'Where it stands', bodyText(call.stands));
    const have = text.toLowerCase();
    const open = (call.open ?? []).map((o) => cell(o, 300)).filter((o) => o && !have.includes(o.toLowerCase())).slice(0, 15);
    if (open.length) text = addToSection(text, 'Open points', open.map((o) => `- ${o} (${date})`).join('\n'));
    writeWhole(path, text);
  }
  setLastNote(dataDir, folder, date);
  const name = (readIndex(dataDir) ?? []).find((r) => r.folder === folder)?.name ?? folder;
  const added = addReminders(dataDir, (call.reminders ?? []).slice(0, 20).map((r) => ({ due: String(r?.due ?? ''), what: `${name}: ${cell(r?.what)}`, source: `notes/${folder}/${base}.md`, note: 'From a call summary' })));
  writeWhole(file, `${call.markdown.trim()}\n`); // last: while it is missing, the summary can be saved again
  return `Saved the call summary${added ? ` and ${added} ${added === 1 ? 'reminder' : 'reminders'}` : ''}.`;
}

// ---- Uploads: a recording is streamed to {DATA}/ui-state/notes-uploads/ and moved into the topic after the confirm.
export const uploadsDir = (dataDir) => join(dataDir, 'ui-state', 'notes-uploads');
const insideUploads = (dataDir, path) => typeof path === 'string' && path.startsWith(`${uploadsDir(dataDir)}/`) && !path.includes('..');

// A new file only (never an existing one), readable by the founder only. First removes uploads older than an hour
// (a confirm page expires after 10 minutes, so nobody can still confirm them).
export function openUpload(dataDir, name) {
  const dir = uploadsDir(dataDir);
  mkdirSync(dir, { recursive: true });
  for (const n of readdirSync(dir)) {
    try { if (Date.now() - statSync(join(dir, n)).mtimeMs > 3600 * 1000) rmSync(join(dir, n), { force: true }); } catch { /* gone */ }
  }
  return createWriteStream(join(dir, name), { flags: 'wx', mode: 0o600 });
}
export function dropUpload(dataDir, path) {
  if (insideUploads(dataDir, path)) rmSync(path, { force: true });
}

// Moves a confirmed upload into the topic's recordings folder, with the typed notes and live text beside it. Returns the base name, or null when the upload is gone.
export function placeRecording(dataDir, folder, upload, { date, short, ext, typed, live }) {
  if (!insideUploads(dataDir, upload) || !existsSync(upload)) return null;
  const dir = join(topicDir(dataDir, folder), 'recordings');
  mkdirSync(dir, { recursive: true });
  const base = recordingBase(dataDir, folder, date, short);
  renameSync(upload, join(dir, `${base}.${ext}`));
  if (typed) writeWhole(join(dir, `${base}.typed.md`), `${typed}\n`);
  if (live) writeWhole(join(dir, `${base}.live.txt`), `${live}\n`);
  return base;
}
