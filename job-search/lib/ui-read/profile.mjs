// Adapted from the job-search web dashboard.
// ui-read profile [--name pay|apply] --json: the profile fields Settings shows. Pay is included only with "--name pay".
// "--name apply" returns every answer an application form asks for, plus "example": the fields that still hold
// the sample value from config/profile.example.yml (so they count as not filled).
// Yes or no answers are never listed, because false is a real answer.
import { readFileSync } from 'node:fs';
import { loadYaml } from '../yaml-document.mjs';
import { getJobSearchRoot, getProfilePath } from '../../path-resolver.mjs';
import { isObj, readOrNull, CODE_DIR } from '../ui-setup-common.mjs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const text = (v) => (typeof v === 'string' ? v : '');

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const bool = (v) => (typeof v === 'boolean' ? v : null);
const block = (p, name) => (isObj(p[name]) ? p[name] : {});

// The application answers of one profile document, in the shape the Getting ready page reads.
function applyView(p) {
  const c = block(p, 'candidate'); const l = block(p, 'location'); const a = block(p, 'availability');
  const m = block(p, 'compensation'); const t = block(p, 'target_roles'); const q = block(p, 'application_answers');
  return {
    contact: { full_name: text(c.full_name), email: text(c.email), phone: text(c.phone), city: text(l.city), country: text(l.country), linkedin: text(c.linkedin), github: text(c.github), portfolio_url: text(c.portfolio_url) },
    rights: { authorized_in: list(l.authorized_in), visa_status: text(l.visa_status), needs_sponsorship: bool(l.needs_sponsorship) },
    availability: { notice_period: text(a.notice_period), earliest_start: text(a.earliest_start) },
    pay: { target_range: text(m.target_range), currency: text(m.currency), current: text(m.current) },
    where: { work_modes: list(l.work_modes), cities: list(l.cities), willing_to_relocate: bool(l.willing_to_relocate) },
    languages: list(c.languages),
    targets: { roles: list(t.primary), seniority: text(t.seniority), avoid_industries: list(t.avoid_industries) },
    answers: { heard_about_us: text(q.heard_about_us), driving_licence: text(q.driving_licence), travel: text(q.travel), eeo_default: text(q.eeo_default) },
    cover: { tone: text(block(p, 'cover_letter').tone) },
  };
}

function exampleFields(view) {
  let sample = {};
  try { const v = loadYaml(readOrNull(join(CODE_DIR, 'config', 'profile.example.yml')) ?? ''); sample = isObj(v) ? applyView(v) : {}; } catch { return []; }
  const out = [];
  for (const [group, fields] of Object.entries(view)) {
    if (!isObj(fields)) continue;
    for (const [key, value] of Object.entries(fields)) {
      const s = sample[group]?.[key];
      const empty = typeof value === 'boolean' || value === null || value === '' || (Array.isArray(value) && value.length === 0);
      if (!empty && isDeepStrictEqual(value, s)) out.push(`${group}.${key}`);
    }
  }
  return out;
}

export async function run(ctx) {
  const file = getProfilePath(getJobSearchRoot());
  let doc = null;
  try { doc = loadYaml(readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') return { ok: false, error: 'The profile file could not be read as YAML' };
  }
  if (doc !== null && !isObj(doc)) return { ok: false, error: 'The profile file must hold named settings' };
  const p = doc ?? {};
  const c = isObj(p.candidate) ? p.candidate : {};
  const roles = isObj(p.target_roles) && Array.isArray(p.target_roles.primary) ? p.target_roles.primary.filter((r) => typeof r === 'string') : [];
  const out = { ok: true, exists: doc !== null, name: text(c.full_name), email: text(c.email), location: text(c.location), roles };
  if (ctx.args.includes('pay')) {
    const comp = isObj(p.compensation) ? p.compensation : {};
    out.pay = { range: text(comp.target_range), currency: text(comp.currency), remote: text(comp.location_flexibility) };
  }
  if (ctx.args.includes('apply')) {
    out.apply = applyView(p);
    out.example = exampleFields(out.apply);
  }
  return out;
}
