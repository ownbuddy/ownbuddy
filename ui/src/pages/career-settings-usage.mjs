// Usage meter for the Settings page (the Settings page imports usageSection and puts it in its usage slot).
// Exports: usageSection(ctx) -> Promise<safe HTML>. COUNTS ONLY from Claude Code's own transcripts: tokens and messages in the last
// 5 hours and 7 days. No message text is read into the page. The folder comes from ctx.usageRoot, which only the real server
// sets (to ~/.claude/projects). Without it nothing is read, so tests never touch real transcripts.
import { html } from '../html.mjs';
import { createUsageScanner } from '../data/claude-usage.mjs';

const CACHE_MS = 60 * 1000;
const scanners = new Map(); // root -> { scanner, at, data }

export async function usageTotals(root, now = Date.now) {
  let s = scanners.get(root);
  if (!s) { s = { scanner: createUsageScanner({ root, now }), at: 0, data: null }; scanners.set(root, s); }
  if (!s.data || now() - s.at >= CACHE_MS) { s.data = await s.scanner.compute(); s.at = now(); }
  return s.data;
}

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} thousand` : String(n));

export async function usageSection(ctx) {
  if (typeof ctx?.usageRoot !== 'string' || ctx.usageRoot === '') {
    return html`<section class="section" id="usage"><h2>Claude usage</h2><p class="empty">The usage numbers are not available here.</p></section>`;
  }
  let t;
  try { t = await usageTotals(ctx.usageRoot); } catch { t = null; }
  if (!t) return html`<section class="section" id="usage"><h2>Claude usage</h2><p class="empty">The usage numbers could not be read.</p></section>`;
  const card = (label, w) => html`<div class="stat-tile"><p class="eyebrow">${label}</p><p class="stat-value">${fmt(w.tokens)} tokens</p><p class="muted">${w.messages} ${w.messages === 1 ? 'message' : 'messages'}</p></div>`;
  return html`<section class="section" id="usage"><h2>Claude usage</h2>
    <p class="note">How much Claude Code you used on this Mac. These are counts only. No message text is read or shown.</p>
    <div class="usage-meter">${card('Last 5 hours', t.window5h)}${card('Last 7 days', t.window7d)}</div></section>`;
}
