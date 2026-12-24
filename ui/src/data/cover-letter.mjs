// The letter of a finished cover run, apart from Claude's working notes. Read only.
// A reply marks its parts (<<letter:start>>, <<before:start>>, <<country>>). Older replies have no marks:
// then the part under a heading that names the draft is taken, else the whole text.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { careerFile } from '../files.mjs';
import { readTracker } from './tracker.mjs';
import { letterParagraphs } from '../run/letter-text.mjs';

const MAX_DRAFT = 200 * 1024;
export const CHECK = 'letter-check.json'; // what the CV did not show, with the text it was found in
export const EDITED = 'letter-edited.txt'; // what the person last made a PDF from, kept in the run folder

function readRunText(dataDir, runId, file) {
  try {
    const p = join(dataDir, 'ui-state', 'runs', runId, file);
    const st = lstatSync(p);
    return st.isFile() && !st.isSymbolicLink() && st.size <= MAX_DRAFT ? readFileSync(p, 'utf8') : null;
  } catch { return null; }
}

const part = (text, key) => new RegExp(`^[ \\t]*<<${key}:start>>[ \\t]*\\n([\\s\\S]*?)\\n[ \\t]*<<${key}:end>>[ \\t]*$`, 'm').exec(text);
const RULE = /^\s*[─━═—–_=-]{5,}\s*$/; // the ruled line under a letter header
const BREAK = /^\s*(?:-{3}|\*{3}|_{3})\s*$/;

// Plain text for the box: no Markdown marks, no header above a ruled line.
export function plainLetter(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const rule = lines.findIndex((l) => RULE.test(l));
  return lines.slice(rule + 1).filter((l) => !/^\s*(?:VERDICT:|#{1,6}\s|```)/.test(l) && !BREAK.test(l) && !RULE.test(l))
    .join('\n').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

function underDraftHeading(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const at = lines.findIndex((l) => /^#{1,6}\s.*\bdraft\b/i.test(l));
  if (at < 0) return '';
  let from = at + 1;
  while (from < lines.length && (!lines[from].trim() || BREAK.test(lines[from]))) from += 1;
  let to = from;
  while (to < lines.length && !BREAK.test(lines[to]) && !/^#{1,6}\s/.test(lines[to])) to += 1;
  return lines.slice(from, to).join('\n');
}

// Pure. { letter, before: [], how, country } from the reply text.
export function splitDraft(text) {
  const t = String(text).replace(/\r\n?/g, '\n');
  const marked = part(t, 'letter');
  const notes = part(t, 'before');
  const before = notes ? notes[1].split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+\.)\s+/, '').replace(/\*\*/g, '').trim()).filter(Boolean).slice(0, 6) : [];
  const country = /^[ \t]*<<country>>[ \t]*\{[ \t]*"code"[ \t]*:[ \t]*"([A-Za-z]{2})"[ \t]*\}/m.exec(t)?.[1].toUpperCase() ?? null;
  const letter = marked ? plainLetter(marked[1]) : plainLetter(underDraftHeading(t)) || plainLetter(t);
  let how = marked ? t.replace(marked[0], '') : t;
  if (notes) how = how.replace(notes[0], '');
  how = how.replace(/^[ \t]*<<.*$/gm, '').replace(/```json[\s\S]*?```/g, '').trim();
  return { letter, before, how, country };
}

// The newest finished cover run of a report that holds a letter: { id, letter, before, how, country, params } or null.
export function latestLetter(ctx, reportNum) {
  for (const r of ctx.runs?.list ? ctx.runs.list() : []) {
    if (r.kind !== 'cover' || r.status !== 'done' || String(r.params?.report) !== String(Number(reportNum))) continue;
    const found = letterOfRun(ctx, r);
    if (found) return found;
  }
  return null;
}

export function letterOfRun(ctx, run) {
  const text = readRunText(ctx.dataDir, run.id, 'cover-draft.md');
  if (!text || /^COVER:\s*skip\b/im.test(text)) return null;
  const draft = splitDraft(text);
  // A run of "Apply for me" keeps the letter as data, which is surer than reading it from the reply.
  const paragraphs = part(text, 'letter') ? null : letterParagraphs(ctx, run.id);
  const letter = readRunText(ctx.dataDir, run.id, EDITED) || (paragraphs ? paragraphs.join('\n\n') : draft.letter);
  return letter ? { ...draft, id: run.id, params: run.params, letter } : null;
}

// The page where the letter of a finished cover run is read, or null.
export function letterLink(ctx, run) {
  if (run.kind !== 'cover' || run.status !== 'done' || !letterOfRun(ctx, run)) return null;
  const row = (readTracker(ctx.dataDir) ?? []).find((r) => !r.dup && r.reportNum !== null && r.reportNum !== undefined && String(Number(r.reportNum)) === String(run.params?.report));
  return row ? `/career/applications/${row.num}/cover-draft` : null;
}

// { letter, unsupported: [] } from the last check of this run's letter, or null.
export function checkOfRun(ctx, runId) {
  try {
    const c = JSON.parse(readRunText(ctx.dataDir, runId, CHECK) ?? 'null');
    return c && typeof c.letter === 'string' && Array.isArray(c.unsupported) ? c : null;
  } catch { return null; }
}

// The saved text of the job posting of a report: what was pasted or fetched when it was scored. '' when none is kept.
export function postingText(ctx, reportNum) {
  const found = [];
  const own = (name) => Number(/^(\d+)-/.exec(name)?.[1]) === Number(reportNum);
  try {
    const dir = join(ctx.dataDir, 'career', 'jds');
    for (const name of readdirSync(dir)) if (own(name)) found.push(careerFile(ctx.dataDir, `jds/${name}`) ?? '');
  } catch { /* none kept there */ }
  try {
    const name = readdirSync(join(ctx.dataDir, 'career', 'reports')).find(own);
    const url = /^\*\*URL:\*\*\s*(https?:\/\/\S+)/m.exec(careerFile(ctx.dataDir, `reports/${name}`) ?? '')?.[1];
    for (const r of url && ctx.runs?.list ? ctx.runs.list() : []) {
      if (r.kind !== 'evaluate' || r.params?.url !== url) continue;
      found.push(typeof r.params.posting === 'string' ? r.params.posting : '', readRunText(ctx.dataDir, r.id, 'posting.txt') ?? '');
    }
  } catch { /* no report to match */ }
  return found.join('\n').slice(0, 7000);
}
