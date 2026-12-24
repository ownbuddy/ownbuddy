// Study notes data: topics ({DATA}/learning/topics/<slug>.md), questions ({DATA}/learning/questions/<slug>.md, one
// "### Q:" entry each, format in the learning README of the job hunt module), the review log (learning/reviews.csv: date,topic,id,rating)
// and the spaced review intervals. Entries the app does not change keep their text exactly.
import { join } from 'node:path';
import { readData, listFiles } from '../files.mjs';
import { addDays, daysBetween, findDate } from '../dates.mjs';
import { writeData, keepAside, cellText, csvField } from './table-write.mjs';
import { clean } from '../md.mjs';
import { slugOf } from './people-book.mjs';
import { nameSlug } from './name-slug.mjs';

export const TOPIC_ID = '[a-z0-9][a-z0-9-]{0,40}';
export const Q_ID = '[a-z0-9][a-z0-9-]{0,50}';
const TOPIC_RE = new RegExp(`^${TOPIC_ID}$`);
const Q_RE = new RegExp(`^${Q_ID}$`);
export const isTopic = (s) => TOPIC_RE.test(String(s ?? ''));
export const isQid = (s) => Q_RE.test(String(s ?? ''));
export const RATINGS = Object.freeze(['again', 'hard', 'good', 'easy']);
export const MAX_GAP = 180;
const dir = (d) => join(d, 'learning');

// The next gap in days for a rating, from the last gap (0 or missing for a new question).
// Again 1 day, Hard the last gap again but at most 3 (always sooner than Good), Good twice the last gap, Easy three times; never over 180.
export function nextGap(rating, last) {
  const g = Math.max(1, Number(last) || 1);
  const n = { again: 1, hard: Math.min(3, g), good: Math.max(2, g * 2), easy: Math.max(4, g * 3) }[rating];
  if (!n) throw new Error('bad rating');
  return Math.min(MAX_GAP, n);
}

