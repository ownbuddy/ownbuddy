// Adapted from the job-search web dashboard.
// Egress guard for the form helper: every request, redirect hop and WebSocket is checked against the
// shared private-address rules. APPLY_HELPER_TEST_FILE=1 lets a test open local file:// fixtures only.
import { rejectPrivateOrInvalid, validateUrlSecurity } from '../../liveness-browser.mjs';

export const APPLY_URL_REQUIRED_MESSAGE = 'A valid application URL (https://...) is required';
export const APPLY_URL_BLOCKED_MESSAGE = 'This application URL is not allowed';

const fileOk = (url) => process.env.APPLY_HELPER_TEST_FILE === '1' && /^file:\/\//i.test(url);

export class UnsafeApplyUrlError extends Error {
  constructor() { super(APPLY_URL_BLOCKED_MESSAGE); this.name = 'UnsafeApplyUrlError'; this.status = 400; }
}
export const isUnsafeApplyUrlError = (e) => e instanceof UnsafeApplyUrlError || (e instanceof Error && e.name === 'UnsafeApplyUrlError');
export function isBlockedNavigation(err) {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /blockedbyclient|ERR_BLOCKED_BY_CLIENT/i.test(msg);
}

/** Literal-host check, no DNS. Returns null when the URL may proceed, else { error }. */
export function blockedApplyUrl(url) {
  const t = String(url ?? '').trim();
  if (fileOk(t)) return null;
  if (!/^https?:\/\//i.test(t)) return { error: APPLY_URL_REQUIRED_MESSAGE };
  if (rejectPrivateOrInvalid(t)) return { error: APPLY_URL_BLOCKED_MESSAGE };
  return null;
}

export async function assertSafeApplyUrl(url) {
  if (fileOk(url)) return;
  if (rejectPrivateOrInvalid(url)) throw new UnsafeApplyUrlError();
  try {
    await validateUrlSecurity(url);
  } catch (err) {
    if (err && typeof err === 'object' && err.livenessCode === 'dns_no_addresses') return;
    throw new UnsafeApplyUrlError();
  }
}

const httpUrlForGuard = (u) => u.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');

/** onBlocked(url) is called for every refused request, so the run can report it. */
export async function installApplyEgressGuard(context, onBlocked = () => {}) {
  const allowed = async (url) => {
    if (fileOk(url) || /^(about:|data:|blob:)/i.test(url)) return true;
    const u = httpUrlForGuard(url);
    if (rejectPrivateOrInvalid(u)) return false;
    try { await validateUrlSecurity(u); return true; } catch { return false; }
  };
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (!(await allowed(url))) { onBlocked(url); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, async (ws) => {
    if (!(await allowed(ws.url()))) { onBlocked(ws.url()); await ws.close({ code: 1008, reason: 'blocked' }); return; }
    ws.connectToServer();
  });
}

/** A page address as it may be written to a file or shown: no username, password, query or fragment. */
export function cleanUrl(u) {
  try {
    const x = new URL(String(u));
    x.username = ''; x.password = ''; x.search = ''; x.hash = '';
    return x.href;
  } catch { return ''; }
}
export function hostOf(u) {
  try { return new URL(String(u)).hostname.toLowerCase(); } catch { return ''; }
}

/** null when the page is on the expected host over a protected connection, else { host: <real host> }. */
export function hostMismatch(pageUrl, expectHost) {
  const real = hostOf(pageUrl);
  const want = String(expectHost ?? '').trim().toLowerCase();
  return real === want && !/^http:/i.test(String(pageUrl)) ? null : { host: real };
}
