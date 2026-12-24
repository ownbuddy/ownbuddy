// One click apply: the check step. Before anything is typed or uploaded the founder sees which answers, which files
// and which site the helper will use. This file builds that view (job.check), merges the drafted answers with the
// founder's own edits, and reads the fill run's result file. It starts nothing. Everything it reads is data.
//   job.check = { host, newHost, answers: [{ label, value, flagged, reason }], coverRun, coverSkipped, cvName, coverName }
//   job.drafted = { label: short hash of the drafted text }: tells a drafted answer from one the founder wrote or edited.
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { answersKey, answersName, coverPdfFor, cvPdfFor, readFormFile } from './run-kinds/apply-shared.mjs';
import { isLetterBox, isLetterLabel, letterParagraphs } from './letter-text.mjs';

const MAX_ANSWERS = 120;
const MAX_LABEL = 200;
const MAX_ANSWER = 4000;
const KEEP_ANSWERS = 80; // the job file keeps a short preview only; checkView gives the whole list
const KEEP_LABEL = 120;
const KEEP_VALUE = 240;
export const TOO_MANY = `The draft has more than ${MAX_ANSWERS} answers, which is more than can be checked here. Fill this form by hand or use the form helper.`;
// eslint-disable-next-line no-control-regex
const clean = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
const hash = (v) => createHash('sha256').update(String(v)).digest('hex').slice(0, 12);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const json = (text) => { try { return obj(JSON.parse(text ?? 'null')); } catch { return null; } };

export function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch { return ''; }
}
const plainHost = (v) => { const h = String(v ?? '').trim().toLowerCase(); return /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(h) ? h : ''; };
const bare = (h) => String(h ?? '').toLowerCase().replace(/^www\./, '');

// The form that was read, through the runs: its fields, or none.
function formFields(job, runs) {
  const draftRun = job.steps?.draft?.runId ? runs.get(job.steps.draft.runId) : null;
  const formRun = draftRun?.params?.formRun || job.steps?.read?.runId;
  const fields = formRun ? json(runs.readFile(formRun, 'form.json'))?.fields : null;
  return Array.isArray(fields) ? fields.filter((f) => f && typeof f.label === 'string') : [];
}
// The text box for the letter; none when the form takes the letter as a file.
function letterField(job, runs) {
  const fields = formFields(job, runs);
  return fields.some((f) => f.type === 'file' && isLetterLabel(f.label)) ? null : fields.find((f) => f.type === 'textarea' && isLetterBox(f.label)) ?? null;
}
// The letter of this job when it fits in that box, else ''.
function letterFor(job, runs, field) {
  const text = field && job.steps?.cover?.status === 'done' ? letterParagraphs({ runs }, job.steps.cover.runId)?.join('\n\n') ?? '' : '';
  return text && text.length <= (Number.isInteger(field.maxLength) ? Math.min(field.maxLength, MAX_ANSWER) : MAX_ANSWER) ? clean(text, MAX_ANSWER) : '';
}

// Where the form takes the letter: a file, text, or nowhere. '' when the form is not known, or when the text box gets something else.
function letterPlace(job, runs, answers) {
  const fields = formFields(job, runs);
  if (!fields.length) return '';
  if (fields.some((f) => f.type === 'file' && isLetterLabel(f.label))) return 'file';
  const field = letterField(job, runs);
  if (!field) return 'none';
  const letter = letterFor(job, runs, field);
  return letter && answers.some((a) => a.label === clean(field.label, MAX_LABEL) && !a.flagged && a.value === letter) ? 'text' : '';
}

