// Adapted from the job-search web dashboard.
import { safeClick } from "./guard.mjs";
                                                   
                                            
                                          

                           

// ─────────────────────────────────────────────────────────────────────────────
// Robust block/obstacle detection for the local Playwright form-interpreter.
// Through-line guard (from the robustness taxonomy): only ever ABORT when there
// is NO fillable form after settle — a captcha/cookie badge over a populated form
// is NOT a block. Abort-level categories require ≥2 independent signal classes.
// We never auto-solve a challenge; we hand the human a clear, actionable message.
// ─────────────────────────────────────────────────────────────────────────────

/** Cheapest + first check: the navigation Response status/headers. Returns a hard
 *  block for auth/forbidden/geo/rate-limit/server/not-found — before any DOM work. */
export function statusBlock(status                           , headers                        )                    {
  if (!status) return null;
  const cf = headers["cf-ray"] || headers["cf-mitigated"] || headers["cf-request-id"];
  if (status === 401 || status === 407) return { level: "block", code: "auth-required", message: "This page needs you to sign in first. Open it directly, log in, then paste the application-form URL here." };
  if (status === 451) return { level: "block", code: "geo-block", message: "This page is blocked for legal/region reasons. We can't open the form here." };
  if (status === 403) return { level: "block", code: cf ? "bot-block" : "forbidden", message: cf ? "This page is behind a bot check. Open it directly in your browser, then paste the URL back here." : "This page returned “403 access denied”. Open it directly in your browser to check." };
  if (status === 429) return { level: "block", code: "rate-limited", message: "The site is rate-limiting requests right now. Wait a minute, then try again or open it directly." };
  if (status >= 500) return { level: "block", code: "server-error", message: `The site returned an error (status ${status}). Try again shortly, or open it directly.` };
  if (status === 404 || status === 410) return { level: "block", code: "not-found", message: "This posting is gone (404). It's likely closed, or the link is wrong." };
  return null;
}

const CONSENT_ROOTS =
  '#onetrust-banner-sdk, #CybotCookiebotDialog, #truste-consent-track, .qc-cmp2-container, #usercentrics-root, [id*="cookie" i][class*="banner" i], [class*="cookie-consent" i], :is(dialog[open], [role="dialog"], [role="alertdialog"], [role="region"], section, aside)[aria-label*="cookie" i]';
const DECLINE_BUTTONS = ["#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyButtonDecline", "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll"];
const CONSENT_BUTTONS = [
  "#onetrust-accept-btn-handler",
  "#onetrust-button-accept-all",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#CybotCookiebotDialogBodyButtonAccept",
  '.qc-cmp2-button[mode="primary"]',
  "#truste-consent-button",
];

// The whole label must be a cookie choice: "Decline offer" or "Accept and submit application" is never one.
const DECLINE = /^(((decline|reject|refuse|deny)( all)?( (the )?(optional|non-?essential|non-?necessary|unnecessary|additional))?( cookies)?)|((use |accept |allow )?only (strictly )?(necessary|essential)( cookies)?)|((use )?(strictly )?(necessary|essential) (cookies )?only)|(alle )?(cookies )?ablehnen|nur notwendige( cookies)?( akzeptieren)?)$/i;
const ACCEPT = /^((accept|allow|agree to)( all)?( cookies)?|agree|i agree|got it|ok(ay)?|(alle )?(cookies )?akzeptieren)$/i;

/** Close a cookie banner that covers the form: the optional cookies are declined where the banner offers it.
 *  Only buttons inside the banner count, and every click goes through safeClick. */
