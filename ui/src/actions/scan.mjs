// Actions for finding jobs: add found roles to the Inbox (one or all), and the scheduled scans (create, edit, pause, resume, delete).
// Starting a scan or a search is the run-start action (kinds scan-free, scan-companies and ai-search); Run now is run-start with kind scheduled-run.
// An action is { validate(fields, ctx), plan(args, ctx) }. drafts: none here.
import { join } from 'node:path';
import { one } from '../http.mjs';
import { stage } from './stage.mjs';
import { cleanText } from '../run/kinds.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { readRunResults, knownKeys } from '../data/scan-data.mjs';
import { freshMatches } from '../data/fresh-matches.mjs';
import { DEFAULT_FILTERS, parseExplorePatch, offerKey } from '../data/explore.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNITS = ['minutes', 'hours', 'days'];
const MAX_ADD = 200;

function staged(ctx, { kind, body, sentence, rows, warning = null, logArgs }) {
  const input = stage(ctx, 'scan-input.json', JSON.stringify(body));
  return {
    sentence, rows, warning,
    steps: [{ kind, params: { input } }],
    dry: { kind, params: { input, dryRun: true } },
    snapshot: null, logArgs, undo: null,
  };
}

// ---- add found roles to the Inbox ----
const roleText = (o) => `${o.company}, ${o.title}${o.location ? `, ${o.location}` : ''}`;

function pickOffers(fields, ctx) {
  const runId = one(fields, 'runId');
  if (!RUN_ID_RE.test(runId)) return { error: 'That scan is not known.' };
  const res = readRunResults(join(ctx.dataDir, 'ui-state'), runId);
  if (!res) return { error: 'The results of that scan could not be read.' };
  const run = ctx.runs?.get(runId);
  if (run && !['scan-free', 'scan-companies', 'ai-search'].includes(run.kind)) return { error: 'That run did not find roles.' };
  const all = Boolean(fields.get('all')) && !one(fields, 'one');
  const single = one(fields, 'one'); // the Add button of one row beats the ticked boxes
  const wanted = new Set((single ? [single] : fields.getAll('url')).map((u) => offerKey(u)));
  if (!all && wanted.size === 0) return { error: 'Choose at least one role to add.' };
  const known = knownKeys(ctx.dataDir);
  const offers = res.offers.filter((o) => (all || wanted.has(offerKey(o.url))) && !known.has(offerKey(o.url)));
  if (offers.length === 0) return { error: 'Nothing to add: those roles are already in your Inbox or your tracker.' };
  if (offers.length > MAX_ADD) return { error: `At most ${MAX_ADD} roles can be added at once. Choose fewer.` };
  return { runId, offers, ai: res.kind === 'ai-search' };
}

// A fresh match from the scan history (no run needed): the role must be one the history lists as fresh. The career script
// checks it against scan-history.tsv again before it writes.
function pickHistoryOffer(fields, ctx) {
  const url = one(fields, 'one');
  if (!url) return { error: 'Choose a role to add.' };
  const key = offerKey(url);
  if (knownKeys(ctx.dataDir).has(key)) return { error: 'Nothing to add: that role is already in your Inbox or your tracker.' };
  const found = freshMatches(ctx.dataDir, { days: 30, limit: 1000 }).offers.find((o) => offerKey(o.url) === key);
  if (!found) return { error: 'That role is not a fresh match in the scan history.' };
  return { offers: [found] };
}

// ---- scheduled scan fields ----
function filterFields(fields) {
  const raw = {};
  for (const k of ['positive', 'negative', 'allow', 'block', 'blockHard', 'alwaysAllow', 'since', 'limit']) {
    const v = one(fields, k);
    if (v !== '') raw[k] = k === 'since' || k === 'limit' ? v : fields.getAll(k).join('\n');
  }
  const ats = fields.getAll('ats');
  if (ats.length) raw.ats = ats;
  return parseExplorePatch(raw, DEFAULT_FILTERS);
}

function scheduleFields(fields, { partial }) {
  const body = {};
  const name = cleanText(one(fields, 'name'), 80);
  if (name) body.name = name;
  else if (!partial) return { error: 'Give the scan a name.' };
  const unit = one(fields, 'unit');
  if (unit !== '' && !UNITS.includes(unit)) return { error: 'The unit must be minutes, hours or days.' };
  if (unit) body.unit = unit;
  const every = one(fields, 'every');
  if (every !== '') {
    const n = Number(every);
    if (!Number.isInteger(n) || n < 1 || n > 10000) return { error: 'Every must be a whole number from 1 to 10000.' };
    if ((unit || body.unit) === 'minutes' && n < 15) return { error: 'Minutes must be 15 or more.' };
    body.every = n;
  }
  const tz = cleanText(one(fields, 'timezone'), 80);
  if (tz) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(); } catch { return { error: 'That time zone is not known.' }; }
    body.timezone = tz;
  }
  body.filters = filterFields(fields);
  return { body };
}

