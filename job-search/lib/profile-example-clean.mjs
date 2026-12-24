// Takes the example person (Jane Smith in config/profile.example.yml) out of a profile. A new profile starts as a copy of the
// example so its comments are kept, but her links, story, results and pay must never end up in someone's CV or application.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as yaml from 'js-yaml';
import { loadYaml } from './yaml-document.mjs';

const EXAMPLE = join(dirname(fileURLToPath(import.meta.url)), '..', 'config', 'profile.example.yml');

// [section, key, empty value]. OWN is only ever the example's. SHARED can also be a real person's true answer (someone does
// live in the United States). It is emptied in a new profile, and in an older one only while that still holds an OWN value
// (so nobody has cleaned it yet) and the whole GROUP is still the example's, word for word.
const OWN = [
  ['candidate', 'full_name', ''], ['candidate', 'email', ''], ['candidate', 'phone', ''], ['candidate', 'linkedin', ''],
  ['candidate', 'portfolio_url', ''], ['candidate', 'github', ''], ['candidate', 'twitter', ''],
  ['target_roles', 'archetypes', []],
  ['narrative', 'headline', ''], ['narrative', 'exit_story', ''], ['narrative', 'superpowers', []], ['narrative', 'proof_points', []],
  ['cover_letter', 'primary_domain', ''], ['cover_letter', 'language_learning', []],
];
const SHARED = [
  ['candidate', 'location', ''], ['target_roles', 'primary', []],
  ['compensation', 'target_range', ''], ['compensation', 'currency', ''], ['compensation', 'minimum', ''], ['compensation', 'location_flexibility', ''],
  ['location', 'country', ''], ['location', 'city', ''], ['location', 'timezone', ''], ['location', 'visa_status', ''],
  ['location', 'authorized_in', []], ['location', 'needs_sponsorship', null], ['cover_letter', 'notice_period_days', null],
];

const GROUPS = [
  [['location', 'country'], ['location', 'city'], ['location', 'timezone'], ['location', 'visa_status'], ['location', 'authorized_in'], ['location', 'needs_sponsorship'], ['candidate', 'location'], ['cover_letter', 'notice_period_days']],
  [['compensation', 'target_range'], ['compensation', 'currency'], ['compensation', 'minimum'], ['compensation', 'location_flexibility']],
  [['target_roles', 'primary']],
];

const flow = (v) => (v === null ? '' : ` ${JSON.stringify(v)}`);

// Empties "  key:" in a top level section, with the deeper lines that belong to it. A comment on the key's own line goes too.
function emptyKey(lines, section, key, value) {
  const start = lines.findIndex((l) => new RegExp(`^${section}:\\s*(#.*)?$`).test(l));
  if (start < 0) return;
  for (let i = start + 1; i < lines.length && !/^[^\s#]/.test(lines[i]); i++) {
    if (!lines[i].startsWith(`  ${key}:`)) continue;
    let end = i + 1;
    while (end < lines.length && /^ {4,}\S|^ {2}- /.test(lines[end])) end++;
    lines.splice(i, end - i, `  ${key}:${flow(value)}`);
    return;
  }
}

// { source, base, removed }: the text and the parsed document without the example's values. fresh: the whole text is the example.
export function withoutExample(source, base, { fresh = false } = {}) {
  let sample;
  try { sample = loadYaml(readFileSync(EXAMPLE, 'utf8')); } catch { return { source, base, removed: [] }; }
  const isExample = ([s, k]) => sample?.[s]?.[k] !== undefined && isDeepStrictEqual(base?.[s]?.[k], sample[s][k]);
  const hits = (fresh ? [...OWN, ...SHARED] : OWN).filter(isExample);
  if (!fresh && hits.length) {
    const left = new Set(GROUPS.filter((g) => g.filter(([s, k]) => sample?.[s]?.[k] !== undefined).every(isExample)).flat().map(String));
    // Another country or city: the example's own place words cannot be true next to it.
    const abroad = !isExample(['location', 'country']);
    if (abroad || !isExample(['location', 'city'])) left.add('candidate,location');
    if (abroad) for (const x of ['location,city', 'location,timezone', 'cover_letter,notice_period_days']) left.add(x);
    // A minimum in dollars next to another currency is the example's.
    if (!isExample(['compensation', 'currency'])) left.add('compensation,minimum');
    // Someone who set another country never said they may work in the example's. Their own countries mean they answered this part.
    if (abroad && isExample(['location', 'authorized_in'])) for (const k of ['visa_status', 'authorized_in', 'needs_sponsorship']) left.add(`location,${k}`);
    hits.push(...SHARED.filter((x) => left.has(`${x[0]},${x[1]}`) && isExample(x)));
  }
  if (!hits.length) return { source, base, removed: [] };
  const words = (v) => (Array.isArray(v) ? (v.every((x) => typeof x === 'string') ? v.join(', ') : `${v.length} examples`) : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
  const shown = ([s, k]) => `${k.replace(/_/g, ' ')}: ${words(sample[s][k]).replace(/\s+/g, ' ').slice(0, 60)}`;
  const removed = [...hits].reverse().map(shown); // pay, place and work rights first; // with the values, so the person can see on the confirmation page what goes
  const clean = structuredClone(base);
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  for (const [s, k, empty] of hits) { clean[s][k] = structuredClone(empty); emptyKey(lines, s, k, empty); }
  let text = lines.join(eol);
  let same = false;
  try { same = isDeepStrictEqual(loadYaml(text), clean); } catch { same = false; }
  if (!same) text = yaml.dump(clean, { lineWidth: 100, noRefs: true }); // a layout the line edit does not know
  return { source: text, base: clean, removed };
}
