// Login wait for apply-helper drive: the person signs in inside the open window; the helper only watches.
// It never types, reads or stores a password, never clicks anything and never solves a bot check.
import { readFileSync, statSync } from 'node:fs';

const num = (name, dflt) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : dflt; };
export const loginTimes = () => ({
  pollMs: num('APPLY_HELPER_LOGIN_POLL_MS', 3000),
  formMaxMs: num('APPLY_HELPER_LOGIN_MAX_MS', 15 * 60 * 1000),
  answersMaxMs: num('APPLY_HELPER_ANSWERS_MAX_MS', 15 * 60 * 1000),
});

const sleep = (page, ms) => page.waitForTimeout(ms).then(() => true, () => false);

// A field that only belongs to signing in: an email, a user name, a phone number or a code.
const CRED_LABEL = /(e-?mail|user ?name|user ?id|login|log in|sign ?in|anmeld|benutzer|phone|mobile|telefon|handy|\b(otp|2fa)\b|(verification|verify|security|sms|email|confirmation|access|auth\w*|login|one[- ]?time|sign[- ]?in) code|^code$)/i;
export const isCredentialField = (f) => !f || f.type === 'email' || f.type === 'tel' || (f.type === 'text' && CRED_LABEL.test(String(f.label || '')));

// The application form is on the page: there is a field that is not email, user name, phone or code, and no sign-in box is showing.
export const looksLikeApplicationForm = (form) => Boolean(form && form.fields.length > 0 && !form.signIn && form.fields.some((f) => !isCredentialField(f)));

// A visible password box with few other fields and no file field is a sign-in or sign-up page, not the form.
export function loginWallBlock(form) {
  if (!form || !form.signIn || form.fields.some((f) => f.type === 'file') || form.fields.length > 3) return null;
  return { code: 'login-wall', message: 'This page wants you to sign in or create an account first. Open it directly, log in, then paste the actual application-form URL here.' };
}

// Waits until the page shows the application form (not a sign-in, email, code or password page). Returns { ok } or { ok: false, reason }.
export async function waitForFields(page, extractForm, { pollMs, formMaxMs }) {
  const end = Date.now() + formMaxMs;
  while (!page.isClosed()) {
    const form = await extractForm(page).catch(() => null);
    if (looksLikeApplicationForm(form) && (await page.locator('input[type="password"]:visible').count().catch(() => 0)) === 0) return { ok: true };
    if (Date.now() >= end) return { ok: false, reason: 'The form did not appear in time. Nobody signed in within 15 minutes, so the helper stopped. Start it again when you are ready.' };
    if (!(await sleep(page, pollMs))) break;
  }
  return { ok: false, reason: 'The window was closed before the form appeared.' };
}

// What the founder approved on the check page, read from approved.json in this window's own run folder:
//   { answers: { label: text }, host: 'form.example.com', cv: '<pdf path>' or '', cover: '<pdf path>' or '' }
// Only the check page's "Fill the form" writes it. The answers file of the form helper page is never read in this mode.
// checkPdf(path, kind) throws a plain Error when the path breaks the same rules as --cv and --cover.
export function readApproved(j, checkPdf) {
  const bad = (m) => Object.assign(new Error(m), { approvedInvalid: true });
  if (!j || typeof j !== 'object' || Array.isArray(j) || !j.answers || typeof j.answers !== 'object' || Array.isArray(j.answers)) throw bad('The approved file is not valid, so nothing was typed.');
  if (typeof j.host !== 'string') throw bad('The approved file names no website, so nothing was typed.');
  const host = j.host.trim().toLowerCase();
  if (!host && process.env.APPLY_HELPER_TEST_FILE !== '1') throw bad('The approved file names no website, so nothing was typed.');
  const path = (v, kind) => {
    if (v === undefined || v === null || v === '') return '';
    if (typeof v !== 'string') throw bad('The approved file is not valid, so nothing was typed.');
    try { return checkPdf(v, kind); } catch (e) { throw bad(e instanceof Error ? e.message : String(e)); }
  };
  return { answers: j.answers, host, cvPath: path(j.cv, 'cv'), coverPath: path(j.cover, 'cover') };
}

// Waits for approved.json written after `since`. A half written file is read again; a wrong one stops the run.
export async function waitForApproved(page, file, since, { pollMs, answersMaxMs }, checkPdf) {
  const end = Date.now() + answersMaxMs;
  while (!page.isClosed()) {
    let j = null;
    try { if (statSync(file).mtimeMs >= since) j = JSON.parse(readFileSync(file, 'utf8')); } catch { j = null; }
    if (j !== null) {
      try { return { ok: true, approved: readApproved(j, checkPdf) }; } catch (e) { return { ok: false, reason: e.approvedInvalid ? e.message : 'The approved file is not valid, so nothing was typed.' }; }
    }
    if (Date.now() >= end) return { ok: false, reason: 'The approval did not arrive in time, so the helper stopped without filling anything.' };
    if (!(await sleep(page, pollMs))) break;
  }
  return { ok: false, reason: 'The window was closed before the approval arrived.' };
}