export async function dismissConsent(page) {
  const done = (message) => [{ level: 'info', code: 'consent-dismissed', message }];
  const press = async (locator) => {
    const n = Math.min(await locator.count().catch(() => 0), 6);
    for (let i = 0; i < n; i += 1) {
      const b = locator.nth(i);
      if (!(await b.isVisible().catch(() => false))) continue;
      if ((await safeClick(b, { timeout: 2000 }).catch(() => ({ clicked: false }))).clicked) return true;
    }
    return false;
  };
  try {
    const roots = page.locator(CONSENT_ROOTS);
    const n = Math.min(await roots.count().catch(() => 0), 6);
    for (let i = 0; i < n; i += 1) {
      const root = roots.nth(i);
      if (!(await root.isVisible().catch(() => false))) continue;
      if (await press(root.locator(DECLINE_BUTTONS.join(', '))) || await press(root.getByRole('button', { name: DECLINE }))) return done('Declined the optional cookies to reach the form.');
      if (await press(root.locator(CONSENT_BUTTONS.join(', ')))) return done('Dismissed a cookie banner to reach the form.');
      if (await press(root.getByRole('button', { name: ACCEPT }))) return done('Dismissed a cookie banner to reach the form.');
    }
  } catch {
    /* never let consent handling break the open */
  }
  return [];
}

/** Force same-tab navigation: many "Apply" links are <a target="_blank"> (e.g.
 *  openai.com → jobs.ashbyhq.com/…/application). Without this, clicking Apply
 *  opens a NEW tab we don't follow and the loop never reaches the form. We strip
 *  target=_blank in every frame so any click/navigation stays in OUR page. */
