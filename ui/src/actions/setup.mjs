// Actions for setup: save the CV, the profile fields, the personalization sections, a remembered fact and the follow-up settings.
// An action is { validate(fields, ctx), plan(args, ctx) }. The founder's text is staged as a file in the state folder at plan time
// (UI bookkeeping only); the confirmed step pipes that file to the change script, which writes the real file with a .bak copy.
// The text is never put in the action log, only its length.
// drafts: POST /career/draft/<name> handlers (none here).
import { RISKY_RULE, hasRule } from '../run/run-kinds/search-advice.mjs';
import { runScriptSync } from '../run/exec.mjs';
import { jobSearchDirOf } from '../run/scripts.mjs';
import { one } from '../http.mjs';
import { stage } from './stage.mjs';
import { cleanText } from '../run/kinds.mjs';
import { careerFile } from '../files.mjs';
import { CADENCE_KEYS } from '../data/setup-keys.mjs';
import { lineDiff } from '../data/line-diff.mjs';
import { sens } from '../html.mjs';
import { payNumber } from '../data/pay-range.mjs';
import { validateApplyFields, APPLY_LABELS } from './profile-fields.mjs';

const MAX_CV = 400 * 1024;
const MAX_RULES = 100 * 1024;
const MAX_DIFF_ROWS = 40;

const lines = (t) => (t ? t.split('\n').length : 0);

// One plan for one setup change: the kind, its staged input and the sentence and rows the confirm page shows.
function setupPlan(ctx, { kind, file, text, sentence, rows, logArgs, warning = null }) {
  const input = stage(ctx, file, text);
  return {
    sentence,
    rows,
    warning,
    steps: [{ kind, params: { input } }],
    dry: { kind, params: { input, dryRun: true } },
    snapshot: null,
    logArgs,
    undo: null,
  };
}

const oneLine = (fields, name, max) => cleanText(one(fields, name), max);
const lineList = (raw, max, each) => String(raw).split(/\r?\n/).map((l) => cleanText(l, each)).filter(Boolean).slice(0, max);

