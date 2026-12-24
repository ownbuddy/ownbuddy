// ui-write command "portals-filters": replace the title and location filter lists of portals.yml.
// Usage: portals-filters [--to '<JSON object>'] [--dry-run] --json   (without --to the JSON comes on standard input)
// The JSON object names the lists: positive negative allow block alwaysAllow blockHard.
// Lock, .bak copy and atomic write. Comments and companies in the file stay as they are. Network: none.
import { existsSync, readFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { writeFileAtomic } from '../../tracker-utils.mjs';
import { flagValue } from '../cli-flags.mjs';
import { readInput } from '../ui-setup-common.mjs';
import { acquireDirLock, releaseOrWarn } from '../dir-lock.mjs';
import { patchFilters, FILTER_TIERS } from '../portals-text.mjs';

const MAX_ITEMS = 60;
const MAX_ITEM = 80;

export function parseLists(raw) {
  let v;
  try { v = JSON.parse(raw); } catch { return { error: 'The lists are not valid JSON' }; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'The lists must be an object' };
  const lists = {};
  for (const [, , name] of FILTER_TIERS) {
    if (!(name in v)) continue;
    if (!Array.isArray(v[name]) || v[name].length > MAX_ITEMS) return { error: `The list ${name} is not valid` };
    const items = [];
    for (const x of v[name]) {
      // eslint-disable-next-line no-control-regex
      if (typeof x !== 'string' || /[\u0000-\u001f]/.test(x)) return { error: `The list ${name} has a bad entry` };
      const t = x.trim();
      if (t.length > MAX_ITEM) return { error: `An entry in ${name} is too long` };
      if (t && !items.some((i) => i.toLowerCase() === t.toLowerCase())) items.push(t);
    }
    lists[name] = items;
  }
  if (Object.keys(lists).length === 0) return { error: 'No list was given' };
  return { lists };
}

export async function applyEdit(file, edit, dryRun, label) {
  if (!existsSync(file)) return { ok: false, error: 'portals.yml does not exist yet' };
  const probe = edit(readFileSync(file, 'utf8'));
  if (probe.error) return { ok: false, error: probe.error };
  const same = probe.text === readFileSync(file, 'utf8');
  if (dryRun) return { ok: true, changed: false, dryRun: true, wouldChange: !same, label };
  if (same) return { ok: true, changed: false, label };
  mkdirSync(dirname(file), { recursive: true });
  const lock = await acquireDirLock(`${file}.lock`, { timeoutMs: 20000, retryMs: 75, staleMs: 10 * 60_000 });
  try {
    const again = edit(readFileSync(file, 'utf8')); // read again under the lock
    if (again.error) return { ok: false, error: again.error };
    copyFileSync(file, `${file}.bak`);
    writeFileAtomic(file, again.text);
  } finally {
    releaseOrWarn(lock);
  }
  return { ok: true, changed: true, label };
}

export async function run(ctx) {
  let raw = flagValue(ctx.args ?? [], '--to');
  if (!raw) {
    const input = readInput(ctx);
    if (input.error) return { ok: false, error: input.error };
    raw = input.text;
  }
  if (!raw.trim()) return { ok: false, error: 'The lists are missing' };
  const parsed = parseLists(raw);
  if (parsed.error) return { ok: false, error: parsed.error };
  const file = join(getJobSearchRoot(), 'portals.yml');
  return applyEdit(file, (text) => patchFilters(text, parsed.lists), ctx.dryRun, 'filters');
}
