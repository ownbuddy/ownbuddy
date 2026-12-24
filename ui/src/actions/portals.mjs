// Actions for portals: change the filter lists of portals.yml, or one company's careers address.
// Both go through the confirmation page (before and after), then ui-write.mjs (lock, .bak copy, atomic write).
// An action is { validate(fields, ctx), plan(args, ctx) }. drafts: none here.
import { one } from '../http.mjs';
import { careerFile } from '../files.mjs';
import { stage } from './stage.mjs';
import { cleanText } from '../run/kinds/common.mjs';
import { TIERS as TIERS_NAMES } from '../run/kinds/portals.mjs';
import { readPortalFilters, readPortalCompanies } from '../data/portals-read.mjs';

const LABELS = { positive: 'Title words to keep', negative: 'Title words to skip', allow: 'Places to allow', block: 'Places to skip', alwaysAllow: 'Places always allowed', blockHard: 'Places never allowed' };
// Hosts of the usual public job boards. Any other address is allowed too, with a warning.
const KNOWN_BOARD = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|personio\.(de|com)|myworkdayjobs\.com|smartrecruiters\.com|workable\.com|recruitee\.com|teamtailor\.com|bamboohr\.com|join\.com|breezy\.hr|jobvite\.com|icims\.com|softgarden\.io|rippling\.com|pinpointhq\.com|oraclecloud\.com|successfactors\.(eu|com))$/i;
const MAX_ITEMS = 60;
const MAX_ITEM = 80;
const UNKNOWN_BOARD = 'Ownbuddy may not be able to read jobs from this address. It works best with the address of a public job board, for example on Greenhouse, Lever, Ashby, Personio, Workday or SmartRecruiters. After saving, press the check on the Portals page to see if it answers.';