const statusAction = (status, sentence, warning) => ({
  validate(fields) {
    const id = one(fields, 'id');
    return UUID.test(id) ? { args: { id, name: cleanText(one(fields, 'name'), 80) } } : { error: 'That scheduled scan is not known.' };
  },
  plan({ id, name }, ctx) {
    return staged(ctx, {
      kind: 'scheduledUpdate', body: { id, status },
      sentence: `${sentence}${name ? `: ${name}` : ''}.`,
      rows: [name ? `Scan: ${name}` : `Scan ${id}`, status === 'active' ? 'It will run at its times only if the schedule is installed on this computer.' : 'It will not run until you resume it.'],
      warning, logArgs: { id, status },
    });
  },
});

export const actions = {
  'scan-inbox-add': {
    validate(fields, ctx) {
      if (one(fields, 'source') === 'history') {
        const h = pickHistoryOffer(fields, ctx);
        return h.error ? h : { args: { history: true, offers: h.offers.map((o) => ({ url: o.url, company: o.company, title: o.title, location: o.location })), ai: false } };
      }
      const p = pickOffers(fields, ctx);
      if (p.error) return p;
      return { args: { runId: p.runId, offers: p.offers.map((o) => ({ url: o.url, company: o.company, title: o.title, location: o.location })), ai: p.ai } };
    },
    plan({ offers, ai, history }, ctx) {
      return staged(ctx, {
        kind: 'inboxAdd', body: { offers, ...(history ? { source: 'scan-history' } : {}) },
        sentence: `Add ${offers.length} ${offers.length === 1 ? 'role' : 'roles'} to your Inbox.`,
        rows: [...offers.slice(0, 10).map(roleText), ...(offers.length > 10 ? [`and ${offers.length - 10} more`] : [])],
        warning: ai ? 'These roles were found by an AI search and are not verified. Check each posting is still open before you apply.' : null,
        logArgs: { count: offers.length },
      });
    },
  },
  'scheduled-create': {
    validate(fields) {
      const r = scheduleFields(fields, { partial: false });
      return r.error ? r : { args: { body: { engine: 'full', ...r.body } } };
    },
    plan({ body }, ctx) {
      return staged(ctx, {
        kind: 'scheduledCreate', body,
        sentence: `Create the scheduled scan ${body.name}. It starts paused.`,
        rows: [`Every ${body.every ?? 1} ${body.unit ?? 'hours'}`, `Looks back ${body.filters.sinceDays} days on ${body.filters.ats.join(', ')}`, 'Nothing runs until you resume it and install the schedule on this computer.'],
        logArgs: { name: body.name },
      });
    },
  },
  'scheduled-edit': {
    validate(fields) {
      const id = one(fields, 'id');
      if (!UUID.test(id)) return { error: 'That scheduled scan is not known.' };
      const r = scheduleFields(fields, { partial: false });
      return r.error ? r : { args: { body: { id, ...r.body } } };
    },
    plan({ body }, ctx) {
      return staged(ctx, {
        kind: 'scheduledUpdate', body,
        sentence: `Change the scheduled scan ${body.name}.`,
        rows: [`Every ${body.every ?? 1} ${body.unit ?? 'hours'}`, `Looks back ${body.filters.sinceDays} days on ${body.filters.ats.join(', ')}`],
        logArgs: { id: body.id },
      });
    },
  },
  'scheduled-pause': statusAction('paused', 'Pause the scheduled scan', null),
  'scheduled-resume': statusAction('active', 'Resume the scheduled scan', 'When the schedule is installed, this scan will contact public job boards and add new roles to your Inbox by itself.'),
  'scheduled-delete': {
    validate(fields) {
      const id = one(fields, 'id');
      return UUID.test(id) ? { args: { id, name: cleanText(one(fields, 'name'), 80) } } : { error: 'That scheduled scan is not known.' };
    },
    plan({ id, name }, ctx) {
      return staged(ctx, {
        kind: 'scheduledDelete', body: { id },
        sentence: `Delete the scheduled scan${name ? ` ${name}` : ''}.`,
        rows: [name ? `Scan: ${name}` : `Scan ${id}`, 'Roles it already added to your Inbox stay there.'],
        warning: 'The scan is removed. This cannot be undone here.',
        logArgs: { id },
      });
    },
  },
};
export const drafts = {};
