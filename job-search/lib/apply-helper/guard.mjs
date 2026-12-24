// Adapted from the job-search web dashboard.
// The form helper never submits. Three layers: (1) isSubmitControl refuses to click a control that
// could submit, (2) safeClick is the only click path, (3) an in-page interlock cancels every submit
// event and form.submit()/requestSubmit() call and records every click, so a handler that submits
// quietly is stopped too.
import { randomBytes } from 'node:crypto';
import { isSubmitControl, snapshotLabel } from './submit-guard.mjs';

export { isSubmitControl, snapshotLabel };

/** Runs inside the page: the facts isSubmitControl decides on. */
export const factsOf = (el) => {
  const tag = el.tagName.toLowerCase();
  const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
  let aria = flat(el.getAttribute('aria-label'));
  if (!aria) {
    const ids = flat(el.getAttribute('aria-labelledby')).split(' ').filter(Boolean);
    aria = flat(ids.map((id) => document.getElementById(id)?.textContent || '').join(' ')).slice(0, 200);
  }
  return {
    tag,
    type: flat(el.getAttribute('type')).toLowerCase(),
    role: flat(el.getAttribute('role')).toLowerCase() || (tag === 'a' ? 'link' : tag),
    inForm: Boolean(el.form) || el.closest('form') !== null,
    aria,
    placeholder: el.placeholder || '',
    text: flat(el.textContent).slice(0, 200),
    // A typed value is never read from a text box: only a button style input has a label in its value.
    value: tag === 'input' && !['button', 'submit', 'reset', 'image'].includes(flat(el.getAttribute('type')).toLowerCase()) ? '' : el.value || '',
    name: el.name || '',
    title: flat(el.getAttribute('title')).slice(0, 200),
    alt: flat(el.getAttribute('alt')).slice(0, 200),
  };
};

/** Click a locator unless it could submit. Returns { clicked, refused, label }. */
export async function safeClick(locator, options = {}) {
  const handle = await locator.elementHandle({ timeout: 2000 }).catch(() => null);
  if (!handle) return { clicked: false, refused: false, label: '' };
  const facts = await handle.evaluate(factsOf).catch(() => null);
  if (!facts) return { clicked: false, refused: false, label: '' };
  const label = snapshotLabel(facts);
  if (isSubmitControl(facts)) return { clicked: false, refused: true, label };
  await handle.click({ timeout: 4000, ...options });
  return { clicked: true, refused: false, label };
}

// The in-page interlock. It has three modes, switched only by the helper (it knows a random code for each mode):
//   locked  every submit event, form.submit() and form.requestSubmit() is cancelled (while the helper reads, fills, or waits for answers)
//   login   as locked, but a real (trusted) person's submit of a sign-in form goes through; the application form stays protected
//   open    the helper has finished: nothing is blocked, so the person's own click on Submit works
// It also remembers every element that was ever a password box (even after "Show password" turns it into type=text).
// One code for each mode. A hostile page that tricks us into showing it the login code still cannot open the block: the open
// code is sent only by releaseSubmits, after the helper has finished.
const newCode = () => randomBytes(16).toString('hex');
const CODES = Object.freeze({ locked: newCode(), login: newCode(), open: newCode() });

