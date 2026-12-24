// ui-write command "portals-set-url": point one tracked company of portals.yml at a new careers address.
// Usage: portals-set-url --name <company> --to <https address> [--dry-run] --json
// Lock, .bak copy and atomic write. The address is only written, never opened.
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { flagValue } from '../cli-flags.mjs';
import { patchCompanyUrl } from '../portals-text.mjs';
import { applyEdit } from './portals-filters.mjs';

export function cleanUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500 || /[\s"'\\]/.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

export async function run(ctx) {
  const name = flagValue(ctx.args ?? [], '--name');
  const url = cleanUrl(flagValue(ctx.args ?? [], '--to'));
  if (!name || name.length > 120) return { ok: false, error: 'The company name is missing (--name)' };
  if (!url) return { ok: false, error: 'The address must be a plain https address' };
  const file = join(getJobSearchRoot(), 'portals.yml');
  return applyEdit(file, (text) => patchCompanyUrl(text, name, url), ctx.dryRun, 'careers_url');
}
