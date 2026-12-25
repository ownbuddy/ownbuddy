// The Codex part of Settings. Both are "Not found" while Codex is not in the registry.
//   ai-set: saves which AI does each part, as the "ai" key of settings.json. Claude for every part removes the key.
//   codex-check: starts the one small test of Codex, unless one is already queued or running.
import { join } from 'node:path';
import { HttpError, one } from '../http.mjs';
import { readSettingsStrict, writeSettings } from '../run/claude.mjs';
import { AI_PARTS, codexState, savedChoice, testRunning } from '../data/codex-state.mjs';

const NOT_SAVED = 'The choice could not be saved. Check that the ui-state folder and settings.json are normal files that can be written.';
const UNKNOWN = 'That choice of AI is not known, so nothing was changed.';
const NOT_READY = 'Codex is not ready, so it was not chosen and nothing was changed. Set it up and test it on Settings first.';

const needCodex = (ctx) => { if (!ctx.signIn?.hasCodex) throw new HttpError(404, 'Not found'); };
const known = (v) => v === '' || v === 'claude' || v === 'codex';

export const actions = {
  'ai-set': {
    direct: true,
    // The form has one choice for everything and one select for each part, with the value each select was drawn with.
    // A select that was changed wins, so that what the person sees is saved. Without a change the choice above decides.
    validate(fields, ctx) {
      needCodex(ctx);
      for (const name of fields.keys()) {
        const part = /^(?:part|was)-(.*)$/.exec(name)?.[1];
        if (part !== undefined && !AI_PARTS.includes(part)) return { error: UNKNOWN };
      }
      const all = one(fields, 'ai');
      const rows = AI_PARTS.map((p) => ({ p, part: one(fields, `part-${p}`), was: one(fields, `was-${p}`) }));
      if (!known(all) || rows.some((r) => !known(r.part) || !known(r.was))) return { error: UNKNOWN };
      if (!all && rows.every((r) => !r.part)) return { error: 'Choose an AI first.' };
      const bySelect = !all || rows.some((r) => r.part && r.part !== r.was);
      return { args: { all, parts: Object.fromEntries(rows.map((r) => [r.p, bySelect ? r.part || r.was : all])) } };
    },
    async runDirect(args, ctx) {
      const stateDir = join(ctx.dataDir, 'ui-state');
      try { readSettingsStrict(stateDir); } catch (e) { throw new HttpError(500, e.message); } // a damaged file is told first
      // No part asked for means the choice above, or Claude.
      const before = savedChoice(ctx.dataDir).parts;
      const chosen = AI_PARTS.filter((p) => (args.parts[p] || args.all || before[p]) === 'codex');
      if (chosen.length && !codexState(ctx).usable) throw new HttpError(409, NOT_READY);
      const ai = chosen.length ? { default: 'claude', areas: Object.fromEntries(chosen.map((p) => [p, 'codex'])) } : undefined;
      try { writeSettings(stateDir, { ai }); } catch (e) {
        throw new HttpError(500, e?.code === 'SETTINGS_UNREADABLE' ? e.message : NOT_SAVED);
      }
      return { redirect: '/settings?saved=ai#ai' };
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
