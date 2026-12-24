// What in the profile the user really confirmed, for the form answers (the Claude draft and the copy checklist).
// The template profile holds sample values, some of which cannot be told apart from an answer (needs_sponsorship: false,
// "No sponsorship needed"). So work rights count only when the user's own countries are saved (not the sample) with a visa text
// that is not the sample text, and relocation only when a yes or no was saved. Anything not known counts as not confirmed.
import { runScriptSync } from '../run/exec.mjs';

// ui-read example field -> the key in profile.yml
const YAML = {
  'contact.full_name': 'candidate.full_name', 'contact.email': 'candidate.email', 'contact.phone': 'candidate.phone', 'contact.linkedin': 'candidate.linkedin',
  'contact.github': 'candidate.github', 'contact.portfolio_url': 'candidate.portfolio_url', 'contact.city': 'location.city', 'contact.country': 'location.country',
  'rights.authorized_in': 'location.authorized_in', 'rights.visa_status': 'location.visa_status', 'pay.target_range': 'compensation.target_range',
  'pay.currency': 'compensation.currency', 'targets.roles': 'target_roles.primary',
};
export const RIGHTS_KEYS = ['location.authorized_in', 'location.visa_status', 'location.needs_sponsorship'];
export const RELOCATE_KEY = 'location.willing_to_relocate';

// Pure. read: the parsed answer of `ui-read profile --name apply` ({ apply, example }) or null.
export function confirmedFrom(read) {
  const apply = read && typeof read === 'object' ? read.apply : null;
  if (!apply || typeof apply !== 'object') return { known: false, example: [], sample: [], rights: false, relocate: false };
  const example = Array.isArray(read.example) ? read.example.filter((x) => typeof x === 'string') : [];
  const own = Array.isArray(apply.rights?.authorized_in) && apply.rights.authorized_in.length > 0
    && !example.includes('rights.authorized_in') && !example.includes('rights.visa_status');
  return {
    known: true,
    example,
    sample: example.map((e) => YAML[e]).filter(Boolean),
    rights: own && typeof apply.rights?.needs_sponsorship === 'boolean',
    relocate: typeof apply.where?.willing_to_relocate === 'boolean',
  };
}

// Reads the answer fresh (one short node process). Never throws; a failed read is "nothing confirmed".
export function readConfirmed({ jobSearchDir, dataDir }, run = runScriptSync) {
  try {
    const r = run({ jobSearchDir, dataDir, key: 'uiRead', args: ['profile', '--name', 'apply', '--json'] });
    const t = r.stdout || '';
    return confirmedFrom(r.ok ? JSON.parse(t.slice(Math.max(0, t.indexOf('{')))) : null);
  } catch { return confirmedFrom(null); }
}
