// Which job a said company means, and which existing interview is meant. Pure: the job list never goes to the AI.
import { findDate } from '../dates.mjs';
import { bookedOf } from './interview-notes.mjs';

const MAX_NAME = 100;
const SHOWN = 4;
const CLOSE = 0.35; // share of letter pairs two names must have in common
const CLOSED = new Set(['rejected', 'discarded', 'skip', 'hired']);
const NOTES_READ = new Set(['responded', 'assessment', 'interview', 'offer']);
// Legal forms at the end of a name. They are not part of what a person says.
const ENDINGS = new Set(['gmbh', 'mbh', 'ag', 'se', 'kg', 'kgaa', 'ug', 'ev', 'eg', 'ohg', 'gbr', 'haftungsbeschrankt', 'ltd', 'limited', 'llc', 'llp',
  'plc', 'inc', 'incorporated', 'corp', 'corporation', 'co', 'bv', 'nv', 'sa', 'sas', 'sarl', 'srl', 'spa', 'ab', 'as', 'oy', 'aps', 'pty', 'pvt']);

// Lower case, without accents and punctuation: the words of a text.
function wordsOf(text) {
  if (typeof text !== 'string') return [];
  return text.slice(0, MAX_NAME).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss')
    .replace(/(?<!\p{L})(?:\p{L}\.){2,}/gu, (m) => m.replaceAll('.', '')) // b.v. is one word
    .replace(/['’]/g, '').replace(/&/g, ' and ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// The words of a company name without its legal ending. A name that is only an ending has none.
function nameOf(text) {
  const words = wordsOf(text);
  while (words.length && (ENDINGS.has(words.at(-1)) || words.at(-1) === 'and')) words.pop();
  return words;
}

// The same words, or all words of one inside the other.
function fits(a, b) {
  if (!a.length || !b.length) return false;
  if (a.join('') === b.join('')) return true;
  const [few, many] = a.length <= b.length ? [a, new Set(b)] : [b, new Set(a)];
  return few.every((w) => many.has(w));
}

// Said in one breath: "ExampleCo" is "Example Co", whose "Co" is otherwise a legal ending.
const inOne = (text) => [nameOf(text), wordsOf(text)].map((w) => w.join(''));
export function sameCompany(a, b) {
  const [x, y] = [nameOf(a), nameOf(b)];
  return fits(x, y) || (x.length > 0 && y.length > 0 && inOne(a).some((n) => inOne(b).includes(n)));
}

const pairsOf = (s) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
function likeness(a, b) {
  const left = new Map();
  for (const p of pairsOf(a)) left.set(p, (left.get(p) ?? 0) + 1);
  let both = 0;
  for (const p of pairsOf(b)) if (left.get(p) > 0) { left.set(p, left.get(p) - 1); both++; }
  const total = a.length + b.length - 2;
  return total > 0 ? (2 * both) / total : 0;
}

const isOpen = (r) => !CLOSED.has(String(r.status).toLowerCase());
const newest = (a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || b.num - a.num;
const openFirst = (a, b) => isOpen(b) - isOpen(a) || b.num - a.num;

// rows are tracker rows; said is { company, role } as heard. A row whose number is missing or used twice is never offered.
// { state, job, jobs, close, open }
//   'one'    job is the open job meant
//   'which'  jobs are the ones it could be (a closed one is listed, never chosen)
//   'none'   no job has that name; close are up to four with a name like it
//   'unsaid' no company was said; jobs are the newest open ones
// open is every open job, for "All open jobs".
export function matchJobs(rows, { company, role } = {}) {
  const count = new Map();
  for (const r of rows) count.set(r.num, (count.get(r.num) ?? 0) + 1);
  const offered = rows.filter((r) => Number.isInteger(r.num) && count.get(r.num) === 1);
  const open = offered.filter(isOpen);
  const answer = (state, more) => ({ state, job: null, jobs: [], close: [], open: [...open].sort((a, b) => a.company.localeCompare(b.company) || b.num - a.num), ...more });

  const said = nameOf(company);
  if (!said.length) return answer('unsaid', { jobs: [...open].sort(newest).slice(0, SHOWN) });
  let found = offered.filter((r) => sameCompany(company, r.company));
  if (!found.length) {
    const heard = said.join('');
    const close = offered.map((r) => ({ r, score: likeness(heard, nameOf(r.company).join('')) }))
      .filter((x) => x.score >= CLOSE)
      .sort((a, b) => b.score - a.score || openFirst(a.r, b.r))
      .slice(0, SHOWN).map((x) => x.r);
    return answer('none', { close });
  }
  // A said role narrows the list. When it names only a closed job while others are open, nothing is chosen.
  const title = wordsOf(role);
  const narrowed = found.filter((r) => fits(title, wordsOf(r.role)));
  let sure = true;
  if (narrowed.some(isOpen) || (narrowed.length && !found.some(isOpen))) found = narrowed;
  else if (narrowed.length) sure = false;
  const live = found.filter(isOpen);
  if (sure && live.length === 1) return answer('one', { job: live[0] });
  return answer('which', { jobs: [...found].sort(openFirst) });
}

// ---- Which existing interview (V12)
const ORDINALS = { first: '1', second: '2', third: '3', fourth: '4', fifth: '5' };
// "Second round", "2nd" and "round 2" are the same round.
const roundOf = (text) => wordsOf(text).filter((w) => w !== 'round' && w !== 'interview')
  .map((w) => ORDINALS[w] ?? w.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')).join(' ');

// Dates of notes that were not typed in the form: they can be mentioned, not changed.
function olderDates(job, today, typed) {
  if (!NOTES_READ.has(String(job.status).toLowerCase())) return [];
  const known = new Set(typed.map((b) => b.note));
  return String(job.notes ?? '').split(';').map((s) => s.trim()).flatMap((note) => {
    const word = known.has(note) ? null : /\b(?:booked|interview|call)\b/i.exec(note);
    const date = word && findDate(note.slice(word.index));
    return date && date >= today ? [date] : [];
  }).sort();
}

// said is { round, moved }. { mode: 'add'|'change'|'ask', interview, choices, upcoming, noted }
// interview is the one to change; choices are those to pick from; upcoming and noted say what the job already has.
export function pickInterview(job, { round, moved } = {}, today) {
  const typed = bookedOf(job.notes);
  const upcoming = typed.filter((b) => b.date >= today);
  const wanted = roundOf(round);
  const same = wanted ? upcoming.filter((b) => roundOf(b.round) === wanted) : [];
  const meant = same.length ? same : moved === true ? upcoming : [];
  const mode = meant.length === 0 ? 'add' : meant.length === 1 ? 'change' : 'ask';
  return { mode, interview: mode === 'change' ? meant[0] : null, choices: mode === 'ask' ? meant : [], upcoming, noted: olderDates(job, today, typed) };
}
