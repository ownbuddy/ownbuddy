// Actions for the CV Studio. An action is { validate(fields, ctx), plan(args, ctx) }.
//   cv-studio-save: renders the edited CV into the state folder and proposes the PDF save (confirm page).
// drafts: POST /career/draft/cv-studio changes the edits file in the state folder only (UI bookkeeping, no confirmation page).
import { join } from 'node:path';
import { one, HttpError } from '../http.mjs';
import { readTracker } from '../data/tracker.mjs';
import { cleanText } from '../run/kinds.mjs';
import { newId, RUN_ID_RE } from '../state.mjs';
import { studioReducer } from '../data/cv-studio.mjs';
import { editsName, idIndex, loadStudio, studioHtml } from '../data/cv-studio-load.mjs';
import { bulletOf, checkReply } from '../run/run-kinds/cv-rewrite.mjs';
import { careerFile, readText } from '../files.mjs';
import { findPdf } from '../data/pdfs.mjs';
import { readPdfDesigns, recordFor, designLine } from '../data/pdf-designs.mjs';

const NUM = /^\d{1,6}$/;
const ID = /^[a-z0-9]{1,24}$/;
const MAX_TEXT = 600;

// The page format of the CV: the @page size in the HTML, else page_format in the profile, else a4.
export function pageFormat(html, dataDir) {
  const own = /size:\s*(a4|letter)\b/i.exec(html);
  if (own) return own[1].toLowerCase();
  let profile = null;
  try { profile = careerFile(dataDir, 'config/profile.yml'); } catch { profile = null; }
  const set = /^page_format:\s*["']?(a4|letter)\b/im.exec(profile ?? '');
  return set ? set[1].toLowerCase() : 'a4';
}

// One row for the confirm page: the new PDF keeps the design of the old one. No guess when the old one has no record.
export function designRow(dataDir, reportNum) {
  try {
    const old = findPdf(dataDir, reportNum, 'cv');
    const rec = old ? recordFor(readPdfDesigns(dataDir), old.path) : null;
    if (!rec || !rec.design) return 'The design of the old PDF was not recorded. The new PDF is recorded when it is made.';
    return `The new PDF keeps the design (${designLine({ design: rec.design }).replace(/ design$/, '')}) but takes today's colour, text size and spacing.`;
  } catch { return 'The design of the old PDF was not recorded. The new PDF is recorded when it is made.'; }
}

const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum, sole: true });

function pickRow(fields, dataDir) {
  const raw = one(fields, 'n').trim();
  if (!NUM.test(raw)) return { error: 'The application number is not a number.' };
  const mine = (readTracker(dataDir) ?? []).filter((r) => r.num === Number(raw));
  if (mine.length === 0) return { error: `There is no application ${Number(raw)}.` };
  if (mine.length > 1) return { error: `More than one row uses the number ${Number(raw)}, so it is not changed here.` };
  if (!Number.isInteger(mine[0].reportNum)) return { error: 'This application has no evaluation report yet.' };
  return { row: mine[0] };
}

export const actions = {
  'cv-studio-save': {
    validate(fields, ctx) {
      const picked = pickRow(fields, ctx.dataDir);
      if (picked.error) return picked;
      const load = loadStudio(ctx.dataDir, picked.row);
      if (!load.ok) return { error: 'There is no tailored CV to save for this application yet.' };
      return { args: { row: snap(picked.row) } };
    },
    plan(args, ctx) {
      const row = readTracker(ctx.dataDir)?.find((r) => r.num === args.row.num) ?? args.row;
      const load = loadStudio(ctx.dataDir, row);
      if (!load.ok) throw new HttpError(400, 'There is no tailored CV to save for this application yet.');
      const html = studioHtml(load, load.edits);
      const inputId = newId();
      if (!ctx.state || typeof ctx.state.writeInput !== 'function') throw new HttpError(503, 'The state folder is not available.');
      ctx.state.writeInput(inputId, 'cv.html', html);
      const format = pageFormat(html, ctx.dataDir);
      const params = { report: row.reportNum, file: { inputId, file: 'cv.html' }, format };
      return {
        sentence: `Save the edited CV for application ${row.num}, ${row.company}, as a PDF and mark it ready.`,
        rows: [`Report ${load.reportNum}: a new CV PDF is made in the output folder from your edited version`, 'The tracker row is marked PDF ready', designRow(ctx.dataDir, row.reportNum)],
        warning: 'This makes a new PDF file. The PDF is checked against your CV for claims it does not support.',
        steps: [{ kind: 'saveStudioCv', params }],
        dry: { kind: 'saveStudioCv', params: { ...params, dryRun: true } },
        snapshot: { rows: [snap(row)] },
        logArgs: { n: row.num, report: row.reportNum, format },
        undo: null,
      };
    },
  },
};

function toast(n, id) {
  const frag = typeof id === 'string' && /^[a-z0-9]{1,24}$/.test(id) ? `#b-${id}` : '';
  return { redirect: `/career/applications/${n}/cv-studio${frag}` };
}

