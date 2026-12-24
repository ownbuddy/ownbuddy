// The Friends & family tab's model of {DATA}/people/people.md (one table, the people skill writes the same format,
// people/README.md) and of each person's timeline file {DATA}/people/<id>.md (made on the first logged contact).
// parse/serialize are pure; loadPeopleBook/changePeople read and write the whole file through table-write.mjs.
// Columns Id, Keep in touch, Phone and Snoozed until are added on the first write; a file without them still reads.
import { join } from 'node:path';
import { readData, FileTooBigError } from '../files.mjs';
import { tables, clean } from '../md.mjs';
import { addDays, daysBetween, localToday, nextBirthday, parseBirthday } from '../dates.mjs';
import { writeData, removeData, cellText } from './table-write.mjs';

export const COLS = Object.freeze(['Id', 'Name', 'Relation', 'Birthday', 'Keep in touch', 'Phone', 'Notes', 'Gift ideas', 'Last contact', 'Snoozed until']);
const KEY = { Id: 'id', Name: 'name', Relation: 'relation', Birthday: 'birthday', 'Keep in touch': 'keep', Phone: 'phone', Notes: 'notes', 'Gift ideas': 'gifts', 'Last contact': 'last', 'Snoozed until': 'snoozed' };
export const RELATIONS = Object.freeze(['Friend', 'Family', 'Work']);
export const KEEPS = Object.freeze([['none', 'No reminder', 0], ['every 2 weeks', 'Every 2 weeks', 14], ['every month', 'Every month', 30], ['every 3 months', 'Every 3 months', 91]]);
export const HOWS = Object.freeze(['call', 'message', 'met']);
export const PERSON_ID = '[a-z0-9][a-z0-9-]{0,40}';
const ID_RE = new RegExp(`^${PERSON_ID}$`);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HEAD = '# People\n';

export const slugOf = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export const keepDays = (k) => (KEEPS.find(([v]) => v === String(k ?? '').toLowerCase()) ?? KEEPS[0])[2];
export const keepLabel = (k) => (KEEPS.find(([v]) => v === String(k ?? '').toLowerCase()) ?? KEEPS[0])[1];
export const isId = (s) => ID_RE.test(String(s ?? ''));

// "12 January", "12 Jan 1992", "1992-01-12" -> { day, month, year } or null; birthdayText(...) -> "12 January 1992".
export function birthdayText(day, month, year) {
  const d = Number(day); const m = Number(month); const y = year ? Number(year) : null;
  if (!d || !m) return '';
  return `${d} ${MONTHS[m - 1]}${y ? ` ${y}` : ''}`;
}
export const birthdayParts = (text) => parseBirthday(text);

// Gift ideas cell: "Climbing chalk bag, about 20 EUR; Board game (given 2026-01-12)".
export function parseGifts(cell) {
  return String(cell ?? '').split(/;\s*/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /\s*\(given (\d{4}-\d{2}-\d{2})\)$/.exec(s);
    return m ? { text: s.slice(0, m.index).trim(), given: m[1] } : { text: s, given: '' };
  });
}
export const giftsCell = (gifts) => gifts.map((g) => `${cellText(g.text, 120).replace(/;/g, ',')}${g.given ? ` (given ${g.given})` : ''}`).join('; ');

// parsePeople(text) -> { before, after, rows, odd }. Rows have stable ids: the Id column, or one made from the name.
export function parsePeopleBook(text) {
  const all = String(text ?? '').replace(/\r\n?/g, '\n');
  const t = tables(all).find((x) => x.headers.some((h) => h.trim().toLowerCase() === 'name'));
  const book = { before: all.split('\n'), after: [], rows: [], odd: [] };
  if (!t) return book;
  const lines = all.split('\n');
  const at = lines.findIndex((l) => /^\s*\|/.test(l) && /\|\s*name\s*\|/i.test(l));
  let end = at + 2;
  while (end < lines.length && /^\s*\|/.test(lines[end])) end += 1;
  book.before = lines.slice(0, at);
  book.after = lines.slice(end);
  const known = new Set(COLS.map((c) => c.toLowerCase()));
  book.odd = t.headers.filter((h) => h.trim() && !known.has(h.trim().toLowerCase()));
  const pick = (row, col) => { const k = Object.keys(row).find((x) => x.trim().toLowerCase() === col.toLowerCase()); return k ? clean(String(row[k] ?? '')) : ''; };
  const used = new Set();
  for (const r of t.rows) {
    const p = Object.fromEntries(COLS.map((c) => [KEY[c], pick(r, c)]));
    if (!p.name) continue;
    let id = isId(p.id) && !used.has(p.id) ? p.id : slugOf(p.name) || 'person';
    if (used.has(id)) { let n = 2; while (used.has(`${id}-${n}`)) n += 1; id = `${id}-${n}`; }
    used.add(id);
    book.rows.push({ ...p, id, keep: KEEPS.some(([v]) => v === p.keep.toLowerCase()) ? p.keep.toLowerCase() : 'none' });
  }
  return book;
}

