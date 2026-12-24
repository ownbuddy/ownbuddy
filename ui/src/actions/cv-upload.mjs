// CV file upload: a PDF, a Word file or a plain text file, handed to the cv-ingest run (the same flow as pasting). The file
// arrives through the multipart upload route (ctx.files). The real type is told by the first bytes, not by the name alone.
// Text and Word files become text here and are staged; a PDF is kept in memory with the plan and staged only after the confirm.
// Nothing is saved until the founder approves the run's result.
import { stage } from './stage.mjs';
import { cleanText } from '../run/kinds.mjs';
import { docxText } from '../data/docx-text.mjs';
import { PDF_INPUT } from '../run/run-kinds/cv-ingest.mjs';
import { newId } from '../state.mjs';
import { HttpError } from '../http.mjs';
import { actions as runActions } from './runs.mjs';

const MAX_CHARS = 24000; // the limit of the cv-ingest run
const TEXT_EXT = /\.(md|markdown|txt)$/i;
const WORD_OR_PDF_EXT = /\.(pdf|docx)$/i;
const OLD_WORD = Buffer.from('d0cf11e0a1b11ae1', 'hex'); // the old .doc format, and a Word file locked with a password
const ZIP = Buffer.from('504b0304', 'hex');
const SAVE_AS_PDF = 'Open it, save it as a PDF and upload the PDF.';
const starts = (data, magic) => data.subarray(0, magic.length).equals(magic);

// 'pdf', 'docx' or 'text', or { error } with a plain sentence.
function typeOf(filename, data) {
  if (!data.length) return { error: 'The file is empty. Choose the file that holds your CV.' };
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (starts(data, OLD_WORD)) return { error: `This is an old or locked Word file, which cannot be read here. ${SAVE_AS_PDF}` };
  if (starts(data, ZIP) && data.includes('word/document.xml')) return 'docx';
  if (WORD_OR_PDF_EXT.test(filename)) return { error: `This file is damaged or is not what its name says. ${SAVE_AS_PDF}` };
  if (!TEXT_EXT.test(filename)) return { error: 'Choose a PDF, a Word file or a plain text file.' };
  return 'text';
}

function checkText(raw) {
  const text = raw.trim();
  if (!text) return { error: 'No text was found in the file. If your CV is a picture or a scan, save it as a PDF and upload that.' };
  if (text.length > MAX_CHARS) return { error: `The CV is too long (the limit is ${MAX_CHARS} characters). Shorten it and upload it again.` };
  return { text };
}

function plainText(data) {
  const bad = { error: 'This file cannot be read as plain text. Save your CV as a PDF and upload that.' };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return bad; }
  return text.includes('\u0000') ? bad : checkText(text);
}

function wordText(data) {
  const r = docxText(data, MAX_CHARS);
  if (r.error === 'big') return { error: `This Word file holds too much to be read here. ${SAVE_AS_PDF}` };
  if (r.error) return { error: `This Word file could not be read. ${SAVE_AS_PDF}` };
  return checkText(r.text);
}

// The run-start plan of the cv-ingest run, with the file named first.
function runPlan(input, note, ctx) {
  const made = runActions['run-start'].plan({ kind: 'cv-ingest', params: { input } }, ctx);
  return { ...made, input, rows: [note, ...made.rows], back: '/career/cv' };
}

function pdfPlan(args, data, ctx) {
  const made = runPlan({ inputId: newId(), file: PDF_INPUT }, `File: ${args.filename} (PDF, ${Math.ceil(data.length / 1024)} KB)`, ctx);
  return { ...made, pdf: data, logArgs: { filename: args.filename, bytes: data.length } };
}

export const actions = {
  'cv-upload': {
    validate(fields, ctx) {
      const file = ctx.files?.file;
      if (!file || !file.filename) return { error: 'Choose a CV file first.' };
      const type = typeOf(file.filename, file.data);
      if (type.error) return type;
      const filename = cleanText(file.filename.split(/[\\/]/).pop(), 100);
      if (type !== 'text') return { args: { type, filename } };
      const t = plainText(file.data);
      return t.error ? t : { args: { type, filename, text: t.text } };
    },
    async plan(args, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') throw new HttpError(503, 'The state folder is not available.');
      if (args.type === 'pdf') return pdfPlan(args, ctx.files.file.data, ctx);
      let { text } = args;
      if (args.type === 'docx') {
        const t = wordText(ctx.files.file.data);
        if (t.error) throw new HttpError(400, t.error);
        text = t.text;
      }
      // asked before the text is put on disk: a refusal must leave no copy of the CV behind
      const no = ctx.runs?.check?.('cv-ingest', { input: { file: 'cv-upload.txt' } })?.error;
      if (no) throw new HttpError(400, no);
      const made = runPlan(stage(ctx, 'cv-upload.txt', text), `File: ${args.filename} (${text.length} characters)`, ctx);
      return { ...made, logArgs: { filename: args.filename, characters: text.length } };
    },
    async confirmed(plan, ctx) {
      if (plan.pdf && ctx.runs) ctx.state.writeInput(plan.input.inputId, plan.input.file, plan.pdf);
      const r = ctx.runs?.start('cv-ingest', { input: plan.input });
      if (!r || !r.ok) {
        ctx.state?.dropInput(plan.input.inputId, plan.input.file);
        throw new HttpError(409, r?.error || 'Runs are not available.');
      }
      return { redirect: `/career/runs/${r.run.id}` };
    },
  },
};
export const drafts = {};