const INTERLOCK = (codes) => {
  const { locked: lockedCode, login: loginCode, open: openCode } = codes;
  const state = { blockedSubmits: 0, clicks: [] };
  // Fixed in place: a page script can neither replace nor redefine it, so the codes go only to our own object.
  Object.defineProperty(window, '__coGuard', { value: state, configurable: false, writable: false });
  let mode = 'locked';
  const SECRET_AC = /(^|\s)(current-password|new-password|one-time-code|username)(\s|$)/i;
  const SECRET_TEXT = /(pass(word|wort|code|phrase)|kennwort|verification code|verifizierungscode|best(ä|ae)tigungscode|security code|one[- ]?time (code|pass)|\botp\b|\b2fa\b|authenticator code|sms code)/i;
  const CRED_TEXT = /(e-?mail|user ?name|user ?id|login|log in|sign ?in|anmeld|benutzer|phone|mobile|telefon|handy|\b(otp|2fa)\b|(verification|verify|security|sms|email|confirmation|access|auth\w*|login|one[- ]?time|sign[- ]?in) code|^code$)/i;
  const everPw = new WeakSet();
  const pwIds = new Set();
  const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const markPw = (el) => {
    try {
      if (!el || el.nodeType !== 1 || el.tagName !== 'INPUT') return;
      if (el.type === 'password' || (el.getAttribute('type') || '').toLowerCase() === 'password') {
        everPw.add(el);
        if (el.id) pwIds.add('i:' + el.id);
        if (el.name) pwIds.add('n:' + el.name);
      }
    } catch { /* ignore */ }
  };
  const scan = (root) => { try { (root.querySelectorAll ? root.querySelectorAll('input') : []).forEach(markPw); if (root.tagName === 'INPUT') markPw(root); } catch { /* ignore */ } };
  const labelText = (el) => {
    const parts = [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.getAttribute('title')];
    const lb = el.getAttribute('aria-labelledby');
    if (lb) parts.push(lb.split(/\s+/).map((i) => { const n = document.getElementById(i); return n ? n.textContent : ''; }).join(' '));
    try { if (el.labels) Array.from(el.labels).forEach((l) => parts.push(l.textContent)); } catch { /* ignore */ }
    return flat(parts.filter(Boolean).join(' ')).slice(0, 400);
  };
  // true for a password box (now or ever), and for fields that hold a secret or sign-in code
  const sensitive = (el) => {
    try {
      if (!el || el.nodeType !== 1) return false;
      markPw(el);
      if (everPw.has(el)) return true;
      if ((el.id && pwIds.has('i:' + el.id)) || (el.name && pwIds.has('n:' + el.name))) return true;
      if (SECRET_AC.test(el.getAttribute('autocomplete') || '')) return true;
      return SECRET_TEXT.test(labelText(el));
    } catch { return true; }
  };
  const credential = (el) => {
    const t = (el.getAttribute('type') || '').toLowerCase();
    return sensitive(el) || t === 'email' || t === 'tel' || /(^|\s)(email|tel|username)(\s|$)/i.test(el.getAttribute('autocomplete') || '') || CRED_TEXT.test(labelText(el));
  };
  const isSignIn = (form) => {
    try {
      if (!form || form.tagName !== 'FORM') return false;
      const els = Array.from(form.querySelectorAll('input, textarea, select')).filter((e) => !['hidden', 'submit', 'button', 'image', 'reset', 'checkbox'].includes((e.getAttribute('type') || '').toLowerCase()));
      if (els.some(sensitive)) return true;
      if (els.length === 0) return /(sign|log)[ -]?in|anmeld|einlog|sso|oauth|auth|continue with|login/i.test(flat((form.getAttribute('action') || '') + ' ' + form.textContent + ' ' + Array.from(form.querySelectorAll('input[type=submit],input[type=button]')).map((b) => b.value).join(' ')));
      return els.every(credential);
    } catch { return false; }
  };
  const active = () => { try { return Boolean(navigator.userActivation && navigator.userActivation.isActive); } catch { return false; } };
  const allowed = (form, trusted) => mode === 'open' || (mode === 'login' && trusted && isSignIn(form));
  window.addEventListener('submit', (e) => {
    if (allowed(e.target, e.isTrusted)) return;
    state.blockedSubmits++; e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  try {
    const origSubmit = HTMLFormElement.prototype.submit;
    const origRequest = HTMLFormElement.prototype.requestSubmit;
    HTMLFormElement.prototype.submit = function () { if (allowed(this, active())) return origSubmit.call(this); state.blockedSubmits++; };
    HTMLFormElement.prototype.requestSubmit = function (...a) { if (allowed(this, active())) return origRequest.apply(this, a); state.blockedSubmits++; };
  } catch { /* ignore */ }
  const defHidden = (name, fn) => Object.defineProperty(state, name, { value: fn, enumerable: false });
  defHidden('setMode', (code) => { if (code === openCode) mode = 'open'; else if (code === loginCode) mode = 'login'; else if (code === lockedCode) mode = 'locked'; });
  defHidden('sensitive', sensitive);
  defHidden('credential', credential);
  window.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('button, a, input, [role=button]') : null;
    if (!el) return;
    const tag = el.tagName.toLowerCase();
    const type = el.getAttribute('type') || '';
    let label = '';
    if (!sensitive(el)) {
      // the value of an input is only a label on a button style input; never on a text or password box
      const btnInput = tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(type.toLowerCase());
      label = flat(el.getAttribute('aria-label') || (tag === 'input' ? '' : el.textContent) || (btnInput ? el.value : '')).slice(0, 60);
    }
    state.clicks.push({ tag, type: sensitive(el) ? '' : type, label });
  }, true);
  window.addEventListener('input', (e) => markPw(e.target), true);
  window.addEventListener('focusin', (e) => markPw(e.target), true);
  try {
    const mo = new MutationObserver((recs) => {
      for (const r of recs) {
        if (r.type === 'attributes') {
          if ((r.oldValue || '').toLowerCase() === 'password' && r.target.tagName === 'INPUT') { everPw.add(r.target); if (r.target.id) pwIds.add('i:' + r.target.id); if (r.target.name) pwIds.add('n:' + r.target.name); }
          markPw(r.target);
        }
        else r.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n); });
      }
    });
    mo.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true });
  } catch { /* ignore */ }
  // a toggle that flips type and back inside one task is caught by oldValue above; this catches the rest
  document.addEventListener('DOMContentLoaded', () => scan(document), true);
  setInterval(() => scan(document), 200);
};

export async function installInterlock(context) {
  await context.addInitScript(INTERLOCK, CODES);
  // a late observer that cannot run before the document exists is covered by the interval above
}

// Sends one code to our own object. __coGuard and its setMode are fixed in place before any page script runs, so a direct call
// reaches our function. The code is plain text, not an object, so no page setter or patched Object method can see it.
export const sendCode = (code) => { try { window.__coGuard.setMode(code); } catch { /* not there in this frame */ } };

/** Change the submit mode for every open frame now, and for every later page and navigation of this window. */
export async function setGuardMode(context, mode) {
  const code = CODES[mode];
  await context.addInitScript(sendCode, code);
  for (const p of context.pages()) for (const f of p.frames()) await f.evaluate(sendCode, code).catch(() => {});
}
export const lockSubmits = (context) => setGuardMode(context, 'locked');
export const allowSignInSubmits = (context) => setGuardMode(context, 'login');
/** Call once all filling has ended: the person's own click on Submit then works. */
export const releaseSubmits = (context) => setGuardMode(context, 'open');

export async function readGuardState(page) {
  const empty = { blockedSubmits: 0, clicks: [] };
  const frames = page.frames();
  const out = { blockedSubmits: 0, clicks: [] };
  for (const f of frames) {
    const s = await f.evaluate(() => (window.__coGuard ? { blockedSubmits: window.__coGuard.blockedSubmits, clicks: window.__coGuard.clicks } : null)).catch(() => null);
    if (s) { out.blockedSubmits += s.blockedSubmits; out.clicks.push(...s.clicks); }
  }
  return frames.length ? out : empty;
}
