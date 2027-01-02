// Actions of the Design page: "use this design", "save this look", "back to the design's own look". One action, design-set.
// Form fields: design, colour, textSize, spacing, pageFormat, showPhoto, reset, expectHash (+ the usual token and back). A field left out is not touched.
// plan() reads the design status for the old values, so the confirm page shows one row per change. Nothing is written before the person confirms;
// the script checks the hash of the settings file again at that moment.
// drafts: none here.
import { one, HttpError } from '../http.mjs';
import { stage } from './stage.mjs';
import { CHOICES, screenName } from '../data/design.mjs';
import { here } from '../phone/words.mjs';

const BACK = '/career/design';
const NAME = /^[a-z0-9-]{1,60}$/;
const STALE = 'Your settings were changed after this page was shown, so nothing was saved. Open the Design page again and redo your choice.';
const WORDS = {
  colour: { normal: 'the design’s own', black: 'Black', blue: 'Blue', teal: 'Teal', green: 'Green', red: 'Dark red', own: 'your own colours' },
  textSize: { normal: 'Normal', small: 'Small', large: 'Large' },
  spacing: { normal: 'Normal', compact: 'Compact', roomy: 'Roomy' },
  pageFormat: { notchosen: 'Not chosen yet', auto: 'By the country of the job', a4: 'A4', letter: 'Letter' },
  showPhoto: { true: 'Shown', false: 'Left out' },
};
const TITLES = { colour: 'Colour', textSize: 'Text size', spacing: 'Spacing', pageFormat: 'Paper size', showPhoto: 'Photo' };
// "notchosen" (nothing saved) and "own" (colours typed by hand) are what the page sends when the person changed nothing there: leave it as it is.
const FIELDS = { colour: [...CHOICES.colour, 'own'], textSize: CHOICES.size, spacing: CHOICES.spacing, pageFormat: [...CHOICES.paper, 'notchosen'], showPhoto: CHOICES.photo };
const UNCHANGED = { colour: 'own', pageFormat: 'notchosen' };

// What the settings hold now, in the words of WORDS. Nothing saved and "auto" are two different states.
const nowOf = (look, key) => (key === 'pageFormat' ? look.pageFormat ?? 'notchosen' : String(look[key]));

export const actions = {
  'design-set': {
    validate(fields, ctx) {
      if (typeof ctx.state?.writeInput !== 'function') return { error: 'The state folder is not available.' };
      const expectHash = one(fields, 'expectHash').trim();
      if (expectHash === '') return { error: 'You have no profile yet, so the choice cannot be saved. Set up your profile in Settings first, then choose the design again.' };
      if (!/^[0-9a-f]{64}$/.test(expectHash)) return { error: 'This page is out of date. Open the Design page again and redo your choice.' };
      const args = { expectHash, reset: ['1', 'on', 'true'].includes(one(fields, 'reset')), look: {} };
      const design = one(fields, 'design').trim();
      if (design) {
        if (!NAME.test(design)) return { error: 'This design name is not valid.' };
        args.design = design;
      }
      for (const [key, words] of Object.entries(FIELDS)) {
        const v = one(fields, key).trim();
        if (v === '') continue;
        if (!words.includes(v)) return { error: `Not a known choice: ${TITLES[key]}.` };
        if (UNCHANGED[key] === v) continue;
        args.look[key] = key === 'showPhoto' ? v === 'on' : v;
      }
      if (args.reset) args.look = {};
      if (!args.reset && !args.design && Object.keys(args.look).length === 0) return { error: 'Choose a design or a look first.' };
      return { args };
    },
    async plan(args, ctx) {
      const s = ctx.designs ? await ctx.designs.read() : { ok: false };
      if (!s.ok) throw new HttpError(409, 'The design settings could not be read, so nothing can be saved now.');
      if (s.settingsUnreadable || !s.settingsHash) throw new HttpError(409, 'Your settings file cannot be read, so nothing can be saved now.');
      if (s.settingsHash !== args.expectHash) throw new HttpError(409, STALE);
      const rows = [];
      const body = { expectHash: args.expectHash };
      const was = s.inUse;
      const wasName = s.usable ? was?.name ?? null : null; // a broken choice is not "Standard"
      const brokenWas = s.chosen ? `“${String(s.chosen).slice(0, 60)}”, which cannot be used` : 'none that works';
      let name = was?.screenName ?? 'Standard';
      if (args.design) {
        const card = s.cards.find((c) => c.name === args.design);
        if (!card) throw new HttpError(400, 'This design cannot be used. Choose another one.');
        if (args.design !== wasName) {
          body.design = args.design;
          rows.push(`Design: ${wasName === null ? brokenWas : name} → ${screenName(card.name, card.screenName)}`);
        }
        name = screenName(card.name, card.screenName);
      }
      const look = {};
      if (args.reset) {
        body.reset = true;
        for (const k of ['colour', 'textSize', 'spacing']) { // the photo choice stays as it is
          if (s.look?.[k] !== 'normal') rows.push(`${TITLES[k]}: ${WORDS[k][String(s.look?.[k])]} → ${WORDS[k].normal}`);
        }
      } else {
        for (const [k, v] of Object.entries(args.look)) {
          if (k === 'showPhoto' && !s.hasPhoto) continue;
          const old = nowOf(s.look ?? {}, k);
          if (String(v) === old) continue;
          look[k] = v;
          rows.push(`${TITLES[k]}: ${WORDS[k][old] ?? old} → ${WORDS[k][String(v)]}`);
        }
        if (Object.keys(look).length) {
          if (!s.browser) throw new HttpError(409, here('The look cannot be changed now: the small browser program that draws CVs is missing on this computer.'));
          body.look = look;
        }
      }
      const changed = rows.length > 0;
      if (changed) {
        rows.push('CVs you already made do not change.');
        rows.push('Cover letters you make from now on use the same colour, text size and paper size.');
        rows.push('A copy of your old settings is kept.');
      }
      const sentence = args.reset ? `Go back to the own look of ${name}.` : body.design ? `Use the ${name} design for your next CVs.` : 'Change the look of your next CVs.';
      const input = stage(ctx, 'design-set.json', JSON.stringify(body));
      const plan = {
        sentence: changed ? sentence : 'Your settings already have these choices, so nothing will change.',
        rows, warning: null, back: BACK,
        steps: [{ kind: 'designSet', params: { input } }],
        dry: { kind: 'designSet', params: { input, dryRun: true } },
        snapshot: null, undo: null,
        logArgs: { design: body.design ?? null, look: Object.keys(look), reset: args.reset },
      };
      return changed ? plan : { ...plan, nothing: true, steps: [], dry: null };
    },
  },
};
export const drafts = {};
