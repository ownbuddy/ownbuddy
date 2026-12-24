// ui-write design-set [--in <file>] [--dry-run]: save the design and look in config/profile.yml. Input JSON:
// { expectHash, design?, look?, reset? }
//   expectHash  sha256 of the profile text the page showed ("" text for no file is refused). A different file: nothing is written.
//   design      a design name, or "standard" (removes cv.template). Must exist and be usable (resolveDesign).
//   look        { colour: black|blue|teal|green|red|normal|own, textSize: small|normal|large, spacing: compact|normal|roomy,
//                 pageFormat: a4|letter|auto|notchosen, showPhoto: true|false }  (a field left out is not touched)
//   reset       true = back to the design's own look: colour, text size and spacing keys are removed. The photo choice and the paper stay.
// "normal" removes the key, it never writes a default. Only those lines change. A comment on its own line always stays; a comment on the same line as a removed key goes with that key. A .bak holds the old file.
// An odd file shape, an unknown word or a broken design is refused and nothing is written.
// Answer: { ok, changed, dryRun?, set, removed, backup } or { ok: false, error, line? }.
import { readJsonInput, readOrNull, textHash, writeWithBackup } from '../ui-setup-common.mjs';
import { getProfilePath } from '../../path-resolver.mjs';
import { editProfileKeys } from '../profile-yaml-edit.mjs';
import { keysFor } from '../cv-look.mjs';
import { resolveDesign } from '../cv-design.mjs';

const STALE = 'Your settings were changed somewhere else after this page was shown, so nothing was saved. Open the page again and redo your choice.';
const NAME = /^[a-z0-9-]{1,60}$/;
// The photo choice is not part of the look: reset leaves it as it is.
const RESET = { colour: 'normal', textSize: 'normal', spacing: 'normal' };

// { edits, report } or { error } from the input alone.
function plan(value) {
  const { design, look, reset } = value;
  if (design === undefined && look === undefined && reset === undefined) return { error: 'There is nothing to save' };
  if (look !== undefined && (!look || typeof look !== 'object' || Array.isArray(look))) return { error: 'look must be a set of choices' };
  if (reset !== undefined && typeof reset !== 'boolean') return { error: 'reset must be true or false' };
  const set = [];
  const remove = [];
  if (design !== undefined) {
    if (typeof design !== 'string' || !NAME.test(design)) return { error: 'The design name is not valid' };
    const r = resolveDesign({ name: design });
    if (r.problem) return { error: (r.problem.detail && r.problem.detail[0]) || `The design "${design}" cannot be used`, code: r.problem.code };
    if (design === 'standard') remove.push(['cv', 'template']);
    else set.push({ path: ['cv', 'template'], value: design });
  }
  const choice = { ...(reset === true ? RESET : {}), ...(look ?? {}) };
  const k = keysFor(choice);
  if (k.ignored.length) return { error: `Not a known choice: ${k.ignored.map((i) => `${i.key} "${String(i.value)}"`).join(', ')}` };
  for (const [key, v] of Object.entries(k.style)) set.push({ path: ['style', key], value: v });
  if (k.page_format !== undefined) set.push({ path: ['page_format'], value: k.page_format });
  for (const [key, v] of Object.entries(k.cv)) set.push({ path: ['cv', key], value: v });
  for (const dotted of k.remove) remove.push(dotted.split('.'));
  return { edits: { set, remove } };
}

// The text to write for the file found now: { text, ... } | { error, line } | { same: true }.
function decide(current, expectHash, edits) {
  if (current === null) return { error: 'There is no settings file yet, so nothing was saved. Set up your profile first.' };
  if (textHash(current) !== expectHash) return { error: STALE };
  const r = editProfileKeys(current, edits);
  if ('error' in r) return r;
  return r.text === current ? { same: true } : r;
}

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const { expectHash } = input.value;
  if (typeof expectHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectHash)) return { ok: false, error: 'expectHash is missing' };
  const p = plan(input.value);
  if (p.error) return { ok: false, error: p.error, ...(p.code ? { code: p.code } : {}) };
  const report = { set: p.edits.set.map((s) => ({ key: s.path.join('.'), value: s.value })), removed: p.edits.remove.map((r) => r.join('.')) };
  const fail = (d) => ({ ok: false, error: d.error, ...(d.line ? { line: d.line } : {}) });
  const file = getProfilePath();
  if (ctx.dryRun) {
    let current;
    try { current = readOrNull(file); } catch { return { ok: false, error: 'The settings file could not be read' }; }
    const d = decide(current, expectHash, p.edits);
    return d.error ? fail(d) : { ok: true, dryRun: true, changed: !d.same, ...report };
  }
  let refused = null;
  const w = writeWithBackup(file, (current) => {
    const d = decide(current, expectHash, p.edits);
    if (d.error) { refused = d; return { error: d.error }; }
    return d.same ? null : d.text;
  });
  if (!w.ok) return refused ? fail(refused) : { ok: false, error: w.error };
  return { ok: true, changed: !w.unchanged, backup: w.backup, ...report };
}