// ---- Question files
// parseQuestions(text) -> { head, entries: [{ id, q, meta: [lines], body, next, gap, source }] }. head: text before the first entry.
export function parseQuestions(text) {
  const parts = String(text ?? '').split(/^(?=### Q:)/m);
  const head = parts[0].startsWith('### Q:') ? '' : parts.shift();
  const ids = new Set();
  const entries = parts.map((raw) => {
    const lines = raw.replace(/\s+$/, '').split('\n');
    const q = lines[0].replace(/^### Q:\s*/, '').trim();
    let i = 1;
    const meta = [];
    while (i < lines.length && /^\s*- /.test(lines[i])) meta.push(lines[i++]);
    const body = lines.slice(i).join('\n').trim();
    let id = slugOf(q).slice(0, 50).replace(/-+$/, '') || 'question';
    if (ids.has(id)) { let n = 2; while (ids.has(`${id}-${n}`)) n += 1; id = `${id}-${n}`; }
    ids.add(id);
    const get = (k) => (meta.map((l) => new RegExp(`(?:^|·)\\s*-?\\s*${k}:\\s*([^·]*)`, 'i').exec(l)).find(Boolean)?.[1] ?? '').trim();
    return { id, q, meta, body, next: findDate(get('Next review')) ?? '', gap: Number.parseInt(get('Interval'), 10) || 0, source: get('Source') };
  });
  return { head, entries };
}
const setMeta = (meta, key, value) => {
  const i = meta.findIndex((l) => new RegExp(`^\\s*- ${key}:`, 'i').test(l));
  const line = `- ${key}: ${value}`;
  if (i >= 0) meta[i] = line; else meta.push(line);
};
export function serializeQuestions({ head, entries }) {
  const top = head && head.trim() ? `${head.replace(/\s+$/, '')}\n\n` : '';
  return `${top}${entries.map((e) => `### Q: ${e.q}\n${e.meta.join('\n')}${e.body ? `\n\n${e.body}` : ''}`).join('\n\n')}\n`;
}

// ---- The short answer
const BLOCKS = /^```[\s\S]*?(?:^```.*$|(?![\s\S]))|^\s*\|.*$/gm; // code and tables: never part of a short answer
const plain = (s) => clean(String(s).replace(BLOCKS, '').replace(/^\s*(?:[-*+]|\d+\.|>|#{1,6})\s+/gm, '')).replace(/\s+/g, ' ').trim();
const LABEL = /^\*\*(?:(short answer|simple explanation):?\*\*:?|([^*\n]+)\*\*[ \t]*$)/im;
const ABBR = /(?:^|[\s(.])(?:\p{L}|etc|vs|ca|bzw|usw|approx|Dr|Mr|Mrs|Ms|Prof|No|Nr|St|Fig|Abb|inkl|evtl|ggf)$/iu;
// The first n sentences. A full stop after an abbreviation ("e.g.", "z. B.") ends nothing.
function sentences(text, n) {
  for (const m of text.matchAll(/[.!?](?=\s)/g)) {
    if (m[0] === '.' && ABBR.test(text.slice(0, m.index))) continue;
    n -= 1;
    if (!n) return text.slice(0, m.index + 1);
  }
  return text;
}
// shortAnswer(body) -> { short, more, empty }. short: plain text to recall, from the "Short answer" part, else the first
// two sentences of the first part (at most 320 characters). more: the body says more than that. empty: no answer at all.
// "Your answers" and "Better explanations" are never the short answer.
export function shortAnswer(body) {
  const parts = String(body ?? '').split(/^(?=\*\*(?:short answer|simple explanation):?\*\*|\*\*[^*\n]+\*\*[ \t]*$)/im).map((p) => {
    const m = LABEL.exec(p);
    const own = m && m.index === 0;
    const raw = (own ? p.slice(m[0].length) : p).trim();
    return { name: own ? (m[1] ?? m[2]).trim().replace(/:$/, '').toLowerCase() : '', raw, text: plain(raw) };
  }).filter((p) => p.raw);
  const answers = parts.filter((p) => !/^(?:your answers|better explanations)/.test(p.name));
  const own = answers.find((p) => p.name === 'short answer' && p.text);
  const from = own ?? answers.find((p) => p.text);
  if (!from) return { short: '', more: parts.length > 0, empty: !answers.length };
  let short = own ? own.text : sentences(from.text, 2);
  if (short.length > 320) short = `${short.slice(0, 319).replace(/\s+\S*$/, '')}…`;
  return { short, more: parts.length > 1 || short !== from.text || from.raw.search(BLOCKS) >= 0, empty: false };
}

// ---- Topics
const titleOf = (text, slug) => (/^#\s+(?:Topic:\s*|Questions:\s*)?(.+)$/m.exec(String(text ?? ''))?.[1]?.trim()) || slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
const readQ = (d, slug) => parseQuestions(readData(join(dir(d), 'questions', `${slug}.md`)) ?? '');
const readTopicText = (d, slug) => readData(join(dir(d), 'topics', `${slug}.md`));

// Every topic: { slug, name, text, questions, notes, due, last }. today: YYYY-MM-DD. Sorted by most due, then name.
export function loadStudy(d, today) {
  const slugs = [...new Set([...listFiles(join(dir(d), 'topics'), '.md'), ...listFiles(join(dir(d), 'questions'), '.md')]
    .map((f) => f.slice(0, -3)).filter(isTopic))];
  const log = readReviews(d);
  const topics = slugs.map((slug) => {
    const text = readTopicText(d, slug) ?? '';
    const qs = readQ(d, slug).entries.map((e) => ({ ...e, due: !e.next || e.next <= today }));
    const mine = log.filter((r) => r.topic === slug);
    return {
      slug, name: titleOf(text || readData(join(dir(d), 'questions', `${slug}.md`)), slug), text, questions: qs,
      notes: (/^## Notes\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1].match(/^### /gm) ?? []).length,
      due: qs.filter((q) => q.due).length, last: mine.length ? mine[mine.length - 1].date : '',
    };
  });
  topics.sort((a, b) => b.due - a.due || a.name.localeCompare(b.name));
  return { topics, log, due: topics.reduce((n, t) => n + t.due, 0), count: topics.reduce((n, t) => n + t.questions.length, 0), streak: streak(log, today) };
}
export const findTopic = (study, slug) => study.topics.find((t) => t.slug === slug) ?? null;
export const findQuestion = (topic, id) => topic?.questions.find((q) => q.id === id) ?? null;

// Days in a row with at least one review, ending today (or yesterday when today has none yet).
export function streak(log, today) {
  const days = new Set(log.map((r) => r.date));
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) { n += 1; d = addDays(d, -1); }
  return n;
}

// ---- Review log
export function readReviews(d) {
  const text = readData(join(dir(d), 'reviews.csv')) ?? '';
  return text.split('\n').slice(1).map((l) => l.split(',')).filter((c) => c.length === 4 && /^\d{4}-\d{2}-\d{2}$/.test(c[0]) && RATINGS.includes(c[3].trim()))
    .map(([date, topic, id, rating]) => ({ date, topic, id, rating: rating.trim() }));
}
const writeReviews = (d, rows) => writeData(d, ['learning', 'reviews.csv'], `date,topic,id,rating\n${rows.map((r) => [r.date, r.topic, r.id, r.rating].map(csvField).join(',')).join('\n')}${rows.length ? '\n' : ''}`);

// ---- Writes. Each reads the file fresh, changes it, writes it whole.
function changeQuestions(d, slug, fn) {
  if (!isTopic(slug)) throw new Error('not found');
  const file = readData(join(dir(d), 'questions', `${slug}.md`));
  const book = parseQuestions(file ?? '');
  if (file === null) book.head = `# Questions: ${titleOf(readTopicText(d, slug), slug)}\n\nEntries are added by the \`learn\` skill and the Study notes tab. Format: see the learning README.`;
  const out = fn(book);
  writeData(d, ['learning', 'questions', `${slug}.md`], serializeQuestions(book));
  return out;
}

// rate(d, slug, id, rating, today) -> { next, gap }. Logs the review too.
export function rate(d, slug, id, rating, today) {
  const r = changeQuestions(d, slug, (book) => {
    const e = book.entries.find((x) => x.id === id);
    if (!e) throw new Error('not found');
    // Good or Easy a second time on one day (a quiz) keeps the date that was set: a date grows once a day at most.
    const before = readReviews(d).filter((x) => x.date === today && x.topic === slug && x.id === id).at(-1)?.rating;
    const keep = before && before !== 'again' && ['good', 'easy'].includes(rating) && e.next > today;
    if (keep) return { next: e.next, gap: e.gap, q: e.q };
    const gap = nextGap(rating, e.gap);
    const next = addDays(today, gap);
    setMeta(e.meta, 'Next review', next);
    setMeta(e.meta, 'Interval', String(gap));
    return { next, gap, q: e.q };
  });
  writeReviews(d, [...readReviews(d), { date: today, topic: slug, id, rating }].slice(-50000));
  updateIndex(d, r.q, r.next);
  return r;
}

const answerBody = (a, short) => `${short ? `**Short answer**\n${cellText(short, 2000)}\n\n` : ''}**Simple explanation**\n${String(a ?? '').replace(/^### /gm, '#### ').trim().slice(0, 12000)}`;
// Puts an answer into an entry that has none. What the person wrote there ("Your answers") stays, below it.
const putAnswer = (e, a, short) => { e.body = `${answerBody(a, short)}${shortAnswer(e.body).more ? `\n\n${e.body}` : ''}`; };
export function fillAnswer(d, slug, id, { a, short = '' }) {
  return changeQuestions(d, slug, (book) => {
    const e = book.entries.find((x) => x.id === id);
    if (!e) throw new Error('not found');
    if (!shortAnswer(e.body).empty) throw new Error('twice');
    putAnswer(e, a, short);
    return id;
  });
}

// addQuestion(d, slug, { q, a, short, source }, today) -> id. First review tomorrow. A question that is there already
// without an answer gets this one.
export function addQuestion(d, slug, { q, a, short = '', source = '' }, today) {
  const text = cellText(q, 300);
  if (!text) throw new Error('empty');
  const id = changeQuestions(d, slug, (book) => {
    const same = book.entries.find((e) => e.q.toLowerCase() === text.toLowerCase());
    if (same && !shortAnswer(same.body).empty) throw new Error('twice');
    if (same) { putAnswer(same, a, short); return same.id; }
    book.entries.push({ q: text, meta: [`- First asked: ${today} · Times asked: 1 · Last asked: ${today}`, `- Next review: ${addDays(today, 1)}`, '- Interval: 1', ...(source ? [`- Source: ${cellText(source, 200)}`] : [])], body: answerBody(a, short) });
    return parseQuestions(serializeQuestions(book)).entries.at(-1).id;
  });
  updateIndex(d, text, addDays(today, 1), slug, today);
  return id;
}

export function editQuestion(d, slug, id, { q, body, source }) {
  return changeQuestions(d, slug, (book) => {
    const e = book.entries.find((x) => x.id === id);
    if (!e) throw new Error('not found');
    const text = cellText(q, 300);
    if (!text) throw new Error('empty');
    if (book.entries.some((x) => x !== e && x.q.toLowerCase() === text.toLowerCase())) throw new Error('twice');
    const next = String(body ?? '').replace(/^### /gm, '#### ').trim().slice(0, 20000);
    if (shortAnswer(next).empty && !shortAnswer(e.body).empty) throw new Error('empty');
    e.q = text;
    e.body = next;
    if (source !== undefined) setMeta(e.meta, 'Source', cellText(source, 200));
    return parseQuestions(serializeQuestions(book)).entries[book.entries.indexOf(e)].id;
  });
}

export function deleteQuestion(d, slug, id) {
  const q = changeQuestions(d, slug, (book) => {
    const e = book.entries.find((x) => x.id === id);
    if (!e) throw new Error('not found');
    book.entries = book.entries.filter((x) => x !== e);
    return e.q;
  });
  writeReviews(d, readReviews(d).filter((r) => !(r.topic === slug && r.id === id)));
  updateIndex(d, q, null, slug);
  return q;
}

// createTopic(d, name, goal) -> slug. Refuses a name that is there already.
export function createTopic(d, name, goal = '') {
  const n = cellText(name, 60);
  const slug = nameSlug(n, 40);
  if (!n || !slug) throw new Error('empty');
  if (readTopicText(d, slug) !== null || readData(join(dir(d), 'questions', `${slug}.md`)) !== null) throw new Error('twice');
  writeData(d, ['learning', 'topics', `${slug}.md`], `# Topic: ${n}\n${goal ? `Why it matters: ${cellText(goal, 400)}\n` : ''}\n## Notes\n`);
  return slug;
}
export function retitleTopic(d, slug, name) {
  const n = cellText(name, 60);
  if (!n) throw new Error('empty');
  const text = readTopicText(d, slug) ?? '';
  writeData(d, ['learning', 'topics', `${slug}.md`], /^# .*$/m.test(text) ? text.replace(/^# .*$/m, `# Topic: ${n}`) : `# Topic: ${n}\n\n## Notes\n${text}`);
}

// deleteTopic(d, slug): its files move to {DATA}/learning/_deleted, its reviews and index rows go.
export function deleteTopic(d, slug) {
  if (!isTopic(slug)) throw new Error('not found');
  const asked = readQ(d, slug).entries.map((e) => e.q);
  const bin = ['learning', '_deleted', new Date().toISOString().replace(/[:.]/g, '-')];
  const log = readReviews(d);
  if (log.some((r) => r.topic === slug)) {
    keepAside(d, ['learning', 'reviews.csv'], [...bin, 'reviews-before.csv'], { copy: true }); // its history can be put back too
    writeReviews(d, log.filter((r) => r.topic !== slug));
  }
  for (const kind of ['questions', 'topics']) keepAside(d, ['learning', kind, `${slug}.md`], [...bin, kind, `${slug}.md`]);
  for (const q of asked) updateIndex(d, q, null, slug);
}

// addNote(d, slug, title, text, sources): a "### title" under "## Notes" of the topic file.
export function addNote(d, slug, title, text, sources = '') {
  let t = readTopicText(d, slug) ?? `# Topic: ${titleOf('', slug)}\n`;
  const note = `### ${cellText(title, 120)}\n\n${String(text ?? '').replace(/^#{1,3} /gm, '#### ').trim().slice(0, 20000)}${sources ? `\n\nSources: ${cellText(sources, 400)}` : ''}\n`;
  if (!/^## Notes\s*$/m.test(t)) t = `${t.replace(/\s+$/, '')}\n\n## Notes\n`;
  const m = /^## Notes\s*$/m.exec(t);
  const after = t.slice(m.index + m[0].length);
  const end = /^## /m.exec(after);
  const at = m.index + m[0].length + (end ? end.index : after.length);
  t = `${t.slice(0, at).replace(/\s+$/, '')}\n\n${note}${end ? `\n${t.slice(at)}` : ''}`;
  writeData(d, ['learning', 'topics', `${slug}.md`], t);
}

// The learning index (index.md) "Questions" table keeps step: a new row on add, Next review on rate, row gone on delete.
// Best effort: an index the app cannot read as a table is left alone.
function updateIndex(d, q, next, slug = '', today = '') {
  const text = readData(join(dir(d), 'index.md'));
  if (text === null) return;
  const lines = text.split('\n');
  const h = lines.findIndex((l) => /^\|\s*Question\s*\|/i.test(l));
  if (h < 0) return;
  const cols = lines[h].split('|').slice(1, -1).map((c) => c.trim().toLowerCase());
  const at = cols.indexOf('next review');
  let end = h + 2;
  while (end < lines.length && lines[end].startsWith('|')) end += 1;
  const row = lines.slice(h + 2, end).findIndex((l) => l.split('|')[1]?.trim() === q && (next !== null || !slug || l.includes(`${slug}.md`) || l.split('|').some((c) => c.trim() === slug)));
  if (row >= 0) {
    const i = h + 2 + row;
    if (next === null) lines.splice(i, 1);
    else if (at >= 0) { const c = lines[i].split('|'); c[at + 1] = ` ${next} `; lines[i] = c.join('|'); }
  } else if (next && slug) {
    const v = { question: q, topic: slug, file: `[questions/${slug}.md](questions/${slug}.md)`, 'times asked': '1', 'last asked': today, 'next review': next };
    lines.splice(end, 0, `| ${cols.map((c) => cellText(v[c] ?? '', 300)).join(' | ')} |`);
  } else return;
  writeData(d, ['learning', 'index.md'], lines.join('\n'));
}

export const daysUntil = (today, day) => (day ? daysBetween(today, day) : 0);