const trimBlank = (ls) => { const a = [...ls]; while (a.length && a[0].trim() === '') a.shift(); while (a.length && a.at(-1).trim() === '') a.pop(); return a; };
export function serializePeople(book) {
  const before = trimBlank(book.before);
  const out = [...(before.length ? before : [HEAD.trim()]), '', `| ${COLS.join(' | ')} |`, `|${COLS.map(() => '---').join('|')}|`];
  for (const r of book.rows) out.push(`| ${COLS.map((c) => cellText(r[KEY[c]], c === 'Notes' || c === 'Gift ideas' ? 1000 : 200)).join(' | ')} |`);
  const after = trimBlank(book.after);
  if (after.length) out.push('', ...after);
  return `${out.join('\n')}\n`;
}

// What the pages need for one person: next birthday, keep-in-touch state.
export function enrich(p, today) {
  const next = nextBirthday(p.birthday, today);
  const every = keepDays(p.keep);
  const last = DAY.test(p.last) ? p.last : '';
  const due = every ? (last ? addDays(last, every) : today) : '';
  const snoozed = DAY.test(p.snoozed) && p.snoozed > today ? p.snoozed : '';
  const overdue = due && !snoozed && due <= today ? daysBetween(due, today) : null;
  return { ...p, next, every, lastDay: last, reachDue: snoozed || due, overdue, gifts: parseGifts(p.gifts) };
}

export const findPerson = (book, id) => book.rows.find((r) => r.id === id) ?? null;

// The checked fields of a person form. Throws Error with a plain sentence.
export function checkPerson(f, book, selfId = '') {
  const name = cellText(f.name, 80);
  const errors = [];
  if (!name) errors.push('Add a name.');
  const d = Number(f.day); const m = Number(f.month); const y = f.year ? Number(f.year) : null;
  let birthday = '';
  if (f.day || f.month) {
    if (!d || !m || !parseBirthday(birthdayText(d, m, y))) errors.push(`Birthday “${f.day || '?'} ${MONTHS[m - 1] ? MONTHS[m - 1].slice(0, 3) : '?'}” is not a real date.`);
    else if (y && (y < 1900 || y > 2100)) errors.push('The year must be between 1900 and 2100.');
    else if (y && `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` > localToday()) errors.push('This birthday is in the future. Please check the year.');
    else birthday = birthdayText(d, m, y);
  }
  if (name && book.rows.some((r) => r.id !== selfId && r.name.toLowerCase() === name.toLowerCase())) errors.push(`${name} is already in your list.`);
  if (errors.length) throw new Error(errors.join(' '));
  const keep = KEEPS.some(([v]) => v === f.keep) ? f.keep : 'none';
  return { name, relation: cellText(f.relation, 40) || 'Friend', birthday, keep, phone: cellText(f.phone, 40), notes: cellText(f.notes, 1000) };
}

export function addPerson(book, v) {
  let id = slugOf(v.name) || 'person';
  if (findPerson(book, id)) { let n = 2; while (findPerson(book, `${id}-${n}`)) n += 1; id = `${id}-${n}`; }
  book.rows.push({ id, gifts: '', last: '', snoozed: '', ...v });
  return id;
}
export function editPerson(book, id, v) {
  const p = findPerson(book, id);
  if (!p) throw new Error('not found');
  Object.assign(p, v);
}

// ---- The files
export const peopleDir = (dataDir) => join(dataDir, 'people');
export function loadPeopleBook(dataDir) {
  let text;
  try { text = readData(join(peopleDir(dataDir), 'people.md')); } catch (e) {
    if (e instanceof FileTooBigError) return { found: true, tooBig: e.file, ...parsePeopleBook('') };
    throw e;
  }
  return { found: text !== null, tooBig: null, ...parsePeopleBook(text ?? HEAD) };
}
export function changePeople(dataDir, fn) {
  const book = loadPeopleBook(dataDir);
  if (book.tooBig) throw new Error('too big');
  if (book.odd.length) throw new Error('odd columns');
  const out = fn(book);
  writeData(dataDir, ['people', 'people.md'], serializePeople(book));
  return out;
}

// The timeline of one person, newest first: [{ date, how, text }].
export function readTimeline(dataDir, id) {
  if (!isId(id)) return [];
  let text = null;
  try { text = readData(join(peopleDir(dataDir), `${id}.md`)); } catch { return []; }
  return String(text ?? '').split('\n').map((l) => /^- (\d{4}-\d{2}-\d{2}) (call|message|met|note):(?: (.*))?$/.exec(l.trim()))
    .filter(Boolean).map((m) => ({ date: m[1], how: m[2], text: m[3] ?? '' })).sort((a, b) => b.date.localeCompare(a.date));
}
export function addToTimeline(dataDir, id, name, { date, how, text }) {
  if (!isId(id) || !DAY.test(date) || ![...HOWS, 'note'].includes(how)) throw new Error('bad entry');
  const items = readTimeline(dataDir, id);
  items.push({ date, how, text: cellText(text, 300) });
  items.sort((a, b) => b.date.localeCompare(a.date));
  writeData(dataDir, ['people', `${id}.md`], `# ${cellText(name, 80)}\n\n## Timeline\n\n${items.slice(0, 2000).map((x) => `- ${x.date} ${x.how}: ${x.text}`.trimEnd()).join('\n')}\n`);
}
export function removeTimeline(dataDir, id) { if (isId(id)) removeData(dataDir, ['people', `${id}.md`]); }
