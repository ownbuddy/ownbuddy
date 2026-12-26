// The Reminders tab's model of {DATA}/reminders.md: the Open and Done tables plus a short History list.
// parseBook/serialize are pure (text in, text out); the edit functions change a parsed book; loadBook/saveBook
// read and write the file (written whole through notes-write.mjs, the one writer of reminders.md).
// Columns Id, Repeat and Link are added on the first write; a file without them still reads (missing cells are empty).
import { takeLinks } from './say-values.mjs';
import { join } from 'node:path';
import { readData, FileTooBigError } from '../files.mjs';
import { writeWhole, cell, slugOf } from './notes-write.mjs';
import { addDays, findDate } from '../dates.mjs';
import { forgetReminders } from './calendar-list.mjs';

export const REPEATS = Object.freeze(['none', 'daily', 'weekly', 'monthly', 'yearly']);
export const ID = '[a-z0-9][a-z0-9-]{0,70}';
const STORED = new RegExp(`^${ID}$`);
const OPEN_COLS = ['Due', 'What', 'Module', 'Source', 'Status', 'Note', 'Id', 'Repeat', 'Link'];
const DONE_COLS = ['Due', 'What', 'Module', 'Done on', 'Note', 'Id', 'Repeat', 'Link', 'Source'];
const KEY = { Due: 'due', What: 'what', Module: 'module', Source: 'source', Status: 'status', Note: 'note', Id: 'id', Repeat: 'repeat', Link: 'link', 'Done on': 'doneOn' };
const HEAD = '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n';

// The tabs a reminder can belong to. Anything else counts as "Mine".
export const TABS = Object.freeze([['career', 'Job hunt'], ['letters', 'Documents'], ['people', 'Friends & family'], ['expenses', 'Expenses'], ['mine', 'Mine']]);
export const tabOfModule = (m) => (['career', 'letters', 'people', 'expenses'].includes(String(m).toLowerCase()) ? String(m).toLowerCase() : 'mine');
export const tabLabel = (m) => TABS.find(([k]) => k === tabOfModule(m))[1];

const splitRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
const isSep = (cells) => cells.every((c) => /^:?-+:?$/.test(c));

// [heading index, end index] of "## title", or null.
function sectionAt(lines, title) {
  const at = lines.findIndex((l) => /^##\s/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === title);
  if (at < 0) return null;
  let end = at + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end += 1;
  return [at, end];
}
function tableAt(lines, [s, e]) {
  let i = s + 1;
  while (i < e && !lines[i].trim().startsWith('|')) i += 1;
  if (i >= e) return null;
  let j = i;
  while (j < e && lines[j].trim().startsWith('|')) j += 1;
  return [i, j];
}

function readTable(lines, title, list) {
  const s = sectionAt(lines, title);
  const t = s && tableAt(lines, s);
  if (!t) return [];
  const head = splitRow(lines[t[0]]).map((h) => h.toLowerCase());
  return lines.slice(t[0] + 1, t[1]).map(splitRow).filter((c) => !isSep(c)).map((c) => {
    const o = Object.fromEntries(head.map((h, i) => [h, c[i] ?? '']));
    const r = { list };
    for (const [col, k] of Object.entries(KEY)) r[k] = o[col.toLowerCase()] ?? '';
    return r;
  });
}

const blank = (s) => s === '' || /^[-\s]*$/.test(s) || /^\(none\)$/i.test(s);
const idsOf = (book) => new Set([...book.open, ...book.done].map((r) => r.id));
function newId(book, seed, used = idsOf(book)) {
  const base = slugOf(seed, 40) || 'reminder';
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  return id;
}
function fill(r) {
  r.repeat = REPEATS.includes(r.repeat.toLowerCase()) ? r.repeat.toLowerCase() : 'none';
  r.date = findDate(r.due);
  r.badDate = !r.date && !blank(r.due);
  return r;
}

// parseBook(text) -> { lines, open, done, history }. Every row gets a stable id: the stored Id, else a slug of due and text.
export function parseBook(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const book = { lines, open: [], done: [], history: [] };
  const rows = [...readTable(lines, 'open', 'open'), ...readTable(lines, 'done', 'done')];
  // A stored id stays as it is, and all of them are known before any is made: a row must never take another's id.
  const used = new Set();
  const kept = new Set(rows.filter((r) => STORED.test(r.id) && !used.has(r.id) && used.add(r.id)));
  for (const r of rows) {
    if (!kept.has(r)) used.add(r.id = newId(book, r.id || `${r.due} ${r.what}`, used));
    book[r.list].push(fill(r));
  }
  const h = sectionAt(lines, 'history');
  if (h) {
    for (const l of lines.slice(h[0] + 1, h[1])) {
      const m = /^- (\d{4}-\d{2}-\d{2}) (\S+) (.+)$/.exec(l.trim());
      if (m) book.history.push({ date: m[1], id: m[2], text: m[3] });
    }
  }
  return book;
}

const trimTail = (lines) => { while (lines.length && lines[lines.length - 1].trim() === '') lines.pop(); };
const rowLine = (cols, r) => `| ${cols.map((c) => cell(c === 'Repeat' && r.repeat === 'none' ? '' : r[KEY[c]], 1000)).join(' | ')} |`;
function putTable(lines, title, cols, rows) {
  const table = [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => rowLine(cols, r))];
  const s = sectionAt(lines, title.toLowerCase());
  if (!s) { trimTail(lines); lines.push('', `## ${title}`, '', ...table); return; }
  const t = tableAt(lines, s);
  if (t) lines.splice(t[0], t[1] - t[0], ...table);
  else lines.splice(s[0] + 1, 0, '', ...table);
}