// The drafting run's answers and its review notes ({ label: reason }), cleaned. Null when the run left no answers.
export function draftOf(job, runs) {
  const runId = job.steps?.draft?.runId;
  const got = runId ? json(runs.readFile(runId, 'answers.json')) : null;
  if (!got) return null;
  const drafted = Object.fromEntries(Object.entries(got).slice(0, MAX_ANSWERS).map(([k, v]) => [clean(k, MAX_LABEL), clean(v, MAX_ANSWER)]));
  // A question that asks for the cover letter as text gets the letter of this job, word for word.
  const field = letterField(job, runs);
  const fits = letterFor(job, runs, field);
  if (fits) drafted[clean(field.label, MAX_LABEL)] = fits;
  const notes = runId ? json(runs.readFile(runId, 'review.json')) : null;
  const review = {};
  for (const [k, v] of Object.entries(notes ?? {})) if (typeof v === 'string' && k in drafted && !(fits && k === clean(field.label, MAX_LABEL))) review[k] = clean(v, 200);
  return { drafted, review, tooMany: Object.keys(got).length > MAX_ANSWERS };
}

// Merges the draft into the answers file. Rules: an answer in the file that is not the old draft was written or edited
// by the founder and wins; one that is still the old draft is replaced by the new draft (or dropped when the new draft
// has none). A flagged draft that was not edited is left out of the file. Returns { file, hashes, list }.
export function mergeAnswers({ draft, previous = {}, file = {} }) {
  const prev = obj(previous) ?? {};
  const mine = obj(file) ?? {};
  const edited = (k) => k in mine && !(k in prev && hash(mine[k]) === prev[k]);
  const out = {};
  for (const [k, v] of Object.entries(mine)) if (edited(k)) out[k] = v;
  const list = [];
  const hashes = {};
  for (const [k, v] of Object.entries(draft?.drafted ?? {})) {
    hashes[k] = hash(v);
    const note = draft.review?.[k];
    if (edited(k)) list.push({ label: k, value: String(mine[k]), flagged: false, reason: '' });
    else if (note) list.push({ label: k, value: v, flagged: true, reason: note });
    else { out[k] = v; list.push({ label: k, value: v, flagged: false, reason: '' }); }
  }
  for (const k of Object.keys(out)) if (!list.some((a) => a.label === k)) list.push({ label: k, value: String(out[k]), flagged: false, reason: '' });
  return { file: out, hashes, list };
}

export function readFileAnswers(job, state) {
  const key = answersKey({ n: job.n, url: job.formUrl || job.employerUrl || job.url });
  return { key, mine: key ? json(state.readText(answersName(key))) ?? {} : {} };
}

// The merge for a job as it stands now. Null when there is no application number to save under.
export function answersFor(job, { runs, state }) {
  const { key, mine } = readFileAnswers(job, state);
  if (!key) return null;
  return { key, ...mergeAnswers({ draft: draftOf(job, runs), previous: job.drafted, file: mine }) };
}

export const writeAnswersFile = (state, key, file) => state.writeAtomic(answersName(key), `${JSON.stringify(file, null, 2)}\n`);

// The host of the form that was read: the read run's form.json (or the sign in window's), else the form address.
function formHost(job, runs, stateDir) {
  const draftRun = job.steps?.draft?.runId ? runs.get(job.steps.draft.runId) : null;
  const formRun = draftRun?.params?.formRun || job.steps?.read?.runId;
  const form = formRun ? readFormFile(stateDir, formRun) : null;
  return hostOf(form?.url) || hostOf(job.formUrl || job.employerUrl || job.url);
}

// A short fingerprint of what the check shows (and so of what will be typed). The page posts it back with "Fill the form".
export const checkHash = (c) => hash(JSON.stringify([c.host, c.cvName, c.coverName, c.coverRun, (c.answers ?? []).map((a) => [a.label, a.value, a.flagged])]));

// The check as the job file keeps it: a short preview, the real count and the hash. checkView gives the whole list.
export function compactCheck(c, note = '') {
  return { ...c, answers: c.answers.slice(0, KEEP_ANSWERS).map((a) => ({ ...a, label: a.label.slice(0, KEEP_LABEL), value: a.value.slice(0, KEEP_VALUE) })), total: c.answers.length, hash: checkHash(c), note };
}

