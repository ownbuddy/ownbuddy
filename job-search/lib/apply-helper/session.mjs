// Adapted from the job-search web dashboard.
// One browser session for the form helper: fresh Chrome (never the founder's profile), the egress
// guard and the submit interlock installed before any page loads.
import { chromium } from '../hardened-chromium.mjs';
import { freshLaunchOptions } from '../../apply-scope.mjs';
import { installApplyEgressGuard, assertSafeApplyUrl, blockedApplyUrl, cleanUrl } from './url-guard.mjs';
import { installInterlock, readGuardState } from './guard.mjs';
import { dismissConsent, dropNewTabs, tryApplyTrigger, statusBlock } from './diagnose.mjs';
import { extractForm } from './extract.mjs';

const headlessWanted = (headed) => !headed || process.env.APPLY_HELPER_HEADLESS === '1';

async function launch(headed) {
  const headless = headlessWanted(headed);
  const base = { headless, args: ['--window-size=1280,940'] };
  if (!headless) {
    try { return await chromium.launch(freshLaunchOptions({ ...base, channel: 'chrome' })); } catch { /* fall back to the bundled browser */ }
  }
  return chromium.launch(freshLaunchOptions(base));
}

/** Open the page safely. Returns { browser, context, page, blocked: [urls], status }. */
export async function openSession(url, { headed = false } = {}) {
  const early = blockedApplyUrl(url);
  if (early) { const e = new Error(early.error); e.code = 'blocked-url'; throw e; }
  await assertSafeApplyUrl(url).catch(() => { const e = new Error('This application URL is not allowed'); e.code = 'blocked-url'; throw e; });
  const browser = await launch(headed);
  const blocked = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await installApplyEgressGuard(context, (u) => blocked.push(cleanUrl(u) || '(address not shown)'));
  await installInterlock(context);
  const page = await context.newPage();
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((err) => { if (/blockedbyclient/i.test(String(err))) return null; throw err; });
  const status = response ? statusBlock(response.status(), response.headers()) : null;
  return { browser, context, page, blocked, status };
}

const FORM_WAIT_MS = 10000;

/** Settle the page: consent banner, new-tab links, the employer's own Apply button; then read the form.
 *  first: nothing has been typed yet. Only then is a cookie banner closed or an Apply button pressed: later, on a review
 *  page, "Apply" sends the application. openForm: false after a sign-in, where one press can apply with a saved profile. */
export async function readPage(page, { first = true, openForm = first } = {}) {
  await page.waitForTimeout(600).catch(() => {});
  const notes = first ? await dismissConsent(page) : [];
  await dropNewTabs(page);
  let form = await extractForm(page);
  if (first && openForm) {
    // Many career sites draw the form, or the button that leads to it, a second or more after the page opened. Look again
    // until the form is there and has stopped growing. The Apply button is pressed once at most, and only when the page has
    // stopped changing: an "Apply" drawn a moment before its fields is the button that sends them.
    let until = Date.now() + FORM_WAIT_MS;
    const settled = until - FORM_WAIT_MS / 2; // a page that never stands still is not waited for longer
    const size = () => page.evaluate(() => document.body?.innerText.length ?? 0).catch(() => -1);
    let pressed = false;
    let seen = await size();
    let before = -1;
    while (Date.now() < until && (!form.fields.length || form.fields.length !== before)) {
      await page.waitForTimeout(700).catch(() => {});
      if (!notes.length && !form.fields.length) notes.push(...await dismissConsent(page)); // a banner can come late too
      await dropNewTabs(page);
      before = form.fields.length;
      form = await extractForm(page).catch(() => form); // the page may be moving to the form right now
      const was = seen;
      seen = await size();
      if (!form.fields.length && !pressed && ((seen > 0 && seen === was) || Date.now() > settled)) {
        pressed = await tryApplyTrigger(page);
        if (pressed) until = Date.now() + FORM_WAIT_MS; // the form behind it gets its own time
      }
    }
  }
  return { form, notes };
}

export { readGuardState };