// serialize(book) -> the new file text. Text outside the two tables and the History list is kept as it was.
export function serialize(book) {
  const lines = [...book.lines];
  putTable(lines, 'Open', OPEN_COLS, book.open);
  putTable(lines, 'Done', DONE_COLS, book.done);
  const add = (book.added ?? []).map((x) => `- ${x.date} ${x.id} ${cell(x.text, 300)}`);
  if (add.length) {
    const h = sectionAt(lines, 'history');
    if (!h) { trimTail(lines); lines.push('', '## History', '', 'What happened to each reminder, newest last. The app adds these lines.', '', ...add);
    } else {
      let last = h[1];
      while (last > h[0] + 1 && lines[last - 1].trim() === '') last -= 1;
      lines.splice(last, 0, ...add);
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function note(book, today, id, text) {
  (book.added ??= []).push({ date: today, id, text });
  book.history.push({ date: today, id, text });
}
export const findRow = (book, id) => book.open.find((r) => r.id === id) ?? book.done.find((r) => r.id === id) ?? null;
const take = (list, id) => { const i = list.findIndex((r) => r.id === id); return i < 0 ? null : list.splice(i, 1)[0]; };

function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
// The next date of a repeating reminder, or null.
export function nextDate(date, repeat) {
  if (!findDate(date)) return null;
  return { daily: addDays(date, 1), weekly: addDays(date, 7), monthly: addMonths(date, 1), yearly: addMonths(date, 12) }[repeat] ?? null;
}

// The history line markDone writes under the old id: which reminder came after which.
const NEXT_LINE = /^next one on (\S+) \((\S+)\)$/;

// The done rows of the same series as r: found back through those lines. A reminder with none (an older book) counts the
// rows of the same words that belong to no recorded series.
function seriesOf(book, r) {
  const lines = book.history.map((h) => ({ from: h.id, to: NEXT_LINE.exec(h.text)?.[2] })).filter((x) => x.to);
  const ids = new Set();
  for (let id = r.id; id && !ids.has(id); id = lines.findLast((x) => x.to === id)?.from) ids.add(id);
  if (ids.size > 1) return book.done.filter((x) => ids.has(x.id));
  const recorded = new Set(lines.map((x) => x.from));
  return book.done.filter((x) => x.id === r.id || (!recorded.has(x.id) && x.what === r.what && x.repeat === r.repeat && x.module === r.module));
}

// A monthly or yearly reminder on the 29th, 30th or 31st moves to the end of a shorter month, and back to its own day after
// it. The day is read from the reminders of the same series that are done already.
function nextOf(book, r) {
  if (r.repeat === 'none') return null;
  const next = nextDate(r.date, r.repeat);
  if (!next || !['monthly', 'yearly'].includes(r.repeat) || addDays(r.date, 1).slice(8) !== '01') return next;
  const days = seriesOf(book, r).filter((x) => x.date).map((x) => Number(x.date.slice(8)));
  const last = Number(addDays(addMonths(`${next.slice(0, 7)}-01`, 1), -1).slice(8));
  return `${next.slice(0, 8)}${String(Math.min(last, Math.max(Number(r.date.slice(8)), ...days))).padStart(2, '0')}`;
}

// ---- Edits. Each returns a short sentence, or throws Error('not found') / Error('bad ...').
export function addTo(book, today, { what, due = '', repeat = 'none', module = 'other', source = 'manual', link = '', note: n = '' }) {
  const w = cell(what, 300);
  if (!w) throw new Error('bad what');
  if (due && !findDate(due)) throw new Error('bad date');
  const r = fill({ list: 'open', due, what: w, module: cell(module, 30) || 'other', source: cell(source), status: 'open', note: cell(n, 500), id: '', repeat: REPEATS.includes(repeat) ? repeat : 'none', link: cell(link), doneOn: '' });
  r.id = newId(book, `${due || today} ${takeLinks(w).text.replace(/\[link \d+\]/g, ' ')}`); // no address or passcode in a page address
  book.open.push(r);
  note(book, today, r.id, `created${r.repeat === 'none' ? '' : `, repeats ${r.repeat}`}`);
  return r.id;
}

export function markDone(book, today, id) {
  const r = take(book.open, id);
  if (!r) throw new Error('not found');
  Object.assign(r, { list: 'done', doneOn: today, status: 'done' });
  book.done.push(r);
  let next = nextOf(book, r);
  // Overdue for more than one turn: the next one is today or later, not another day in the past.
  for (let i = 0; next && next < today && i < 5000; i += 1) next = nextOf(book, { ...r, date: next });
  note(book, today, id, 'done');
  if (next) {
    const nid = addTo(book, today, { what: r.what, due: next, repeat: r.repeat, module: r.module, source: r.source, link: r.link, note: r.note });
    note(book, today, id, `next one on ${next} (${nid})`);
    return `Done. The next one is on ${next}.`;
  }
  return 'Done.';
}

export function snooze(book, today, id, date) {
  const r = book.open.find((x) => x.id === id);
  if (!r) throw new Error('not found');
  if (!findDate(date) || date < today) throw new Error('bad date');
  r.due = date;
  fill(r);
  note(book, today, id, `snoozed to ${date}`);
  return `Moved to ${date}.`;
}

// The open row that marking r done added, or null when it is gone or was changed. Its id is in the history; only a
// reminder with no such line is matched by words and date.
function madeNext(book, r) {
  const mine = book.history.filter((h) => h.id === r.id).map((h) => h.text);
  const done = mine.lastIndexOf('done');
  const line = done < 0 ? null : mine.slice(done + 1).map((t) => NEXT_LINE.exec(t)).find(Boolean);
  const due = line ? line[1] : nextOf(book, r);
  if (!due) return null;
  const same = (x) => x.what === r.what && x.repeat === r.repeat && x.due === due;
  if (!line) return book.open.find(same) ?? null;
  const at = book.history.findLastIndex((h) => h.id === r.id && h.text === line[0]);
  // Taken away since, the id may belong to another reminder by now.
  const gone = book.history.slice(at + 1).some((h) => h.id === line[2] && /^(?:deleted|removed by undo)$/.test(h.text));
  return gone ? null : book.open.find((x) => x.id === line[2] && same(x)) ?? null;
}

export function undo(book, today, id) {
  const r = take(book.done, id);
  if (!r) throw new Error('not found');
  Object.assign(r, { list: 'open', doneOn: '', status: 'open' });
  // A repeating reminder made its next one when it was done; that one goes again, unless it changed since.
  const twin = madeNext(book, r);
  if (twin) { take(book.open, twin.id); note(book, today, twin.id, 'removed by undo'); }
  book.open.push(r);
  note(book, today, id, 'undone, open again');
  return 'Open again.';
}

export function edit(book, today, id, { what, due, repeat, module, note: n }) {
  const r = findRow(book, id);
  if (!r) throw new Error('not found');
  const w = cell(what, 300);
  if (!w) throw new Error('bad what');
  if (due && !findDate(due)) throw new Error('bad date');
  Object.assign(r, { what: w, due: due ?? '', repeat: REPEATS.includes(repeat) ? repeat : 'none', module: cell(module, 30) || r.module, note: cell(n, 500) });
  fill(r);
  note(book, today, id, 'edited');
  return 'Saved.';
}

export function remove(book, today, id) {
  if (!take(book.open, id) && !take(book.done, id)) throw new Error('not found');
  note(book, today, id, 'deleted');
  return 'Deleted.';
}

// ---- The file. loadBook never throws for a missing or too big file.
export function loadBook(dataDir) {
  let text;
  try { text = readData(join(dataDir, 'reminders.md')); } catch (e) {
    if (e instanceof FileTooBigError) return { found: true, tooBig: e.file, ...parseBook('') };
    throw e;
  }
  return { found: text !== null, tooBig: null, ...parseBook(text ?? HEAD) };
}
export function saveBook(dataDir, book) {
  writeWhole(join(dataDir, 'reminders.md'), serialize(book));
}
// change(dataDir, today, fn): load, apply fn(book), save. Returns what fn returned.
// A reminder that was not there before starts with no calendar file, whatever an earlier one with its id had.
export function change(dataDir, today, fn) {
  const book = loadBook(dataDir);
  if (book.tooBig) throw new Error('too big');
  const before = idsOf(book);
  const out = fn(book);
  saveBook(dataDir, book);
  const made = [...idsOf(book)].filter((id) => !before.has(id));
  if (made.length) forgetReminders(dataDir, today, made);
  return out;
}

// ---- Views for the page.
// groupBook(open, today) -> { overdue, today, upcoming (next 14 days), later, undated } of open rows.
export function groupBook(rows, today) {
  const g = { overdue: [], today: [], upcoming: [], later: [], undated: [] };
  const end = addDays(today, 14);
  for (const r of rows) {
    if (!r.date) g.undated.push(r);
    else if (r.date < today) g.overdue.push(r);
    else if (r.date === today) g.today.push(r);
    else if (r.date <= end) g.upcoming.push(r);
    else g.later.push(r);
  }
  for (const k of ['overdue', 'today', 'upcoming', 'later']) g[k].sort((a, b) => a.date.localeCompare(b.date));
  return g;
}
export const openRows = (book) => book.open.filter((r) => !blank(r.what) && r.status.toLowerCase() !== 'done');
