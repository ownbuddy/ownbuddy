// ui-write command "portals-add": add one company to tracked_companies of portals.yml.
// Usage: portals-add --name <company> [--to <https address>] [--dry-run] --json
// With --to the person typed the careers page: it is written as it is, never opened or fetched.
// Finds the public job board (Greenhouse, Ashby, Lever and others; public JSON only, no sign-in) with discover-ats.
// Lock, .bak copy and atomic write. Only the board address is written, never opened by a browser.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { loadYaml } from '../yaml-document.mjs';
import { loadBlacklist } from '../../scan.mjs';
import { makeHttpCtx } from '../../providers/_http.mjs';
import {
  resolveCompany, partitionBlacklisted, dedupeAgainstPortals, renderPortalEntry,
  insertIntoTrackedCompanies, splicedCorrectly, flagSmallBoards,
} from '../../discover-ats.mjs';
import { flagValue } from '../cli-flags.mjs';
import { applyEdit } from './portals-filters.mjs';
import { cleanUrl } from './portals-set-url.mjs';

export function cleanName(raw) {
  return typeof raw === 'string' && /^[\p{L}\p{N} .&'][\p{L}\p{M}\p{N} .&'-]{0,79}$/u.test(raw.trim()) && raw.trim().length <= 80 ? raw.trim() : null;
}

const entriesOf = (text) => { try { const d = loadYaml(text); return Array.isArray(d?.tracked_companies) ? d.tracked_companies : []; } catch { return []; } };
const skip = (name, sentence) => ({ ok: true, changed: false, added: 0, skipped: 1, name, board: null, vendor: null, jobCount: null, smallBoard: false, sentence });

// Writes one company into tracked_companies (lock, .bak copy, atomic write).
function add(file, company) {
  return applyEdit(file, (text) => {
    const cur = entriesOf(text);
    if (dedupeAgainstPortals([company], cur).fresh.length === 0) return { text };
    const next = insertIntoTrackedCompanies(text, [renderPortalEntry(company)]);
    return splicedCorrectly(next, cur.length + 1) ? { text: next } : { error: 'portals.yml could not be changed safely, so it was left as it is' };
  }, false, 'tracked_companies');
}

export async function run(ctx) {
  const name = cleanName(flagValue(ctx.args ?? [], '--name'));
  if (!name) return { ok: false, error: 'The company name is missing or not valid (--name)' };
  const file = process.env.JOB_SEARCH_PORTALS || join(getJobSearchRoot(), 'portals.yml');
  if (!existsSync(file)) return { ok: false, error: 'portals.yml does not exist yet' };
  const existing = entriesOf(readFileSync(file, 'utf8'));
  if (dedupeAgainstPortals([{ name, careers_url: '' }], existing).fresh.length === 0) return skip(name, `${name} is already in your company list.`);

  const blacklist = loadBlacklist(process.env.JOB_SEARCH_BLACKLIST || join(getJobSearchRoot(), 'data', 'blacklist.md'));
  const blockedMsg = `${name} is on your do-not-apply list, so nothing will be added.`;
  if (partitionBlacklisted([{ name }], blacklist).allowed.length === 0) return skip(name, blockedMsg);

  const typed = flagValue(ctx.args ?? [], '--to');
  if (typed !== undefined && typed !== null) {
    const url = cleanUrl(typed);
    if (!url) return { ok: false, error: 'The address must be a plain https address' };
    const entry = { name, careers_url: url };
    if (partitionBlacklisted([entry], blacklist, (r) => [r.careers_url]).allowed.length === 0) return skip(name, blockedMsg);
    if (dedupeAgainstPortals([entry], existing).fresh.length === 0) return skip(name, `${name} or that address is already in your company list.`);
    const out = { ok: true, changed: false, added: 0, skipped: 0, name, board: url };
    if (ctx.dryRun) return { ...out, sentence: `${name} will be added with the careers page ${url}.` };
    const done = await add(file, entry);
    return done.ok === false ? done : done.changed ? { ...out, changed: true, added: 1, sentence: `Added ${name} to your company list with the careers page ${url}.` } : skip(name, `${name} is already in your company list.`);
  }

  // a time budget, so the check ends well before the 60 second limit of a write
  const late = new Promise((done) => { const t = setTimeout(() => done({ late: true }), ctx.budgetMs ?? 45000); t.unref?.(); });
  const found0 = await Promise.race([(ctx.resolve ?? resolveCompany)({ name }, { ctx: ctx.http ?? makeHttpCtx() }), late]);
  if (found0?.late) return { ...skip(name, `The job board check for ${name} took too long, so nothing was added.`), noBoard: true };
  const { resolved } = found0;
  if (!resolved) return { ...skip(name, `No public job board was found for ${name}, so it was not added.`), noBoard: true };
  if (partitionBlacklisted([resolved], blacklist, (r) => [r.careers_url]).allowed.length === 0) return skip(name, blockedMsg);
  if (dedupeAgainstPortals([resolved], existing).fresh.length === 0) return skip(name, `${name} is already in your company list.`);
  flagSmallBoards([resolved]);

  const out = { ok: true, changed: false, added: 0, skipped: 0, name, board: resolved.careers_url, vendor: resolved.vendor, jobCount: resolved.jobCount, smallBoard: !!resolved.smallBoard };
  const n = resolved.jobCount;
  const found = `${name} has a job board on ${resolved.vendor} with ${n} open job${n === 1 ? '' : 's'}: ${resolved.careers_url}.`;
  if (ctx.dryRun) return { ...out, sentence: `${found}${out.smallBoard ? ' Few jobs: check it is really their board.' : ''}` };

  const r = await add(file, resolved);
  if (!r.ok) return r;
  return r.changed ? { ...out, changed: true, added: 1, sentence: `Added ${name} to your company list with the job board ${resolved.careers_url}.` } : skip(name, `${name} is already in your company list.`);
}
