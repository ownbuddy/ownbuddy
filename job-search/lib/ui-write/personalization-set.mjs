// Adapted from the job-search web dashboard.
// ui-write personalization-set [--in <file>] [--dry-run]: fill sections of modes/_profile.md from a JSON object
// (exitNarrative, crossCuttingAdvantage, compTargets, locationPolicy, negotiationScripts, targetRoles, adaptiveFraming, portfolio).
// Only the bodies of the sections given are replaced; every other byte stays. Seeds from the template when the file is missing.
// A part that still holds the template's example person is emptied to one plain line, so nobody is scored as that person.
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import * as core from '../personalization.mjs';
import { readJsonInput, readOrNull, writeWithBackup, CODE_DIR } from '../ui-setup-common.mjs';
import { coercePersonalization, mergeSections, renderSection } from '../ui-personalization.mjs';

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const patch = coercePersonalization(input.value);
  const ids = Object.keys(patch);
  if (ids.length === 0) return { ok: false, error: 'There is nothing to write' };
  const file = join(getJobSearchRoot(), 'modes', '_profile.md');
  const rendered = {};
  for (const id of ids) rendered[id] = renderSection(id, patch[id]);
  // The sections are merged into the given text: the file as it is now, else the template.
  const template = readOrNull(join(CODE_DIR, 'modes', '_profile.template.md'));
  const all = { ...core, SECTIONS: [...core.SECTIONS, ...core.EXTRA_SECTIONS] };
  const bodiesOf = (text) => new Map(core.sectionBodies(text));
  const mergeInto = (old) => {
    const base = old ?? template;
    if (!base || !base.trim()) return { error: 'The profile template is missing' };
    try {
      const merged = mergeSections(base, rendered, core);
      const mine = bodiesOf(merged);
      const sample = bodiesOf(template ?? '');
      const left = all.SECTIONS.filter((s) => !ids.includes(s.id) && mine.get(s.heading) && mine.get(s.heading) === sample.get(s.heading));
      const cleared = left.map((s) => s.heading.replace(/^## (Your )?/, ''));
      return { base, cleared, merged: mergeSections(merged, Object.fromEntries(left.map((s) => [s.id, core.NOT_GIVEN])), all) };
    } catch (e) { return { error: e.message }; }
  };
  const old = readOrNull(file);
  const first = mergeInto(old);
  if (first.error) return { ok: false, error: first.error };
  const { base, merged, cleared } = first;
  const before = {};
  const after = {};
  const bodies = new Map(core.scanHeadings(base).heads.map((h) => [h.heading, base.slice(h.bodyStart, h.end).trim()]));
  for (const s of core.SECTIONS.filter((x) => ids.includes(x.id))) { before[s.id] = bodies.get(s.heading) ?? ''; after[s.id] = rendered[s.id]; }
  if (cleared.length) { before.example_text_removed = cleared.join('\n'); after.example_text_removed = ''; } // shown on the confirmation page
  if (merged === old) return { ok: true, changed: false, sections: ids, before, after };
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: true, sections: ids, before, after };
  const w = writeWithBackup(file, (current) => {
    const again = mergeInto(current); // the file is read again under the lock
    return again.error ? { error: again.error } : again.merged === current ? null : again.merged;
  });
  return w.ok ? { ok: true, changed: !w.unchanged, sections: ids, before, after, backup: w.backup } : { ok: false, error: w.error };
}
