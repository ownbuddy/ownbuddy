// Small helpers shared by the per-application run kinds (evaluate, pdf, cover, research). Pure except findReport.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildPrompt } from '../prompts.mjs';
import { RUN_ID_RE } from '../../state.mjs';

export const TIMEOUT_MS = 900000;

export function todayOf(env) {
  if (env && /^\d{4}-\d{2}-\d{2}$/.test(env.today ?? '')) return env.today;
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// The data root Claude is told about: {DATA}/career. Null when the environment has no data folder.
export const dataRootOf = (env) => (env && env.dataDir ? join(env.dataDir, 'career') : null);

// The report file for a report number, as a path relative to the data root ("reports/012-example-2026-12-01.md"), or null.
export function findReport(env, num) {
  const root = dataRootOf(env);
  if (!root || !/^\d{1,6}$/.test(String(num))) return null;
  try {
    const f = readdirSync(join(root, 'reports')).find((n) => /^\d+-.+\.md$/.test(n) && parseInt(n, 10) === Number(num));
    return f ? `reports/${f}` : null;
  } catch { return null; }
}

// The shape every kind's build returns for a Claude run. scope: localReadOnly or networkReadOnly (no kind gets a write tool).
export function claudeRun({ scope, kind, input, env, label, extra = {} }) {
  const textOnly = Boolean(env?.textOnly); // a text AI is told of no folder on this Mac
  const prompt = buildPrompt({ kind, input, today: todayOf(env), dataRoot: textOnly ? null : dataRootOf(env), textOnly, ...extra });
  return { program: 'claude', scope, prompt, label };
}

// The final text of a run, whatever shape the manager hands over (a string or { text }).
export const textOf = (output) => (typeof output === 'string' ? output : typeof output?.text === 'string' ? output.text : '');

export const cleanExit = (meta) => (meta?.exitCode === undefined || meta?.exitCode === null ? true : meta.exitCode === 0);

// A correction: what was refused and why, with the content of the refused run when it is still there. Null for a first run.
export function fixOfRun(params, env, file) {
  const kind = params?.fixKind;
  if (kind !== 'pages' && kind !== 'content') return null;
  const n = (v) => (/^\d{1,2}$/.test(String(v)) ? Number(v) : null);
  let previous = '';
  const id = String(params.fixRun ?? '');
  if (RUN_ID_RE.test(id) && env?.stateDir) {
    try {
      const path = join(env.stateDir, 'runs', id, file);
      const st = lstatSync(path);
      if (st.isFile() && st.size <= 60000) previous = readFileSync(path, 'utf8').trim();
    } catch { previous = ''; } // an old run has no such file: the document is written again from the CV
  }
  return { kind, pages: n(params.fixPages), max: n(params.fixMax), why: String(params.fixWhy ?? '').slice(0, 900), previous };
}

// Italics are not shown on the pages, so their stars go. Bold, lists and 3 * 25 * 2 stay.
export const withoutItalics = (text) => text.replace(/(?<![*\w])\*(?![*\s])([^*\n]{0,299}[^*\s])\*(?![*\w])/g, '$1');
