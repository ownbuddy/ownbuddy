// Reads {DATA}/notes/: the topic index, one topic (notes.md, call and note files, recordings) and builds
// the handover text. Read only. Formats: notes/README.md. Topic names never appear in code or tests.
import { join } from 'node:path';
import { readData, listFiles } from '../files.mjs';
import { noteBlocks } from './notes-edit.mjs';
import { tables, clean, sections, section, lowerKeys } from '../md.mjs';

export const TOPIC = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const ENTRY = /^(\d{4}-\d{2}-\d{2})-([a-z0-9][a-z0-9-]{0,60})$/;
export const GROUPS = ['Early projects', 'Personal', 'Moved to own project'];

const short = (s, n = 220) => { const t = clean(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const firstPara = (body) => String(body ?? '').split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('|')) ?? '';
const bulletsOf = (body) => String(body ?? '').split('\n').map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1]).filter(Boolean).map(clean);

// Index rows: { name, what, folder, last, group, status }. Bad folder names are dropped.
export function parseIndex(text) {
  const out = [];
  for (const t of tables(text ?? '')) {
    for (const r0 of t.rows) {
      const r = lowerKeys(r0);
      const folder = clean(r.folder ?? '').toLowerCase();
      if (!TOPIC.test(folder)) continue;
      const status = clean(r.status ?? '');
      const moved = /handed over|moved/i.test(status);
      const group = moved ? 'Moved to own project' : clean(r.group ?? '') || 'Early projects';
      out.push({ name: clean(r.topic ?? folder), what: clean(r['what it is'] ?? ''), folder, last: clean(r['last note'] ?? ''), group, status: status || 'Discussing' });
    }
  }
  return out;
}

export function readIndex(dataDir) {
  const text = readData(join(dataDir, 'notes', 'index.md'));
  return text === null ? null : parseIndex(text);
}

// One call or note file: { id, date, kind, title, summary, counts }.
export function parseEntry(id, text) {
  const m = ENTRY.exec(id);
  const all = sections(text);
  const h1 = all.find((s) => s.level === 1);
  const sum = section(text, 'Summary');
  const count = (t) => bulletsOf(section(text, t)?.body).length;
  return {
    id, date: m[1], kind: section(text, 'My action points') ? 'Call' : 'Note',
    title: clean(h1?.title ?? m[2].replace(/-/g, ' ')),
    summary: short(firstPara(sum?.body ?? all[0]?.body ?? '')),
    counts: { actions: count('My action points'), decisions: count('Decisions'), unclear: count('Unclear parts') },
  };
}

// Dated notes inside notes.md: any heading that starts with YYYY-MM-DD.
function datedNotes(text) {
  return noteBlocks(text).map((b) => ({ id: null, noteId: b.id, date: b.date, kind: 'Note', title: clean(b.title), body: b.body, summary: short(firstPara(b.body) || bulletsOf(b.body).join('; ')), counts: {} }));
}

// null when the topic is not in the index or has no notes.md.
export function readTopic(dataDir, folder) {
  if (!TOPIC.test(folder)) return null;
  const row = (readIndex(dataDir) ?? []).find((r) => r.folder === folder);
  const dir = join(dataDir, 'notes', folder);
  const text = readData(join(dir, 'notes.md'));
  if (!row || text === null) return null;
  const files = listFiles(dir, '.md').map((f) => f.replace(/\.md$/, '')).filter((f) => ENTRY.test(f));
  const entries = files.map((id) => parseEntry(id, readData(join(dir, `${id}.md`)) ?? ''));
  const timeline = [...entries, ...datedNotes(text)].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const get = (t) => section(text, t)?.body ?? '';
  const skip = new Set(['where it stands', 'open points', 'done points', 'people', 'notes', 'calls', 'decisions']);
  const other = sections(text).filter((s) => s.level === 2 && !skip.has(clean(s.title).toLowerCase()));
  return {
    ...row, text, timeline,
    stands: get('Where it stands'), open: get('Open points'), people: get('People'), decisions: get('Decisions'),
    other, recordings: listFiles(join(dir, 'recordings')),
  };
}

// The call or note file as text, or null.
export function readEntry(dataDir, folder, id) {
  if (!TOPIC.test(folder) || !ENTRY.test(id)) return null;
  return readData(join(dataDir, 'notes', folder, `${id}.md`));
}

// The handover: everything a new project's Claude session needs, as Markdown.
export function buildHandover(topic, readOne, today) {
  const calls = topic.timeline.filter((e) => e.id).map((e) => ({ e, text: readOne(e.id) ?? '' }));
  const from = (title) => calls.flatMap(({ e, text }) => bulletsOf(section(text, title)?.body).map((b) => `- ${b} (${e.date})`));
  const block = (title, body) => (String(body).trim() ? `## ${title}\n${String(body).trim()}\n` : '');
  const dates = topic.timeline.map((e) => e.date).sort();
  const lines = [
    `# ${topic.name}: handover from Ownbuddy notes`,
    `Made ${today} from ${topic.timeline.length} discussions${dates.length ? ` (${dates[0]} to ${dates[dates.length - 1]})` : ''}. Every fact carries the date it was noted.\n`,
    block('What it is', topic.what),
    block('Where it stands', topic.stands),
    block('People and roles', topic.people),
    ...topic.other.map((s) => block(clean(s.title), s.body)),
    block('Decisions (dated)', [topic.decisions, ...from('Decisions')].filter(Boolean).join('\n')),
    block('Open points and questions', topic.open),
    block('Owner not clear', from('Owner not clear').join('\n')),
    block('Unclear in recordings', from('Unclear parts').join('\n')),
    block('Deadlines', from('Deadlines').join('\n')),
    block('Timeline', topic.timeline.map((e) => `- ${e.date} ${e.kind}: ${e.title}${e.summary ? `. ${e.summary}` : ''}`).join('\n')),
    '## Assumptions\nNothing above is confirmed unless a decision says so. Check open points and unclear parts with me first.\n',
    `## Sources\nOwnbuddy notes, topic folder "${topic.folder}": notes.md${calls.length ? `, ${calls.map(({ e }) => `${e.id}.md`).join(', ')}` : ''}.`,
  ];
  return lines.filter(Boolean).join('\n');
}