export async function dropNewTabs(page      )                {
  for (const fr of page.frames()) {
    await fr
      .evaluate(() => {
        document.querySelectorAll('a[target="_blank"], a[target="_new"], form[target]').forEach((el) => el.removeAttribute("target"));
        // also neutralise window.open so JS "apply" handlers navigate in-tab
        try {
          (window                                                      ).open = (u         ) => {
            if (u) location.href = u;
            return null;
          };
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
  }
}

const ATS_HOST = /(^|\.)(ashbyhq\.com|greenhouse\.io|lever\.co|smartrecruiters\.com|workable\.com|recruitee\.com|bamboohr\.com|jobvite\.com|teamtailor\.com|myworkdayjobs\.com|personio\.(de|com)|join\.com)$/i;
const APPLY_PATH = /\/(apply|application|applications|bewerben|bewerbung)(\/|$)/i;

/** The address of a link that leads to an application form, or null. kind "apply": the form of this very job. kind "ats": a page on an
 *  application system. kind "other": an apply page of this site that names no job. A link to the form of another job gives null. The "powered by" link in the footer (the vendor's own website) is never one. */
export function applyLinkKind(href, pageUrl) {
  let u;
  let here;
  try { u = new URL(href, pageUrl); here = new URL(pageUrl); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || /submit/i.test(u.pathname)) return null;
  if (u.protocol === 'http:' && here.protocol === 'https:') return null; // answers never go over an open connection
  if (u.origin === here.origin && u.pathname === here.pathname) return null; // only a jump on this page
  const ats = ATS_HOST.test(u.hostname);
  const vendorSite = ats && (/^www\./i.test(u.hostname) || u.hostname.split('.').length === 2) && !APPLY_PATH.test(u.pathname);
  if (vendorSite || /powered-?by/i.test(u.search)) return null;
  // The same site: this host, one below it, or the one above it (careers.example.com and www.example.com). Never only a shared ending.
  const bare = (h) => h.replace(/^www\./, '');
  const [to, from] = [bare(u.hostname), bare(here.hostname)];
  const sameSite = to === from || to.endsWith(`.${from}`) || from.endsWith(`.${to}`);
  if (APPLY_PATH.test(u.pathname) && (ats || sameSite)) {
    const path = here.pathname.replace(/\/+$/, '');
    const last = path.split('/').pop();
    const idOf = (x) => x.match(/\d{3,}|[0-9a-f]{8}-[0-9a-f-]{27}/gi) ?? [];
    const to = `${u.pathname}${u.search}`;
    const thisJob = (path && u.pathname.startsWith(`${path}/`)) || (last.length > 3 && to.includes(last)) || idOf(path).some((id) => idOf(to).includes(id));
    if (thisJob || (ats && u.hostname !== here.hostname)) return { kind: 'apply', href: u.href };
    return !idOf(to).length && /\/(apply|bewerben)\/?$/i.test(u.pathname) ? { kind: 'other', href: u.href } : null;
  }
  return ats && u.hostname !== here.hostname && u.pathname.split('/').filter(Boolean).length >= 2 ? { kind: 'ats', href: u.href } : null;
}

const APPLY_NAME = /\b(apply|start application|begin application|bewerben|bewerbung starten)\b/i;

/** SPA / apply-behind-a-button: if no form yet, open the employer's own Apply link or button
 *  (NEVER a submit) to reveal the form. Returns true if it acted. Order: the apply link of this job, then the
 *  visible Apply button or link, then the job on an application system, then a general apply page. Hidden links do not count. */
export async function tryApplyTrigger(page) {
  let tried = false; // a click that ran out of time may still have reached the page, so the caller must not press again
  try {
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.filter((x) => x.getClientRects().length > 0).map((x) => x.getAttribute('href'))).catch(() => []);
    const links = hrefs.map((h) => applyLinkKind(h, page.url())).filter(Boolean);
    const open = async (link) => { await page.goto(link.href, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {}); return true; };
    const direct = links.find((l) => l.kind === 'apply');
    if (direct) return await open(direct);
    const all = page.getByRole('button', { name: APPLY_NAME }).or(page.getByRole('link', { name: APPLY_NAME }));
    const count = Math.min(await all.count().catch(() => 0), 8);
    for (let i = 0; i < count; i += 1) {
      const t = all.nth(i);
      if (!(await t.isVisible().catch(() => false)) || !(await t.isEnabled().catch(() => false))) continue;
      const label = (await t.innerText().catch(() => '')).toLowerCase();
      if (/submit|applied|withdraw|filter/.test(label)) continue;
      const r = await safeClick(t, { timeout: 3000 }).catch(() => { tried = true; return { clicked: false }; });
      if (r.clicked) return true;
    }
    const board = links.find((l) => l.kind === 'ats') ?? links.find((l) => l.kind === 'other');
    if (board) return await open(board);
  } catch {
    /* ignore */
  }
  return tried;
}

/** When extraction yields 0 fields, classify WHY so we abort with the RIGHT
 *  message (bot-challenge vs login wall vs closed posting vs unsupported). */
export async function classifyEmpty(page      , url        )                      {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  const sig = await page
    .evaluate(() => {
      const t = (document.title || "").toLowerCase();
      const body = (document.body?.innerText || "").toLowerCase().slice(0, 6000);
      const hasPassword = !!document.querySelector('input[type="password"]');
      const challengeDom = !!document.querySelector(
        '#challenge-running, #challenge-form, .cf-browser-verification, iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, #px-captcha, [class*="datadome" i], #cf-please-wait',
      );
      return { t, body, hasPassword, challengeDom };
    })
    .catch(() => ({ t: "", body: "", hasPassword: false, challengeDom: false }));

  const u = url.toLowerCase();
  const challTitle = /just a moment|checking your browser|one moment please|verifying you|attention required/.test(sig.t);
  const challUrl = /__cf_chl|challenges\.cloudflare\.com|\/cdn-cgi\/|datadome|px-captcha/.test(u);
  const challText = /(verify (you|that you)|are you human|not a robot|human verification|checking your browser|enable javascript and cookies)/.test(sig.body);
  if ([challTitle, challUrl, sig.challengeDom, challText].filter(Boolean).length >= 2) {
    return { level: "block", code: "bot-challenge", message: "This page is asking you to verify you're human before showing the form. Open it directly in your browser, complete the check, then paste the URL back here." };
  }
  if (sig.hasPassword || /\/(login|sign-?in|register|sign-?up|auth|account|mfa|2fa)(\/|$|\?)/.test(u)) {
    return { level: "block", code: "login-wall", message: "This page wants you to sign in or create an account first. Open it directly, log in, then paste the actual application-form URL here." };
  }
  if (/no longer accepting|position has been filled|posting is closed|no longer available|this (job|position|posting) (is |has )?(closed|expired|been filled)/.test(sig.body) || /not found|no longer|removed|closed/.test(sig.t)) {
    return { level: "block", code: "expired", message: "This job posting is closed or expired — it's no longer accepting applications." };
  }
  if (/myworkdayjobs\.com$/i.test(host)) {
    return { level: "block", code: "workday", message: "Workday forms aren't supported for in-app fill yet (multi-step, account-gated). Open the posting and apply there directly." };
  }
  if (/^(jobs|careers|empleos|empregos|all jobs|open (positions|roles)|search jobs|current openings)/i.test(sig.t) || /\/(jobs|careers|search|positions)\/?(\?|$)/.test(u)) {
    return { level: "block", code: "listing-page", message: "This looks like the careers listing, not a single application — the posting may have moved or closed. Open the specific job and paste its “Apply” URL." };
  }
  return { level: "block", code: "no-form", message: "Couldn't find a fillable form on this page. If it's a job description, open its “Apply” form and paste that URL." };
}

/** An INTERACTIVE captcha (a checkbox/widget the user must click) present on the
 *  form → warn. We deliberately IGNORE invisible reCAPTCHA v3 (the .grecaptcha-
 *  badge that's on nearly every ATS form and needs NO user action) so the warning
 *  isn't constant noise. */
export async function captchaWarning(page      )                             {
  const interactive = await page
    .evaluate(() => {
      const vis = (el                ) => {
        if (!el) return false;
        const r = (el               ).getBoundingClientRect();
        return (el               ).offsetParent !== null && r.width > 40 && r.height > 20;
      };
      const some = (sel        ) => Array.from(document.querySelectorAll(sel)).some(vis);
      // v2 checkbox (anchor iframe / visible widget), hCaptcha checkbox, Turnstile widget.
      // NOT .grecaptcha-badge (invisible v3) and NOT the bare bframe.
      return (
        some('iframe[src*="recaptcha/api2/anchor"]') ||
        some('.g-recaptcha[data-size="normal"]') ||
        some('iframe[src*="hcaptcha.com"][src*="frame=checkbox"], .h-captcha iframe') ||
        some('.cf-turnstile')
      );
    })
    .catch(() => false);
  return interactive ? { level: "warn", code: "captcha-present", message: "This form has a captcha you'll need to tick — do it yourself on the real form at the end." } : null;
}

/** Conservatively detect a multi-STEP form (we only read/fill page 1) so we can
 *  set the user's expectation that they'll continue on the real form. Fires only
 *  on a "Step 1 of N" indicator, or a visible Next/Continue with NO Submit. */
export async function multiStepInfo(page      )                             {
  const ms = await page
    .evaluate(() => {
      const txt = (document.body?.innerText || "").toLowerCase();
      const stepText = /\b(step|page|stage)\s*\d+\s*(of|\/)\s*\d+/.test(txt);
      const vis = (el         ) => (el               ).offsetParent !== null;
      const btns = Array.from(document.querySelectorAll("button, a, [role=button]"));
      const label = (b         ) => (b.textContent || "").replace(/\s+/g, " ").trim();
      const hasNext = btns.some((b) => vis(b) && /^(next|continue|save (and|&) continue|next step|continue to)\b/i.test(label(b)));
      const hasSubmit = btns.some((b) => vis(b) && /^(submit application|submit|send application|apply now)\b/i.test(label(b)));
      return (stepText || hasNext) && !hasSubmit;
    })
    .catch(() => false);
  return ms ? { level: "info", code: "multi-step", message: "This form has more than one step — after this page, you'll continue on the real form." } : null;
}

/** READ THE REAL FORM BACK after filling: did every answer land? required fields
 *  still empty? any validation error visible? — the self-verification a blind
 *  selector script can't do. Returns warnings to show BEFORE the human submits. */
export async function verifyFill(frame       , fields              , answers                        )                        {
  const meta = fields.map((f) => ({ id: f.id, label: f.label || "this field", type: f.type, required: !!f.required, combobox: !!f.combobox }));
                                                                                  
  const res = await frame
    .evaluate(
      ({ meta, answers })    => {
        const norm = (s                           ) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
        const mismatches           = [];
        const requiredEmpty           = [];
        for (const f of meta) {
          const intended = answers[f.id];
          const el = document.querySelector(`[data-co-field="${f.id}"]`)                      ;
          if (!el) continue;
          if (f.type === "file") {
            // confirm a file actually landed on the input (the CV attach can fail
            // silently on a custom dropzone). Only warn if the field is required.
            const filesEl = el                    ;
            const has = !!(filesEl.files && filesEl.files.length > 0);
            if (f.required && !has) requiredEmpty.push(f.label);
            continue;
          }
          let actual = "";
          if (f.type === "checkbox") {
            actual = (el                    ).checked ? "true" : "";
          } else if (f.type === "radio") {
            const grp = Array.from(document.querySelectorAll(`[data-co-field="${f.id}"]`))                      ;
            actual = grp.some((r) => r.checked) ? "checked" : "";
          } else if (f.combobox) {
            // react-select keeps the chosen value in a sibling .select__single-value
            // (the tagged input stays empty). Read leniently: only conclude "empty"
            // when a placeholder is visibly shown — otherwise assume OK (never a
            // false "didn't land" warning).
            const shell = el.closest('[class*="select-shell" i], [class*="select__container" i], [class*="select__control" i], [class*="value-container" i]') || el.parentElement?.parentElement || el.parentElement;
            const sv = shell?.querySelector('.select__single-value, [class*="single-value" i], [class*="singleValue" i], [class*="multi-value" i]');
            const ph = shell?.querySelector('.select__placeholder, [class*="placeholder" i]');
            const svText = (sv?.textContent || "").trim();
            if (svText) actual = svText; // a value is shown
            else if (ph && (ph               ).offsetParent !== null) actual = ""; // placeholder visible → empty
            else actual = intended || "ok"; // can't read reliably → don't flag
          } else {
            actual = (el                    ).value || "";
          }
          if (intended && intended.trim() && !norm(actual)) mismatches.push(f.label);
          else if (f.required && !norm(actual) && !(intended && intended.trim())) requiredEmpty.push(f.label);
        }
        const errSel = '[aria-invalid="true"], [role="alert"], [class*="error" i]:not([class*="clear" i]):not([class*="error-free" i])';
        const valErrors           = [];
        for (const e of Array.from(document.querySelectorAll(errSel))                 ) {
          const txt = (e.textContent || "").replace(/\s+/g, " ").trim();
          if (txt && txt.length > 2 && txt.length < 160 && e.offsetParent !== null) valErrors.push(txt);
        }
        return { mismatches, requiredEmpty, valErrors: Array.from(new Set(valErrors)).slice(0, 5) };
      },
      { meta, answers },
    )
    .catch(() => ({ mismatches: [], requiredEmpty: [], valErrors: [] })     );

  const out               = [];
  if (res.mismatches.length) out.push({ level: "warn", code: "fill-mismatch", message: `These answers didn't seem to land on the real form — check them: ${res.mismatches.slice(0, 4).join(", ")}${res.mismatches.length > 4 ? "…" : ""}.` });
  if (res.requiredEmpty.length) out.push({ level: "warn", code: "required-empty", message: `Required and still empty — you'll need to fill ${res.requiredEmpty.length > 1 ? "these" : "this"}: ${res.requiredEmpty.slice(0, 4).join(", ")}${res.requiredEmpty.length > 4 ? "…" : ""}.` });
  for (const v of res.valErrors) out.push({ level: "warn", code: "validation", message: `The form flagged: “${v}”.` });
  return out;
}
