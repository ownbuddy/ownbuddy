// Adapted from the job-search web dashboard.
// ui-write profile-set [--in <file>] [--dry-run]: set a few fields in config/profile.yml from a JSON object
// { name, email, location, roles, compMin, compMax, currency, remote } plus the application fields in APPLY_TEXT,
// APPLY_LISTS and APPLY_BOOLS below. Other lines and comments stay. Keeps a .bak.
import { readJsonInput, saveProfilePatch } from '../ui-setup-common.mjs';

// Input name -> [section, key] in config/profile.yml.
const APPLY_TEXT = {
  phone: ['candidate', 'phone'], linkedin: ['candidate', 'linkedin'], github: ['candidate', 'github'], portfolio: ['candidate', 'portfolio_url'],
  city: ['location', 'city'], country: ['location', 'country'], visaStatus: ['location', 'visa_status'],
  noticePeriod: ['availability', 'notice_period'], earliestStart: ['availability', 'earliest_start'],
  compCurrent: ['compensation', 'current'], seniority: ['target_roles', 'seniority'],
  heardAbout: ['application_answers', 'heard_about_us'], drivingLicence: ['application_answers', 'driving_licence'],
  travel: ['application_answers', 'travel'], eeoDefault: ['application_answers', 'eeo_default'], coverTone: ['cover_letter', 'tone'],
};
const APPLY_LISTS = {
  authorizedIn: ['location', 'authorized_in'], workModes: ['location', 'work_modes'], cities: ['location', 'cities'],
  languages: ['candidate', 'languages'], avoidIndustries: ['target_roles', 'avoid_industries'],
};
const APPLY_BOOLS = { needsSponsorship: ['location', 'needs_sponsorship'], relocate: ['location', 'willing_to_relocate'] };

function patchError(value) {
  for (const f of Object.keys(APPLY_TEXT)) if (f in value && typeof value[f] !== 'string') return `${f} must be text`;
  for (const f of Object.keys(APPLY_LISTS)) if (f in value && (!Array.isArray(value[f]) || value[f].some((r) => typeof r !== 'string'))) return `${f} must be a list of text`;
  for (const f of Object.keys(APPLY_BOOLS)) if (f in value && typeof value[f] !== 'boolean') return `${f} must be yes or no`;
  if (value.earliestStart && !/^\d{4}-\d{2}-\d{2}$/.test(value.earliestStart)) return 'earliestStart must be a date like 2027-02-01';
  for (const f of ['name', 'email', 'location', 'currency', 'remote']) if (f in value && typeof value[f] !== 'string') return `${f} must be text`;
  if ('roles' in value && (!Array.isArray(value.roles) || value.roles.some((r) => typeof r !== 'string'))) return 'roles must be a list of text';
  for (const f of ['compMin', 'compMax']) if (f in value && (typeof value[f] !== 'number' || !Number.isFinite(value[f]) || value[f] <= 0)) return `${f} must be a positive number`;
  if (typeof value.compMin === 'number' && typeof value.compMax === 'number' && value.compMin > value.compMax) return 'The lowest pay must not be above the highest';
  return null;
}

export function toProfilePatch(p) {
  const out = {};
  const candidate = {};
  if (p.name) candidate.full_name = p.name;
  if (p.email) candidate.email = p.email;
  if (p.location) candidate.location = p.location;
  if (Object.keys(candidate).length) out.candidate = candidate;
  if (p.roles?.length) out.target_roles = { primary: p.roles.slice(0, 6) };
  const set = (section, key, v) => { out[section] = { ...out[section], [key]: v }; };
  for (const [f, [section, key]] of Object.entries(APPLY_TEXT)) if (p[f]) set(section, key, p[f]);
  for (const [f, [section, key]] of Object.entries(APPLY_LISTS)) if (p[f]?.length) set(section, key, p[f]);
  for (const [f, [section, key]] of Object.entries(APPLY_BOOLS)) if (typeof p[f] === 'boolean') set(section, key, p[f]);
  // City and country together also give the one-line place the CV uses, unless a place was given.
  if (!p.location && p.city && p.country) set('candidate', 'location', `${p.city}, ${p.country}`);
  const comp = out.compensation ?? {};
  if (p.compMin && p.compMax) comp.target_range = `${p.compMin}-${p.compMax}`;
  if (p.currency) comp.currency = p.currency;
  if (p.remote) comp.location_flexibility = p.remote;
  if (Object.keys(comp).length) out.compensation = comp;
  return out;
}

export async function run(ctx) {
  const input = readJsonInput(ctx);
  if (input.error) return { ok: false, error: input.error };
  const err = patchError(input.value);
  if (err) return { ok: false, error: err };
  const patch = toProfilePatch(input.value);
  if (Object.keys(patch).length === 0) return { ok: false, error: 'There is nothing to write' };
  return saveProfilePatch(patch, ctx.dryRun);
}