export const actions = {
  'cv-save': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const text = one(fields, 'text').replace(/\r\n/g, '\n').replace(/\u0000/g, '');
      if (!text.trim()) return { error: 'The CV is empty, so nothing was changed.' };
      if (text.length > MAX_CV) return { error: 'The CV is too big.' };
      return { args: { text } };
    },
    plan({ text }, ctx) {
      const old = careerFile(ctx.dataDir, 'cv.md');
      const now = `${lines(text)} lines, ${text.length} characters`;
      return setupPlan(ctx, {
        kind: 'cvSave', file: 'cv-save.md', text,
        sentence: 'Save the text you edited as your CV. A copy of the CV from before is kept.',
        rows: [`Before: ${old ? `${lines(old)} lines, ${old.length} characters` : 'no CV yet'}`, `After: ${now}`],
        logArgs: { characters: text.length },
      });
    },
  },
  'profile-set': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const args = {};
      const name = oneLine(fields, 'name', 120);
      const email = oneLine(fields, 'email', 200);
      const location = oneLine(fields, 'location', 120);
      const currency = oneLine(fields, 'currency', 8);
      const remote = oneLine(fields, 'remote', 200);
      const roles = lineList(one(fields, 'roles'), 6, 120);
      for (const [k, v] of Object.entries({ name, email, location, currency, remote })) if (v) args[k] = v;
      if (roles.length) args.roles = roles;
      // the Update my profile with Claude page sends the pay as one ticked pair, "lowest highest"
      const pair = /^(\d{1,9}) (\d{1,9})$/.exec(oneLine(fields, 'compPair', 20));
      const min = oneLine(fields, 'compMin', 12) || (pair ? pair[1] : '');
      const max = oneLine(fields, 'compMax', 12) || (pair ? pair[2] : '');
      for (const [k, v] of [['compMin', min], ['compMax', max]]) {
        if (!v) continue;
        const n = payNumber(v);
        if (n === null) return { error: 'Pay must be a whole number above zero, for example 95000.' };
        args[k] = n;
      }
      if ((args.compMin && !args.compMax) || (!args.compMin && args.compMax)) return { error: 'Give both the lowest and the highest pay, or leave both empty.' };
      if (args.compMin > args.compMax) return { error: 'The lowest pay must not be above the highest.' };
      const apply = validateApplyFields(fields);
      if (apply.error) return { error: apply.error };
      Object.assign(args, apply.args);
      if (args.email && !/^[^\s@]+@[^\s@]+$/.test(args.email)) return { error: 'The email address does not look right.' };
      if (Object.keys(args).length === 0) return { error: 'Fill in at least one field.' };
      return { args };
    },
    plan(args, ctx) {
      const label = { name: 'Name', email: 'Email', location: 'Location', roles: 'Target roles', compMin: 'Lowest pay', compMax: 'Highest pay', currency: 'Currency', remote: 'Remote or place preference', ...APPLY_LABELS };
      const show = (v) => (Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : v);
      return setupPlan(ctx, {
        kind: 'profileSet', file: 'profile-set.json', text: JSON.stringify(args),
        sentence: 'Change these fields in your profile. Every other line and comment stays as it is, and a copy of the old settings is kept.',
        rows: Object.entries(args).map(([k, v]) => sens(`${label[k]}: ${show(v)}`)),
        logArgs: { fields: Object.keys(args) },
      });
    },
  },
  'personalization-set': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const args = {};
      for (const [k, max] of [['exitNarrative', 1200], ['crossCuttingAdvantage', 600], ['compTargets', 800]]) {
        const v = cleanText(one(fields, k), max);
        if (v) args[k] = v;
      }
      const loc = lineList(one(fields, 'locationPolicy'), 8, 300);
      if (loc.length) args.locationPolicy = loc;
      const scripts = String(one(fields, 'negotiationScripts')).split(/\r?\n\s*\r?\n/).map((s) => cleanText(s, 300)).filter(Boolean).slice(0, 6);
      if (scripts.length) args.negotiationScripts = scripts;
      if (Object.keys(args).length === 0) return { error: 'Fill in at least one section.' };
      return { args };
    },
    plan(args, ctx) {
      const label = { exitNarrative: 'Why you are moving on', crossCuttingAdvantage: 'What sets you apart', compTargets: 'Pay targets', locationPolicy: 'Places and remote work', negotiationScripts: 'Negotiation lines' };
      return setupPlan(ctx, {
        kind: 'personalizationSet', file: 'personalization-set.json', text: JSON.stringify(args),
        sentence: 'Fill these sections of your personalization file. Only these sections change, and a copy of the old text is kept.',
        rows: Object.entries(args).map(([k, v]) => `${label[k]}: ${Array.isArray(v) ? v.join(' | ') : v}`),
        logArgs: { sections: Object.keys(args) },
      });
    },
  },
  'memory-add': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const fact = cleanText(one(fields, 'fact'), 300).replace(/\s+/g, ' ');
      if (!fact) return { error: 'Write the fact you want remembered.' };
      return { args: { fact } };
    },
    plan(args, ctx) {
      return setupPlan(ctx, {
        kind: 'memoryAdd', file: 'memory-add.json', text: JSON.stringify(args),
        sentence: 'Remember this fact about you. It is added to the notes in your personalization file, and Claude reads it in later runs.',
        rows: [`New fact: ${args.fact}`],
        logArgs: { characters: args.fact.length },
      });
    },
  },
  'cadence-set': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const args = {};
      for (const k of CADENCE_KEYS) {
        const v = one(fields, k).trim();
        if (v === '') continue;
        if (!/^\d{1,4}$/.test(v)) return { error: 'Follow-up days must be whole numbers, zero or more.' };
        args[k] = Number(v);
      }
      const enabled = one(fields, 'enabled');
      if (enabled === 'on' || enabled === 'off') args.enabled = enabled === 'on';
      if (Object.keys(args).length === 0) return { error: 'Fill in at least one setting.' };
      return { args };
    },
    plan(args, ctx) {
      const label = { enabled: 'Follow-ups', applied_first_days: 'Days until the first follow-up', applied_subsequent_days: 'Days between follow-ups', applied_max_followups: 'Most follow-ups', responded_initial_days: 'Days to follow up after a reply', responded_subsequent_days: 'Days between follow-ups after a reply', interview_thankyou_days: 'Days to send a thank-you note' };
      return setupPlan(ctx, {
        kind: 'cadenceSet', file: 'cadence-set.json', text: JSON.stringify(args),
        sentence: 'Change your follow-up settings in your profile. A copy of the old settings is kept.',
        rows: Object.entries(args).map(([k, v]) => `${label[k]}: ${k === 'enabled' ? (v ? 'on' : 'off') : v}`),
        logArgs: { fields: Object.keys(args) },
      });
    },
  },
};
export const drafts = {};