// The questions of the form that have no answer (the draft leaves out what the user has not confirmed, such as work rights or
// relocation). They stay open for the user on the check page. Required fields first; file fields are not questions.
export function openQuestions(job, runs, stateDir, answers) {
  const draftRun = job.steps?.draft?.runId ? runs.get(job.steps.draft.runId) : null;
  const formRun = draftRun?.params?.formRun || job.steps?.read?.runId;
  const form = formRun ? readFormFile(stateDir, formRun) : null;
  const have = new Set(answers.filter((a) => !a.flagged && String(a.value).trim() !== '').map((a) => a.label));
  const fields = (Array.isArray(form?.fields) ? form.fields : []).filter((f) => f && typeof f.label === 'string' && f.type !== 'file' && f.type !== 'password' && !have.has(f.label));
  return fields.sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required))).slice(0, 40).map((f) => ({ label: clean(f.label, 160), required: Boolean(f.required) }));
}

// host overrides the form's host (a fill that landed on another site). The names of the files come from the data folder.
// The answers are complete: every label and value as it will be typed.
export function buildCheck(job, { runs, state, dataDir, stateDir }, host = '') {
  const merged = answersFor(job, { runs, state });
  const h = host || formHost(job, runs, stateDir);
  const skipped = job.steps?.cover?.status === 'skipped';
  const env = { dataDir };
  const name = (p) => (p ? basename(p) : '');
  return {
    host: h,
    newHost: Boolean(job.confirmedHost) && bare(h) !== bare(job.confirmedHost),
    answers: merged?.list ?? [],
    open: openQuestions(job, runs, stateDir, merged?.list ?? []),
    coverRun: job.steps?.cover?.status === 'done' ? job.steps.cover.runId || '' : '', // the run whose cover-payload.json holds the letter
    coverSkipped: skipped ? String(job.steps.cover.message || 'No cover letter').slice(0, 200) : '',
    letterPlace: letterPlace(job, runs, merged?.list ?? []),
    cvName: name(cvPdfFor(env, job.n)),
    coverName: skipped ? '' : name(coverPdfFor(env, job.n)),
  };
}

const filledCount = (r) => {
  if (Number.isFinite(r.filledCount)) return r.filledCount;
  let n = 0;
  for (const s of Array.isArray(r.steps) ? r.steps : []) n += Array.isArray(s?.filled) ? s.filled.length : (Number.isFinite(s?.filled) ? s.filled : 0);
  return n;
};

// What the fill run's result.json says: none (not written yet), host (landed on another site), fail, or filled.
export function fillOutcome(runs, runId) {
  const r = runId ? json(runs.readFile(runId, 'result.json')) : null;
  if (!r) return { kind: 'none' };
  if (r.hostChanged === true || r.code === 'host-changed') return { kind: 'host', host: plainHost(r.host || r.newHost) };
  if (r.ok !== true) return { kind: 'fail', message: clean(r.error, 300) || 'The form could not be filled.' };
  if (filledCount(r) < 1) return { kind: 'fail', message: 'No field of the form could be filled.' };
  return { kind: 'filled' };
}

// The approval of an open sign in window: the answers, the site and the exact CV and cover paths that the check showed
// (no cover when the letter was skipped). Written into the window's own run folder; the helper reads nothing else.
export function writeApproved({ job, state, merged, dataDir }) {
  const env = { dataDir };
  const skipped = job.steps?.cover?.status === 'skipped';
  const body = { answers: merged.file, host: job.check?.host || hostOf(job.formUrl || job.employerUrl || job.url), cv: cvPdfFor(env, job.n) || '', cover: skipped ? '' : (coverPdfFor(env, job.n) || '') };
  state.writeIn(job.loginRun, 'approved.json', `${JSON.stringify(body, null, 2)}\n`);
}
