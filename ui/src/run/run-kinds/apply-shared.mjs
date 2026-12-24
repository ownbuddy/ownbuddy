// Shared by the four form helper run kinds and the form helper page. Pure apart from reading files named here.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { val } from '../kinds/common.mjs';
import { readTracker } from '../../data/tracker.mjs';
import { findPdfs } from '../../data/pdfs.mjs';
import { RUN_ID_RE } from '../../state.mjs';

export const NUM = /^\d{1,6}$/;
export const MAX_FORM_BYTES = 400000;
const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;

// An https address with no sign-in part. The helper itself refuses private addresses again in the browser.
export function applyUrl(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 2000) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.hostname && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

// The key of the saved answers: the application number, else a short hash of the address.
export function answersKey({ n, url }) {
  if (NUM.test(String(n ?? ''))) return `n${Number(n)}`;
  const u = applyUrl(url);
  return u ? `u${createHash('sha256').update(u).digest('hex').slice(0, 12)}` : null;
}
export const answersName = (key) => `apply-answers-${key}.json`;

// Where a run writes its result file. runId is null while the confirm page is built, so the path is only shown then.
export const runOut = (env, name) => join(env.stateDir, 'runs', env.runId ?? '00000000-000000-00000000', name);

// The tailored CV PDF of an application, or null.
export function cvPdfFor(env, n) {
  if (!NUM.test(String(n ?? ''))) return null;
  const row = (readTracker(env.dataDir) ?? []).find((r) => r.num === Number(n) && !r.dup);
  return row && Number.isInteger(row.reportNum) ? findPdfs(env.dataDir, row.reportNum).cv?.path ?? null : null;
}

// The cover letter PDF of an application, or null.
export function coverPdfFor(env, n) {
  if (!NUM.test(String(n ?? ''))) return null;
  const row = (readTracker(env.dataDir) ?? []).find((r) => r.num === Number(n) && !r.dup);
  return row && Number.isInteger(row.reportNum) ? findPdfs(env.dataDir, row.reportNum).cover?.path ?? null : null;
}

// The saved answers for a key as { label: text }, or null.
export function readSavedAnswers(stateDir, key) {
  try {
    const j = JSON.parse(readFileSync(join(stateDir, answersName(key)), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch { return null; }
}

// The form a read run found, trimmed to what a person or Claude needs. Null when the run left none.
export function readFormFile(stateDir, runId) {
  if (!RUN_ID_RE.test(String(runId ?? ''))) return null;
  try {
    const text = readFileSync(join(stateDir, 'runs', runId, 'form.json'), 'utf8');
    if (text.length > MAX_FORM_BYTES) return null;
    return JSON.parse(text);
  } catch { return null; }
}

// fill and drive: the browser run. Needs saved answers, never reads a path from the request.
export function browserRun(command, params, env) {
  const url = applyUrl(params?.url);
  if (!url) return { error: 'The application link must be a web address that starts with https.' };
  const key = answersKey({ n: params?.n, url });
  const loginWait = command === 'drive' && params?.loginWait === '1';
  if (!loginWait && !readSavedAnswers(env.stateDir, key)) return { error: 'Save your answers first. There are none for this form yet.' };
  const out = runOut(env, 'result.json');
  const expect = typeof params?.expectHost === 'string' && HOST_RE.test(params.expectHost) ? params.expectHost.toLowerCase() : '';
  const cv = loginWait ? null : cvPdfFor(env, params?.n);
  const cover = loginWait || params?.noCover === '1' ? null : coverPdfFor(env, params?.n); // a skipped cover letter passes no --cover
  // The one click check names the files it showed. If the files are not those now, nothing starts: the founder checks again.
  const base = (p) => (p ? basename(p) : '');
  if (typeof params?.cvName === 'string' && base(cv) !== params.cvName) return { error: 'The CV file is not the one you checked. Check again.' };
  if (typeof params?.coverName === 'string' && base(cover) !== params.coverName) return { error: 'The cover letter is not the one you checked. Check again.' };
  // In a sign in window the answers, the site and the exact files arrive only in approved.json, written by "Fill the form".
  const args = loginWait
    ? [command, '--url', val(url), '--out', out, '--login-wait', '--form-out', runOut(env, 'form.json'), '--approved-file', runOut(env, 'approved.json')]
    : [command, '--url', val(url), '--answers', join(env.stateDir, answersName(key)), '--out', out];
  if (cv) args.push('--cv', cv);
  if (cover) args.push('--cover', cover);
  if (expect) args.push('--expect-host', expect);
  const host = new URL(url).hostname;
  const says = loginWait ? `You sign in in the window. Nothing is typed or uploaded into ${host} until you approve the check page. The site may save what is typed. Nothing is submitted.` : `Your answers${cv ? ' and CV' : ''}${cover ? ' and cover letter' : ''} will be typed${cv || cover ? ' and uploaded' : ''} into ${host}. The site may save them. Nothing is submitted.`;
  const limit = command === 'drive' ? ' It stops before a page with no fields left to fill and treats an Apply or review page as the last step, so it never goes past the last page.' : '';
  return { program: 'node', key: 'applyHelper', args: args.map((a) => (typeof a === 'string' ? a : { value: a.value, prefix: a.prefix })), label: says, writes: `${says}${limit}`, contacts: [host] };
}
