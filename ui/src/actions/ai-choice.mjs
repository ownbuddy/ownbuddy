// The Codex part of Settings. Both are "Not found" while Codex is not in the registry.
//   ai-set: saves which AI does each part, as the "ai" key of settings.json. Claude for every part removes the key.
//   ai-reset: "Use Claude for everything", only while the settings file stops the tasks. The old file is kept.
//   codex-check: starts the one small test of Codex, unless one is already queued or running.
import { join } from 'node:path';
import { HttpError, one } from '../http.mjs';
import { readSettingsStrict, startSettingsAfresh, writeSettings } from '../run/claude.mjs';
import { AI_PARTS, codexState, savedChoice, testRunning } from '../data/codex-state.mjs';

const NOT_SAVED = 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.';
const UNKNOWN = 'That choice of AI is not known, so nothing was changed.';
const NOT_READY = 'Codex is not ready, so it was not chosen and nothing was changed. Set it up and test it on Settings first.';

const NOT_KEPT = 'The old settings file could not be kept, so nothing was changed. Check that settings.json is a normal file and that the ui-state folder can be written, then try again.';

const needCodex = (ctx) => { if (!ctx.signIn?.hasCodex) throw new HttpError(404, 'Not found'); };
const known = (v) => v === '' || v === 'claude' || v === 'codex';

export const actions = {
  'ai-set': {
    direct: true,
    // The choice above decides, and it alone: Claude for everything, Codex for every part, or "parts", which is what the
    // selects say. The selects count for nothing else, so a form without JavaScript cannot mean two things.
    validate(fields, ctx) {
      needCodex(ctx);
      for (const name of fields.keys()) {
        const part = /^part-(.*)$/.exec(name)?.[1];
        if (part !== undefined && !AI_PARTS.includes(part)) return { error: UNKNOWN };
      }
      const all = one(fields, 'ai');
      const rows = AI_PARTS.map((p) => [p, one(fields, `part-${p}`)]);
      if (!['', 'claude', 'codex', 'parts'].includes(all) || rows.some(([, v]) => !['', 'claude', 'codex'].includes(v))) return { error: UNKNOWN };
      if (!all) return { error: 'Choose an AI first.' };
      return { args: { parts: Object.fromEntries(rows.map(([p, v]) => [p, all === 'parts' ? v : all])) } };
    },
    async runDirect(args, ctx) {
      const stateDir = join(ctx.dataDir, 'ui-state');
      try { readSettingsStrict(stateDir); } catch (e) { throw new HttpError(500, e.message); } // a damaged file is told first
      // A part with no select sent stays as it was.
      const before = savedChoice(ctx.dataDir).parts;
      const chosen = AI_PARTS.filter((p) => (args.parts[p] || before[p]) === 'codex');
      if (chosen.length && !codexState(ctx).usable) throw new HttpError(409, NOT_READY);
      const ai = chosen.length ? { default: 'claude', areas: Object.fromEntries(chosen.map((p) => [p, 'codex'])) } : undefined;
      try { writeSettings(stateDir, { ai }); } catch (e) {
        throw new HttpError(500, e?.code === 'SETTINGS_UNREADABLE' ? e.message : NOT_SAVED);
      }
      return { redirect: '/settings?saved=ai#ai' };
    },
  },
  'ai-reset': {
    direct: true,
    validate(fields, ctx) { needCodex(ctx); return { args: {} }; },
    async runDirect(args, ctx) {
      if (!ctx.runs?.trouble?.()) return { redirect: '/settings#ai' }; // a second press: nothing is wrong any more
      try { startSettingsAfresh(join(ctx.dataDir, 'ui-state')); } catch { throw new HttpError(500, NOT_KEPT); }
      return { redirect: '/settings?saved=fresh#ai' };
    },
  },
  'codex-check': {
    direct: true,
    validate(fields, ctx) { needCodex(ctx); return { args: {} }; },
    async runDirect(args, ctx) {
      if (!ctx.runs) throw new HttpError(503, 'Runs are not available.');
      if (!testRunning(ctx)) {
        const r = ctx.runs.start('codex-check', {});
        if (!r.ok) throw new HttpError(409, r.error || 'The test could not start.');
      }
      return { redirect: '/settings?codex=test#ai' };
    },
  },
};
