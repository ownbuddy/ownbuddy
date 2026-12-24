// The Documents tab's model of {DATA}/letters/register.md: the letter table plus a short History list.
// parseRegister/serializeRegister are pure (text in, text out); the edit functions change a parsed register;
// loadRegister/changeRegister read and write the file whole. Columns Id and Summary are added on the first write;
// a file without them still reads. The letters skill writes the same format (letters/README.md).
import { join } from 'node:path';
import { readData, FileTooBigError } from '../files.mjs';
import { cell } from './notes-write.mjs';
import { writeRegister } from './letters-files.mjs';
import { findDate } from '../dates.mjs';
import { clean, tables } from '../md.mjs';
import { letterId } from './letters.mjs';

export const COLS = Object.freeze(['Id', 'Received', 'Sender', 'Subject', 'Ref no.', 'Action', 'Deadline', 'Status', 'File', 'Summary']);
const KEY = { Id: 'id', Received: 'received', Sender: 'sender', Subject: 'subject', 'Ref no.': 'ref', Action: 'action', Deadline: 'deadline', Status: 'status', File: 'file', Summary: 'summary' };
export const STATUSES = Object.freeze(['open', 'done', 'no action']);
const HEAD = '# Letter register\n';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isRow = (l) => l.trim().startsWith('|');
const splitRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());
const isSep = (l) => isRow(l) && splitRow(l).every((c) => /^:?-+:?$/.test(c));

