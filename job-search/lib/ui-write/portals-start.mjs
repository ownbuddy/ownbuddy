// ui-write command "portals-start": make the first portals.yml (job boards list) from the profile.
// Usage: portals-start [--dry-run] --json
// The template is copied with its companies; only the title words come from the target roles and the places from the profile.
// An existing file is never touched.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getJobSearchRoot } from '../../path-resolver.mjs';
import { buildPortals } from '../../onboard-write.mjs';
import { loadYaml } from '../yaml-document.mjs';
import { loadProfile, writeWithBackup } from '../ui-setup-common.mjs';
import { withoutExample } from '../profile-example-clean.mjs';

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'portals.example.yml');
const LEVEL = /\b(senior|sr|junior|jr|staff|principal|lead|mid|middle|entry[ -]level|working student|intern)\b\.?/gi;

// Employers write "Developer" or "Engineer" for the same software job. "Sales Engineer" or "Business Developer" are other jobs.
const SOFTWARE = /\b(software|back[- ]?end|front[- ]?end|full[- ]?stack|web|mobile|android|ios|python|java|javascript|typescript|golang|ruby|php|rust|scala|kotlin|swift|django|react|angular|vue|node(\.js)?)\b|c\+\+|c#|\.net\b/i;
const NOT_SOFTWARE = /\b(sales|business|real[- ]estate)\b/i;
const PAIR = /\b(developer|engineer)\b/i;
const other = (word) => {
  if (!SOFTWARE.test(word) || NOT_SOFTWARE.test(word) || !PAIR.test(word)) return null;
  return word.replace(PAIR, (m) => {
    const swap = /^d/i.test(m) ? 'engineer' : 'developer';
    return m[0] === m[0].toUpperCase() ? swap[0].toUpperCase() + swap.slice(1) : swap;
  });
};

// "Senior Backend Engineer (Python)" finds more jobs as "Backend Engineer": the level is not part of the search.
export function titleWords(roles) {
  const out = [];
  for (const role of Array.isArray(roles) ? roles : []) {
    if (typeof role !== 'string') continue;
    const full = role.replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    const short = full.replace(LEVEL, ' ').replace(/\s+/g, ' ').replace(/^[\s,/-]+|[\s,/-]+$/g, '');
    const word = short.length >= 3 ? short : full;
    for (const w of [word, other(word)]) if (w && !out.some((o) => o.toLowerCase() === w.toLowerCase())) out.push(w);
  }
  return out;
}

const place = (v) => (typeof v === 'string' && v.trim() && !/^(remote|hybrid|anywhere|on-?site)$/i.test(v.trim()) ? [v.trim()] : []);

export async function run(ctx) {
  const file = join(getJobSearchRoot(), 'portals.yml');
  if (existsSync(file)) return { ok: true, changed: false, sentence: 'You already have a job boards list, so nothing was changed.' };
  const profile = loadProfile();
  if (profile.error) return { ok: false, error: profile.error };
  const mine = profile.seeded ? {} : withoutExample(profile.source, profile.base).base;
  const positive = titleWords(mine.target_roles?.primary);
  if (!positive.length) return { ok: false, error: 'Add your target roles in Getting ready first. The list is made from them.' };
  const countries = place(mine.location?.country);
  const cities = place(mine.location?.city);
  const template = readFileSync(TEMPLATE, 'utf8');
  const text = buildPortals(template, { portals: { positive, negative: [], countries, cities, max_posting_age_days: 45, experience_filter: null } });
  const made = loadYaml(text);
  if (JSON.stringify(made?.title_filter?.positive) !== JSON.stringify(positive)) return { ok: false, error: 'The job boards list could not be made safely, so nothing was written.' };
  const companies = Array.isArray(made.tracked_companies) ? made.tracked_companies.filter((c) => c?.enabled !== false).length : 0;
  const where = [...cities, ...countries].join(', ');
  const sentence = `${companies} companies to start with, jobs with ${positive.join(' or ')} in the title${where ? `, in ${where}` : ''}.`;
  if (ctx.dryRun) return { ok: true, dryRun: true, changed: true, sentence };
  // checked again under the lock: a list that appeared in the meantime is never overwritten
  const w = writeWithBackup(file, (current) => (current === null ? text : { error: 'A job boards list was made in the meantime, so nothing was changed.' }));
  if (!w.ok) return { ok: false, error: w.error };
  return { ok: true, changed: true, companies, sentence };
}
