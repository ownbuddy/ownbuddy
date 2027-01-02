// Usage meter for the Settings page (the Settings page imports usageSection and puts it in its usage slot).
// Exports: usageSection(ctx) -> Promise<safe HTML>. COUNTS ONLY from Claude Code's own transcripts: tokens and messages in the last
// 5 hours and 7 days. No message text is read into the page. The folder comes from ctx.usageRoot, which only the real server
// sets (to ~/.claude/projects). Without it nothing is read, so tests never touch real transcripts.
import { html } from '../html.mjs';
import { createUsageScanner } from '../data/claude-usage.mjs';
import { sayHere } from '../phone/words.mjs';

const CACHE_MS = 60 * 1000;
const WAIT_MS = 400;
const scanners = new Map(); // root -> { scanner, at, data }

// After waitMs the page does not wait any longer: the last numbers, or null when there are none yet. The count goes on
// behind the page (the first one reads every transcript of the last days and can take seconds).
export async function usageTotals(root, now = Date.now, waitMs = Infinity) {
  let s = scanners.get(root);
  if (!s) { s = { scanner: createUsageScanner({ root, now }), at: 0, data: null, counting: null }; scanners.set(root, s); }
  if (s.data && now() - s.at < CACHE_MS) return s.data;
  s.counting ??= s.scanner.compute().then((data) => { s.data = data; s.at = now(); return data; }).finally(() => { s.counting = null; });
  if (waitMs === Infinity) return s.counting;
  s.counting.catch(() => {}); // a failed count behind the page is tried again on the next view
  let timer;
  const enough = new Promise((ok) => { timer = setTimeout(() => ok(s.data), waitMs); });
  return Promise.race([s.counting, enough]).finally(() => clearTimeout(timer));
}

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} thousand` : String(n));

export async function usageSection(ctx) {
  if (typeof ctx?.usageRoot !== 'string' || ctx.usageRoot === '') {
    return html`<section class="section" id="usage"><h2>Claude usage</h2><p class="empty">The usage numbers are not available here.</p></section>`;
  }
  let t;
  try { t = await usageTotals(ctx.usageRoot, Date.now, ctx.usageWaitMs ?? WAIT_MS); } catch { t = undefined; }
  if (t === null) return html`<section class="section" id="usage"><h2>Claude usage</h2><p class="empty">Ownbuddy is still counting. Open this page again in a few seconds.</p></section>`;
  if (!t) return html`<section class="section" id="usage"><h2>Claude usage</h2><p class="empty">The usage numbers could not be read.</p></section>`;
  const card = (label, w) => html`<div class="stat-tile"><p class="eyebrow">${label}</p><p class="stat-value">${fmt(w.tokens)} tokens</p><p class="muted">${w.messages} ${w.messages === 1 ? 'message' : 'messages'}</p></div>`;
  return html`<section class="section" id="usage"><h2>Claude usage</h2>
    <p class="note">How much Claude Code you used on ${sayHere('this computer')}. These are counts only. No message text is read or shown.</p>
    <div class="usage-meter">${card('Last 5 hours', t.window5h)}${card('Last 7 days', t.window7d)}</div></section>`;
}
