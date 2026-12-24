// Adapted from the job-search web dashboard.
// ui-read cadence-settings --json: follow-up settings: the defaults, the founder's own values and whether follow-ups are on.
import { readFileSync } from 'node:fs';
import { loadYaml } from '../yaml-document.mjs';
import { getJobSearchRoot, getProfilePath } from '../../path-resolver.mjs';
import { DEFAULT_CADENCE } from '../../followup-cadence.mjs';
import { isObj } from '../ui-setup-common.mjs';
import { CADENCE_KEYS } from '../ui-write/cadence-set.mjs';

const coreKey = (key) => (key === 'applied_max_followups' ? key : key.replace(/_days$/, ''));

export async function run() {
  let profile = {};
  try {
    const v = loadYaml(readFileSync(getProfilePath(getJobSearchRoot()), 'utf8'));
    profile = isObj(v) ? v : {};
  } catch { /* no profile yet: defaults only */ }
  const source = isObj(profile.followup_cadence) ? profile.followup_cadence : {};
  const defaults = {};
  const overrides = {};
  for (const key of CADENCE_KEYS) {
    const d = DEFAULT_CADENCE[coreKey(key)];
    if (Number.isInteger(d)) defaults[key] = d;
    const n = Number.parseInt(String(source[key]), 10);
    if (Number.isFinite(n) && n >= 0) overrides[key] = n;
  }
  return { ok: true, defaults, overrides, effective: { ...defaults, ...overrides }, enabled: profile?.follow_ups?.enabled !== false };
}