// The rules file as it is now, with plain line ends. '' when there is none or it cannot be read (the script then refuses the save).
function currentRules(dataDir) {
  try { return (careerFile(dataDir, 'modes/_custom.md') ?? '').replace(/\r\n/g, '\n'); } catch { return ''; }
}

actions['rules-set'] = {
  validate(fields, ctx) {
    if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
    const text = one(fields, 'text').replace(/\r\n/g, '\n').replace(/\u0000/g, '');
    if (text.length > MAX_RULES) return { error: 'Your rules are too big (the limit is 100 KB).' };
    const expectHash = one(fields, 'hash').trim();
    if (!/^[0-9a-f]{64}$/.test(expectHash)) return { error: 'This page is out of date. Open Settings again and redo your edit.' };
    return { args: { text, expectHash } };
  },
  plan(args, ctx) {
    const changes = lineDiff(currentRules(ctx.dataDir), args.text);
    const worded = changes.filter((c) => c.line.trim()); // empty lines are not worth a row
    const shown = worded.slice(0, MAX_DIFF_ROWS).map((c) => sens(`${c.type === 'added' ? 'Added' : 'Removed'}: ${c.line}`));
    if (worded.length > MAX_DIFF_ROWS) shown.push(`and ${worded.length - MAX_DIFF_ROWS} more changed lines`);
    if (changes.length && !worded.length) shown.push('Only empty lines change.');
    const plan = setupPlan(ctx, {
      kind: 'rulesSet', file: 'rules-set.json', text: JSON.stringify(args),
      sentence: changes.length
        ? 'Replace your house rules with the text you edited. Claude follows them every time. A copy of the old rules is kept.'
        : 'Your rules are the same as the saved ones, so nothing will change.',
      rows: shown,
      logArgs: { characters: args.text.length, changedLines: changes.length },
    });
    return changes.length ? plan : { ...plan, nothing: true, steps: [], dry: null };
  },
};

// One suggested rule added at the end of the house rules (Analytics > What should I change?). The new text is built here from the
// file as it is now, with the hash of that file, and goes through rules-set: the same confirmation, the same .bak copy.
export const MAX_RULE_LINE = 300;
actions['rules-add'] = {
  validate(fields, ctx) {
    if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
    const line = one(fields, 'line').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[-*]\s+/, '');
    if (!line || line.length > MAX_RULE_LINE) return { error: `A rule is one line of at most ${MAX_RULE_LINE} letters.` };
    if (RISKY_RULE.test(line)) return { error: 'This rule names an address, a file or an action such as sending, so it is not added from here. Add it by hand under Settings, Your rules, if you really want it.' };
    // the text and hash exactly as the rules script reads the file (ui-read rules), so its stale check agrees
    const r = runScriptSync({ jobSearchDir: jobSearchDirOf(ctx.rootDir), dataDir: ctx.dataDir, key: 'uiRead', args: ['rules', '--json'] });
    let d = null;
    try { d = r.ok ? JSON.parse(r.stdout) : null; } catch { d = null; }
    if (!d || d.ok === false || typeof d.text !== 'string' || !/^[0-9a-f]{64}$/.test(String(d.hash))) return { error: 'Your rules file could not be read.' };
    const now = d.text.replace(/\r\n/g, '\n');
    if (hasRule(now, line)) return { error: 'That rule is in your rules already.' };
    const text = `${now}${now && !now.endsWith('\n') ? '\n' : ''}- ${line}\n`;
    if (text.length > MAX_RULES) return { error: 'Your rules are too big (the limit is 100 KB).' };
    return { args: { text, expectHash: d.hash } };
  },
  plan(args, ctx) { return actions['rules-set'].plan(args, ctx); },
};
