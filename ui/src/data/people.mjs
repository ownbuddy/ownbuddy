// People data: reads {DATA}/people/people.md (read only) and orders it by next birthday.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { tables, clean } from '../md.mjs';
import { nextBirthday } from '../dates.mjs';

const pick = (row, name) => {
  const key = Object.keys(row).find((k) => k.trim().toLowerCase() === name);
  return key ? clean(String(row[key] ?? '')) : '';
};

// Pure: markdown text -> people, next birthdays first, unreadable or empty birthday last.
export function parsePeople(text, today) {
  const rows = tables(text).filter((t) => t.headers.some((h) => h.trim().toLowerCase() === 'name'))
    .flatMap((t) => t.rows);
  const people = rows.map((r, order) => ({
    order,
    name: pick(r, 'name'),
    relation: pick(r, 'relation'),
    birthday: pick(r, 'birthday'),
    notes: pick(r, 'notes'),
    gifts: pick(r, 'gift ideas'),
    lastContact: pick(r, 'last contact'),
    next: nextBirthday(pick(r, 'birthday'), today),
  })).filter((p) => p.name !== '');
  return people.sort((a, b) => {
    if (a.next && b.next) return a.next.days - b.next.days || a.name.localeCompare(b.name) || a.order - b.order;
    if (a.next) return -1;
    if (b.next) return 1;
    return a.order - b.order;
  });
}

// { found, people } ; found is false when the file is missing.
// Throws FileTooBigError when the file is over 5 MB (the page shows a note).
export function loadPeople(dataDir, today) {
  const text = readData(join(dataDir, 'people', 'people.md'));
  return text === null ? { found: false, people: [] } : { found: true, people: parsePeople(text, today) };
}
