// ui-read command "portals": the company list and the filter lists of portals.yml. Read only.
// Answer: { ok, command, configured, companies: [{ name, enabled, url, host }], filters: { positive, ... } }.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { parsePortals, FILTER_TIERS, isMapping } from '../portals-text.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : []);
const hostOf = (u) => { try { return new URL(String(u)).host; } catch { return ''; } };

export async function run() {
  const file = join(getJobSearchRoot(), 'portals.yml');
  const out = { ok: true, command: 'portals', configured: false, companies: [], filters: {} };
  for (const [, , name] of FILTER_TIERS) out.filters[name] = [];
  if (!existsSync(file)) return out;
  let doc;
  try {
    const text = readFileSync(file, 'utf8');
    if (text.length > MAX_FILE) return { ok: false, error: 'portals.yml is too big' };
    doc = parsePortals(text);
  } catch {
    return { ok: false, error: 'portals.yml could not be read as YAML' };
  }
  if (!doc) return { ok: false, error: 'portals.yml must hold a YAML mapping' };
  out.configured = true;
  for (const [section, key, name] of FILTER_TIERS) out.filters[name] = list(isMapping(doc[section]) ? doc[section][key] : []);
  const tracked = Array.isArray(doc.tracked_companies) ? doc.tracked_companies : [];
  out.companies = tracked
    .filter((c) => isMapping(c) && typeof c.name === 'string' && c.name.trim())
    .map((c) => {
      const url = String(c.careers_url ?? c.api ?? '');
      return { name: c.name.trim(), enabled: c.enabled !== false, url, host: hostOf(url) };
    })
    .sort((a, b) => Number(b.enabled) - Number(a.enabled));
  return out;
}
