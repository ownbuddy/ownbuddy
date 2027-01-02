// Small hooks the app calls for the Getting ready checklist, kept out of app.mjs.
//   rememberClaudeRun: when a Claude run settles, store what it proved about sign-in (never throws).
//   clearSetupCheck: after a confirmed change, forget the 60 second setup check so a saved profile shows at once.
//   PAGE_ACTIONS: the two checklist actions work even when the Job hunt part is off.
import { join } from 'node:path';
import { recordClaudeRun } from './data/getting-ready-state.mjs';
import { recordCodexRun } from './data/codex-state.mjs';
import { recordCopilotRun } from './data/copilot-state.mjs';
import { recordOllamaRun } from './data/ollama-state.mjs';
import { createSetupReads } from './data/setup.mjs';
import { html, mapHtml } from './html.mjs';
import { FINISH } from './phone/draw.mjs';
import { gettingReadyCard } from './pages/getting-ready.mjs';
import { readCheckIns } from './data/cadence.mjs';
import { readTracker } from './data/tracker.mjs';

export const ALWAYS_ON_ACTIONS = new Set(['/career/do/modules-set', '/career/do/morning-set', '/career/do/alerts-set', '/career/do/job-set', '/career/do/backup-now', '/career/do/backup-weekly', '/career/do/backup-place', '/career/do/backup-show', '/career/do/restore-stop', '/career/do/backup-restore', '/career/do/backup-delete', '/career/do/kept-remove', '/career/do/kept-show', '/career/do/backup-recheck', '/career/do/check-run', '/career/do/look-set', '/career/do/look-notice-seen', '/career/do/claude-check', '/career/do/signin-start', '/career/do/signin-cancel', '/career/do/signin-retry', '/career/do/codex-signin-start', '/career/do/codex-signin-cancel', '/career/do/codex-check', '/career/do/copilot-signin-start', '/career/do/copilot-signin-cancel', '/career/do/copilot-sign-out', '/career/do/copilot-check', '/career/do/ai-set', '/career/do/ai-reset', '/career/do/ollama-look', '/career/do/ollama-check', '/career/do/setup-start', '/career/do/getting-ready-show', '/career/do/update-check', '/career/do/update-now', '/career/do/update-undo', '/career/do/update-later', '/career/do/update-skip', '/career/do/update-connect']);

// Pages and posts that work with Job hunt off: the fixed list, and the confirm page of a plan marked anyModule.
export function worksAlways(path, plans) {
  const id = /^\/career\/confirm\/([0-9a-f-]{1,64})$/.exec(path)?.[1];
  return ALWAYS_ON_ACTIONS.has(path) || path.startsWith('/career/do/mac-app-') || (id !== undefined && plans?.peek(id)?.anyModule === true);
}

export function rememberClaudeRun(dataDir, run, readFile = () => null, signIn = null) {
  try { recordClaudeRun(join(dataDir, 'ui-state'), run); } catch { /* bookkeeping only */ }
  recordCodexRun(dataDir, run); // the same for Codex; never throws
  if (run?.ai === 'copilot') recordCopilotRun(dataDir, run, signIn?.copilotProgram()); // and Copilot
  recordOllamaRun(dataDir, run, readFile); // and for Ollama
}

export function clearSetupCheck(rootDir, dataDir) {
  try { createSetupReads({ rootDir, dataDir }).clear(); } catch { /* the cache simply expires */ }
}

// Home counts check-ins the same way as Job hunt, so it reads the same script first.
export function withCheckIns(homePage) {
  return async (ctx) => homePage({ ...ctx, checkIns: await readCheckIns(ctx.scriptReads?.followupCadence, readTracker(ctx.dataDir)) });
}

// Home with the Getting ready card on top. If the card cannot be built, Home still opens without it.
export function withGettingReady(homePage) {
  return async (ctx) => {
    let page = await homePage(ctx);
    // A paired phone has no "new look" or "new version" notes: what they offer is done on the Mac.
    if (ctx.phone && page.under) page = { ...page, under: '', body: mapHtml(page.body, (s) => s.replace(page.under, () => '')) };
    if (ctx.query?.has?.('probe')) return page; // the launcher, not a person
    let card = '';
    try { card = await gettingReadyCard(ctx); } catch { card = ''; }
    if (!card) return page;
    // On a phone: one box instead of the list, under the title in both looks.
    if (ctx.phone) return { ...page, body: mapHtml(page.body, (s) => s.replace('</header>', () => `</header>${FINISH.__html}`)) };
    // A one line note ("new look", "new version") stays under the title, above the long card, so it is seen.
    const under = `</header>${page.under ?? ''}`;
    if (page.under && String(page.body.__html).includes(under)) return { ...page, body: mapHtml(page.body, (s) => s.replace(under, () => `${under}${card.__html}`)) };
    // The new look keeps the page's title on top: the card goes right under it.
    if (ctx.look === 'route' && String(page.body.__html).includes('</header>')) return { ...page, body: mapHtml(page.body, (s) => s.replace('</header>', () => `</header>${card.__html}`)) };
    return { ...page, body: html`${card}${page.body}` };
  };
}