// The https address a person typed, or null. It is only written, never opened.
function address(url) {
  if (url.length > 500 || /[\s"'\\]/.test(url)) return null;
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname && !u.username && !u.password ? url : null; } catch { return null; }
}

function newName(fields, ctx) {
  const name = cleanText(one(fields, 'name'));
  if (!name) return { error: 'The company name is missing.' };
  if ([...name].length > 80) return { error: `The company name has ${[...name].length} characters and the most is 80. Nothing was added. Go back to shorten it. You wrote: ${name}` };
  if (!/^[\p{L}\p{N} .&'][\p{L}\p{M}\p{N} .&'-]{0,79}$/u.test(name)) return { error: 'The company name may only have letters, digits, spaces and . & \' -' };
  if (readPortalCompanies(ctx.dataDir).some((c) => c.name.toLowerCase() === name.toLowerCase())) return { error: `${name} is already in your company list.` };
  return { name };
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// A textarea: one entry per line. Blank lines go, repeats go, each entry is cut clean.
function lines(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const t = cleanText(raw, MAX_ITEM + 1);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}

export const actions = {
  'portals-filters': {
    validate(fields, ctx) {
      const lists = {};
      for (const t of TIERS_NAMES) {
        if (!fields.has(t)) continue;
        const items = lines(one(fields, t));
        if (items.length > MAX_ITEMS) return { error: `${LABELS[t]}: at most ${MAX_ITEMS} entries.` };
        if (items.some((x) => x.length > MAX_ITEM)) return { error: `${LABELS[t]}: an entry is longer than ${MAX_ITEM} characters.` };
        lists[t] = items;
      }
      if (Object.keys(lists).length === 0) return { error: 'No list was sent.' };
      if (readPortalFilters(ctx.dataDir) === null) return { error: 'There is no job boards list yet.' };
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      return { args: { lists } };
    },
    plan(args, ctx) {
      const before = readPortalFilters(ctx.dataDir) ?? {};
      const changed = Object.keys(args.lists).filter((t) => !same(args.lists[t], before[t] ?? []));
      const rows = changed.map((t) => `${LABELS[t]}: ${(before[t] ?? []).join(', ') || 'none'}  →  ${args.lists[t].join(', ') || 'none'}`);
      const params = changed.length ? { input: stage(ctx, 'portals-lists.json', Object.fromEntries(changed.map((t) => [t, args.lists[t]]))) } : {};
      return {
        sentence: changed.length ? 'Change the filter lists of your job search.' : 'The filter lists are already like this.',
        rows: rows.length ? [...rows, 'Your notes and companies in the job boards list stay as they are. A copy of the old list is kept.'] : [],
        warning: null,
        steps: changed.length ? [{ kind: 'portalsFilters', params }] : [],
        dry: changed.length ? { kind: 'portalsFilters', params: { ...params, dryRun: true } } : null,
        nothing: changed.length === 0,
        snapshot: null,
        logArgs: { changed },
        undo: null,
      };
    },
  },
  'portals-set-url': {
    validate(fields, ctx) {
      const name = cleanText(one(fields, 'name'), 120);
      const url = one(fields, 'url').trim();
      if (!name) return { error: 'The company name is missing.' };
      if (!readPortalCompanies(ctx.dataDir).some((c) => c.name === name)) return { error: 'That company is not in your company list.' };
      if (!address(url)) return { error: 'The address must be a plain https address.' };
      return { args: { name, url } };
    },
    plan(args, ctx) {
      const before = readPortalCompanies(ctx.dataDir).find((c) => c.name === args.name);
      const params = { name: args.name, url: args.url };
      return {
        sentence: `Point ${args.name} at a new job board address.`,
        rows: [`${args.name}: ${before?.url || 'no address'}  →  ${args.url}`, 'The address is only written, never opened. A copy of the old job boards list is kept.'],
        warning: KNOWN_BOARD.test(new URL(args.url).hostname) ? null : UNKNOWN_BOARD,
        steps: [{ kind: 'portalsSetUrl', params }],
        dry: { kind: 'portalsSetUrl', params: { ...params, dryRun: true } },
        snapshot: null,
        logArgs: { name: args.name },
        undo: null,
      };
    },
  },
  'portals-start': {
    validate(fields, ctx) {
      if (careerFile(ctx.dataDir, 'portals.yml')) return { error: 'You already have a job boards list.' };
      return { args: {} };
    },
    plan() {
      return {
        sentence: 'Make your job boards list from your target roles and your place.',
        rows: ['A new list with well known companies and their public job boards. You can change the words, places and companies any time under More, Portals.'],
        warning: null,
        dryMessage: true,
        steps: [{ kind: 'portalsStart', params: {} }],
        dry: { kind: 'portalsStart', params: { dryRun: true } },
        snapshot: null,
        logArgs: {},
        undo: null,
      };
    },
  },
  'portals-add': {
    validate(fields, ctx) {
      const n = newName(fields, ctx);
      return n.error ? n : { args: { name: n.name } };
    },
    plan(args) {
      const params = { name: args.name };
      return {
        sentence: `Add ${args.name} to your company list.`,
        rows: ['Ownbuddy looks for its public job board (Greenhouse, Ashby, Lever and others). Only the board address is written. A copy of the old job boards list is kept.'],
        warning: null,
        dryMessage: true,
        askAddress: args.name, // no board found: no "Yes", the page asks for the careers page instead
        steps: [{ kind: 'portalsAdd', params }],
        dry: { kind: 'portalsAdd', params: { ...params, dryRun: true } },
        snapshot: null,
        logArgs: { name: args.name },
        undo: null,
      };
    },
  },
  'portals-add-url': {
    validate(fields, ctx) {
      const n = newName(fields, ctx);
      if (n.error) return n;
      const url = address(one(fields, 'url').trim());
      return url ? { args: { name: n.name, url } } : { error: 'The address must be a plain https address, starting with https.' };
    },
    plan(args) {
      const params = { name: args.name, url: args.url };
      const known = KNOWN_BOARD.test(new URL(args.url).hostname);
      return {
        sentence: `Add ${args.name} to your company list.`,
        rows: [`${args.name}: ${args.url}`, ...(known ? ['This is a job board Ownbuddy can read jobs from.'] : []), 'The address is only written, never opened. A copy of the old job boards list is kept.'],
        warning: known ? null : UNKNOWN_BOARD,
        steps: [{ kind: 'portalsAdd', params }],
        dry: { kind: 'portalsAdd', params: { ...params, dryRun: true } },
        snapshot: null,
        logArgs: { name: args.name },
        undo: null,
      };
    },
  },
};
export const drafts = {};