// parseRegister(text) -> { before: [lines], after: [lines], rows: [letter], history: [{ date, id, text }], odd: [column names] }.
// The cells are read with the same table reader as parseLetters (escaped pipes, code spans), so both give the same ids.
// odd: columns the app does not know; changeRegister refuses to write then, so nothing is dropped.
export function parseRegister(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const reg = { before: lines, after: [], rows: [], history: [], odd: [] };
  const t = tables(lines.join('\n')).find((x) => x.headers.includes('Received') && x.headers.includes('Sender'));
  const at = t ? lines.findIndex((l, i) => isRow(l) && isSep(lines[i + 1] ?? '') && splitRow(l).includes('Received') && splitRow(l).includes('Sender')) : -1;
  let rest = [];
  if (at >= 0) {
    let end = at + 2;
    while (end < lines.length && lines[end].trim() !== '' && isRow(lines[end])) end += 1;
    reg.odd = t.headers.filter((h) => h && !COLS.includes(h));
    if (t.rows.length !== end - at - 2) reg.odd.push('(rows the app cannot read)');
    const used = new Set();
    for (const row of t.rows) {
      const o = Object.fromEntries(Object.entries(row).map(([h, v]) => [h, clean(v)]));
      const r = {};
      for (const [col, k] of Object.entries(KEY)) r[k] = o[col] ?? '';
      if (!r.received && !r.sender && !r.subject) continue;
      r.status = r.status.toLowerCase();
      r.id = letterId(r.id, r.received, r.sender, used);
      reg.rows.push(r);
    }
    reg.before = lines.slice(0, at);
    rest = lines.slice(end);
  }
  // The History section (written by the app) is read out of the rest; everything else is kept as written.
  const h = rest.findIndex((l) => /^##\s+history\s*$/i.test(l.trim()));
  if (h >= 0) {
    let e = h + 1;
    while (e < rest.length && !/^#{1,2}\s/.test(rest[e])) e += 1;
    for (const l of rest.slice(h + 1, e)) {
      const m = /^-\s+(\d{4}-\d{2}-\d{2})\s+([a-z0-9][a-z0-9-]{0,70})\s+(.+)$/.exec(l.trim());
      if (m) reg.history.push({ date: m[1], id: m[2], text: m[3] });
    }
    rest = [...rest.slice(0, h), ...rest.slice(e)];
  }
  reg.after = rest;
  return reg;
}

const trimBlank = (ls) => { const a = [...ls]; while (a.length && a[0].trim() === '') a.shift(); while (a.length && a.at(-1).trim() === '') a.pop(); return a; };

export function serializeRegister(reg) {
  const before = trimBlank(reg.before);
  const out = [...(before.length ? before : [HEAD.trim()]), '', `| ${COLS.join(' | ')} |`, `|${COLS.map(() => '---').join('|')}|`];
  for (const r of reg.rows) out.push(`| ${COLS.map((c) => cell(r[KEY[c]], c === 'Action' || c === 'Subject' ? 400 : 200)).join(' | ')} |`);
  const after = trimBlank(reg.after);
  if (after.length) out.push('', ...after);
  if (reg.history.length) out.push('', '## History', '', ...reg.history.slice(-400).map((x) => `- ${x.date} ${x.id} ${cell(x.text, 200)}`));
  return `${out.join('\n')}\n`;
}

export const findLetter = (reg, id) => reg.rows.find((r) => r.id === id) ?? null;
const note = (reg, today, id, text) => reg.history.push({ date: today, id, text });

// The checked fields of a letter form. Throws Error('bad ...') with the field in the message.
export function checkFields(f, today) {
  const v = {
    received: String(f.received ?? '').trim() || today, sender: cell(f.sender, 200), subject: cell(f.subject, 400),
    ref: cell(f.ref, 200), action: cell(f.action, 400), deadline: String(f.deadline ?? '').trim(),
  };
  if (!DAY.test(v.received) || !findDate(v.received)) throw new Error('bad received');
  if (!v.sender && !v.subject) throw new Error('bad sender');
  if (v.deadline && (!DAY.test(v.deadline) || !findDate(v.deadline))) throw new Error('bad deadline');
  return v;
}

// Something to do, or a date to keep: a deadline with no action written, or one that has passed, still needs the person.
const openOrNot = (action, deadline, today) => {
  if (deadline && (!action || deadline < today)) return 'open';
  return action && !/^(none|no|-|nothing)\.?$/i.test(action) ? 'open' : 'no action';
};

// addLetter(reg, today, fields, { file, summary, how }) -> id.
export function addLetter(reg, today, fields, { file = '', summary = '', how = 'added by hand' } = {}) {
  const v = checkFields(fields, today);
  const used = new Set(reg.rows.map((r) => r.id));
  const id = letterId('', v.received, v.sender || v.subject, used);
  reg.rows.push({ id, ...v, status: openOrNot(v.action, v.deadline, today), file: cell(file), summary: cell(summary) });
  note(reg, today, id, how);
  return id;
}

// A letter that looks saved already, or null: the same sender on the same day with the same subject, or the same reference
// number with the same day or deadline. isSame(row): true when the kept original of that row is the very same letter.
const plainWords = (s) => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const refOf = (s) => { const r = plainWords(s).replace(/ /g, ''); return r.length >= 4 && /\d/.test(r) ? r : ''; };
export function savedLetterLike(rows, v, isSame = () => false) {
  const sender = plainWords(v.sender); const subject = plainWords(v.subject); const ref = refOf(v.ref);
  return rows.find((r) => isSame(r)
    || (r.received === v.received && plainWords(r.sender) === sender && plainWords(r.subject) === subject)
    || (ref && refOf(r.ref) === ref && (r.received === v.received || (v.deadline && r.deadline === v.deadline)))) ?? null;
}

export function editLetter(reg, today, id, fields) {
  const r = findLetter(reg, id);
  if (!r) throw new Error('not found');
  const before = r.deadline;
  Object.assign(r, checkFields(fields, today));
  note(reg, today, id, 'edited');
  if (r.deadline === before || !r.deadline || r.deadline >= today) return 'Saved.';
  if (r.status === 'no action') r.status = 'open';
  return 'Saved. The deadline has passed, so it is listed as overdue.';
}

export function setStatus(reg, today, id, status) {
  const r = findLetter(reg, id);
  if (!r) throw new Error('not found');
  if (!STATUSES.includes(status)) throw new Error('bad status');
  r.status = status;
  note(reg, today, id, status === 'open' ? 'opened again' : `marked ${status}`);
  return status === 'done' ? 'Marked done.' : status === 'no action' ? 'Marked no action.' : 'Open again.';
}

export function removeLetter(reg, today, id) {
  const i = reg.rows.findIndex((r) => r.id === id);
  if (i < 0) throw new Error('not found');
  reg.rows.splice(i, 1);
  note(reg, today, id, 'deleted');
  return 'Deleted.';
}

// ---- The file. loadRegister never throws for a missing or too big file.
export const lettersDir = (dataDir) => join(dataDir, 'letters');
export function loadRegister(dataDir) {
  let text;
  try { text = readData(join(lettersDir(dataDir), 'register.md')); } catch (e) {
    if (e instanceof FileTooBigError) return { found: true, tooBig: e.file, ...parseRegister('') };
    throw e;
  }
  return { found: text !== null, tooBig: null, ...parseRegister(text ?? HEAD) };
}
export function changeRegister(dataDir, today, fn) {
  const reg = loadRegister(dataDir);
  if (reg.tooBig) throw new Error('too big');
  if (reg.odd.length) throw new Error('odd columns');
  const out = fn(reg);
  writeRegister(dataDir, serializeRegister(reg));
  return out;
}