function rewriteResult(dataDir, runs, runId, n) {
  if (!RUN_ID_RE.test(runId) || !runs) return { error: 'That rewrite is not known.' };
  const run = runs.get(runId);
  if (!run || run.kind !== 'cv-rewrite' || String(run.params?.n) !== String(n)) return { error: 'That rewrite is not known.' };
  if (run.status !== 'done') return { error: 'That rewrite is not finished.' };
  const text = readText(join(dataDir, 'ui-state', 'runs', runId, 'rewrite.json'));
  let data = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!data || data.ok !== true || typeof data.text !== 'string' || !data.text.trim()) return { error: 'That rewrite has no usable text.' };
  return { data };
}

// Handler for POST /career/draft/cv-studio. Fields: n, h (the version the page showed), op and the op's own fields.
async function draft(ctx) {
  const f = ctx.fields;
  const nRaw = one(f, 'n').trim();
  if (!NUM.test(nRaw)) throw new HttpError(400, 'The application number is not valid.');
  const row = (readTracker(ctx.dataDir) ?? []).find((r) => r.num === Number(nRaw));
  if (!row || !Number.isInteger(row.reportNum)) throw new HttpError(404, 'There is no such application.');
  const load = loadStudio(ctx.dataDir, row);
  if (!load.ok) throw new HttpError(404, 'There is no tailored CV for this application.');
  const id = one(f, 'id');
  if (id && !ID.test(id)) throw new HttpError(400, 'That block is not valid.');
  if (one(f, 'h') !== load.doc.sourceHash) return toast(nRaw, id); // the CV changed since the page was drawn: show the page again
  const index = idIndex(load.doc);
  const op = one(f, 'op');
  const known = (x) => index.has(x);
  let action = null;
  let edits = load.edits;
  switch (op) {
    case 'use': {
      const which = one(f, 'which');
      if (!known(id) || index.get(id).kind !== 'bullet') throw new HttpError(400, 'That bullet is not in the CV.');
      if (which === 'tailored' || which === 'base') action = { type: 'use', id, use: { kind: which } };
      else if (which === 'custom') {
        const text = cleanText(one(f, 'text'), MAX_TEXT);
        if (!text) throw new HttpError(400, 'Type the wording you want to use.');
        action = { type: 'use', id, use: { kind: 'custom', text, keywords: load.keywordsIn(text) } };
      } else throw new HttpError(400, 'That choice is not on the list.');
      break;
    }
    case 'toggle':
      if (!known(id) || id === 'root') throw new HttpError(400, 'That block is not in the CV.');
      action = { type: 'toggle', id };
      break;
    case 'move': {
      const by = one(f, 'by');
      const at = index.get(id);
      if (!at || !at.parent || (by !== 'up' && by !== 'down')) throw new HttpError(400, 'That block cannot move.');
      action = { type: 'move', parent: at.parent, id, by: by === 'up' ? -1 : 1, siblings: at.siblings };
      break;
    }
    case 'restore':
    case 'unrestore': {
      const at = index.get(id);
      const idx = Number(one(f, 'index'));
      const item = load.doc.sections.flatMap((s) => s.items).find((i) => i.id === id);
      if (!at || at.kind !== 'item' || !item || !Number.isInteger(idx) || idx < 0 || idx >= item.restorable.length) throw new HttpError(400, 'That bullet cannot be added back.');
      action = { type: op, item: id, index: idx };
      break;
    }
    case 'preset': {
      const preset = {};
      const length = one(f, 'length');
      const tone = one(f, 'tone');
      if (length) { if (length !== 'full' && length !== 'one-page') throw new HttpError(400, 'That length is not on the list.'); preset.length = length; }
      if (tone) { if (tone !== 'tailored' && tone !== 'conservative') throw new HttpError(400, 'That tone is not on the list.'); preset.tone = tone; }
      if (!length && !tone) throw new HttpError(400, 'Choose a length or a tone.');
      action = { type: 'preset', preset };
      break;
    }
    case 'reset':
      action = { type: 'reset' };
      break;
    case 'rewrite-accept':
    case 'rewrite-reject': {
      const runId = one(f, 'runId');
      const got = rewriteResult(ctx.dataDir, ctx.runs, runId, nRaw);
      if (got.error) throw new HttpError(400, got.error);
      const bulletId = String(got.data.bulletId ?? '');
      if (op === 'rewrite-accept') {
        const found = bulletOf(ctx.dataDir, nRaw, bulletId);
        if (found.error) throw new HttpError(400, found.error);
        const claims = checkReply(found.load, found.bullet, got.data.text);
        if (claims.length) throw new HttpError(422, `The rewrite adds claims this bullet does not support: ${claims.join(', ')}.`);
        const text = cleanText(got.data.text, MAX_TEXT);
        edits = studioReducer(edits, { type: 'use', id: bulletId, use: { kind: 'custom', text, keywords: load.keywordsIn(text) } }, load.doc);
      }
      edits = { ...edits, dismissed: [...edits.dismissed.filter((x) => x !== runId), runId] };
      return save(ctx, nRaw, edits, bulletId);
    }
    default:
      throw new HttpError(400, 'That change is not on the list.');
  }
  edits = studioReducer(edits, action, load.doc);
  return save(ctx, nRaw, edits, id);
}

function save(ctx, n, edits, id) {
  if (!ctx.state || typeof ctx.state.writeAtomic !== 'function') throw new HttpError(503, 'The state folder is not available.');
  ctx.state.writeAtomic(editsName(n), `${JSON.stringify(edits, null, 2)}\n`);
  return toast(n, id);
}

export const drafts = { 'cv-studio': draft };
