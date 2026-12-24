// Parser for {DATA}/letters/register.md. A missing file gives [].
// Throws FileTooBigError for a register over 5 MB; the page shows a note for that.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { tables, clean } from '../md.mjs';
import { daysBetween, findDate } from '../dates.mjs';
import { slugOf } from './notes-write.mjs';

// Words the app uses in its own /letters/<word> addresses: never a letter id.
export const RESERVED_IDS = Object.freeze(['new', 'upload', 'review', 'answer', 'save', 'discard', 'done', 'noaction', 'reopen', 'edit', 'delete', 'ask']);
export const LETTER_ID = /^[a-z0-9][a-z0-9-]{0,70}$/;
// A stable id: the stored Id, else "<received>-<sender>", made unique with -2, -3 ...
export function letterId(stored, received, sender, used) {
  const own = String(stored ?? '').trim().toLowerCase();
  const base = LETTER_ID.test(own) && !RESERVED_IDS.includes(own) ? own
    : slugOf(plainLatin(`${received || 'undated'} ${sender || 'letter'}`), 60) || 'letter';
  let id = base;
  for (let n = 2; used.has(id) || RESERVED_IDS.includes(id); n += 1) id = `${base}-${n}`;
  used.add(id);
  return id;
}

// "Müller Straße" → "Mueller Strasse", "José" → "Jose", so ids read well.
function plainLatin(text) {
  const swaps = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
  return text.replace(/[äöüÄÖÜß]/g, (c) => swaps[c]).normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

function byReceivedDesc(a, b) {
  return b.received.localeCompare(a.received);
}

// Open letters first by deadline (soonest first, no deadline last), then the rest by Received, newest first.
export function sortLetters(letters) {
  const open = letters.filter((l) => l.status === 'open');
  const rest = letters.filter((l) => l.status !== 'open');
  open.sort((a, b) => {
    if (a.date && b.date) return a.date.localeCompare(b.date) || byReceivedDesc(a, b);
    if (a.date) return -1;
    if (b.date) return 1;
    return byReceivedDesc(a, b);
  });
  rest.sort(byReceivedDesc);
  return [...open, ...rest];
}

// id: stable (see letterId). summary: the path of the plain-English explanation (.md), relative to letters/.
// deadline: the Deadline text as written. date: the first YYYY-MM-DD in it, or null.
// days: whole days from today to the deadline (negative = past), or null.
// urgency (open letters only): 'overdue', 'soon' (0 to 7 days) or null.
export function parseLetters(text, today) {
  const t = tables(text ?? '').find((x) => x.headers.includes('Received') && x.headers.includes('Sender'));
  if (!t) return [];
  const used = new Set();
  const letters = t.rows
    .map((r) => {
      const deadline = clean(r.Deadline);
      const date = findDate(deadline);
      const days = date ? daysBetween(today, date) : null;
      const status = clean(r.Status).toLowerCase();
      let urgency = null;
      if (status === 'open' && days !== null) urgency = days < 0 ? 'overdue' : days <= 7 ? 'soon' : null;
      return {
        rawId: clean(r.Id), summary: clean(r.Summary),
        received: clean(r.Received), sender: clean(r.Sender), subject: clean(r.Subject),
        ref: clean(r['Ref no.']), action: clean(r.Action),
        deadline, date, days, status, file: clean(r.File), urgency,
      };
    })
    .filter((l) => l.received || l.sender || l.subject)
    .map(({ rawId, ...l }) => ({ id: letterId(rawId, l.received, l.sender, used), ...l }));
  return sortLetters(letters);
}

export function readLetters(dataDir, today) {
  return parseLetters(readData(join(dataDir, 'letters', 'register.md')), today);
}
