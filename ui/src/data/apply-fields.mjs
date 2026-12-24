// Values for the apply checklist, read only. Contact details come from the candidate, location and availability blocks of profile.yml
// (work rights and relocation only when the user confirmed them); work history and education come from cv.md.
// Nothing else in the profile is read. No pattern here can backtrack: lines are cut and scanned by index.
import { join } from 'node:path';
import { readFile } from '../files.mjs';
import { clean, sections, bulletText, numberedText } from '../md.mjs';
import { parseYaml, trim } from './tiny-yaml.mjs';

const MAX_LINE = 2000;
const SLASHES = '//'; // kept apart so no web address appears as text in the source
const isDigit = (c) => c >= '0' && c <= '9';

// Phone for a form: a leading + kept, then digits only.
export function cleanPhone(v) {
  const s = trim(String(v ?? ''));
  let out = s[0] === '+' ? '+' : '';
  for (const c of s) if (isDigit(c)) out += c;
  return out.length > (out[0] === '+' ? 1 : 0) ? out : '';
}

// Web address for a form: the https scheme added when missing (LinkedIn also www.). Another scheme or any
// space gives ''.
export function cleanUrl(v, { www = false } = {}) {
  const s = trim(String(v ?? ''));
  if (s === '' || /\s/.test(s)) return '';
  const lower = s.toLowerCase();
  if (lower.startsWith(`https:${SLASHES}`) || lower.startsWith(`http:${SLASHES}`)) return s;
  const colon = s.indexOf(':');
  const slash = s.indexOf('/');
  if (colon >= 0 && (slash < 0 || colon < slash) && !isDigit(s[colon + 1] ?? '')) return '';
  let host = s;
  if (www && lower.startsWith('linkedin.com')) host = `www.${s}`;
  return `https:${SLASHES}${host}`;
}

// The lines of the named top-level blocks only, so no other block (compensation, for one) is parsed.
function blockLines(text, names) {
  const out = [];
  let keep = false;
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.length > MAX_LINE ? raw.slice(0, MAX_LINE) : raw;
    const top = line !== '' && line[0] !== ' ' && line[0] !== '\t' && line[0] !== '#' && line[0] !== '-';
    if (top) keep = names.some((n) => line === `${n}:` || line.startsWith(`${n}: `) || line.startsWith(`${n}:\t`));
    if (keep) out.push(line);
  }
  return out;
}

const CONTACT = [
  ['full_name', 'Full name', (v) => v], ['email', 'Email', (v) => v], ['phone', 'Phone', cleanPhone],
  ['location', 'Location', (v) => v], ['linkedin', 'LinkedIn', (v) => cleanUrl(v, { www: true })],
  ['portfolio_url', 'Portfolio', (v) => cleanUrl(v)], ['github', 'GitHub', (v) => cleanUrl(v)],
];

// A one line list as written by the profile form, [a, "b"], as an array of text. Anything else gives [].
function flowList(v) {
  const t = typeof v === 'string' ? trim(v) : '';
  if (t.length < 2 || t[0] !== '[' || !t.endsWith(']')) return [];
  return t.slice(1, -1).split(',').map((x) => trim(x).split('"').join('').split("'").join('')).filter(Boolean).slice(0, 20);
}
const SAMPLE_OF = { full_name: 'contact.full_name', email: 'contact.email', phone: 'contact.phone', linkedin: 'contact.linkedin', portfolio_url: 'contact.portfolio_url', github: 'contact.github' };

// From profile.yml text: [{ key, label, value, copy }] for the fields that have a value, in a fixed order.
// value is as written; copy is cleaned for a form. confirmed (from data/apply-confirmed.mjs) says what the user really saved:
// a value that is still the template's sample text is left out, and the work rights (countries, visa, sponsorship) and
// relocation rows appear only when confirmed.rights or confirmed.relocate is true. Without confirmed, those rows are left out.
export function contactFields(profileText, confirmed = {}) {
  const doc = parseYaml(blockLines(profileText ?? '', ['candidate', 'location', 'availability']));
  const cand = doc.candidate && typeof doc.candidate === 'object' ? doc.candidate : {};
  const loc = doc.location && typeof doc.location === 'object' ? doc.location : {};
  const avail = doc.availability && typeof doc.availability === 'object' ? doc.availability : {};
  const sample = new Set(Array.isArray(confirmed?.example) ? confirmed.example : []);
  const out = [];
  const add = (key, label, value, copy = value) => { if (value !== '' && copy !== '') out.push({ key, label, value, copy }); };
  const text = (o, k) => (typeof o[k] === 'string' ? trim(o[k]) : '');
  for (const [key, label, fix] of CONTACT) {
    if (sample.has(SAMPLE_OF[key]) || (key === 'location' && sample.has('contact.city'))) continue;
    const value = text(cand, key);
    add(key, label, value, value === '' ? '' : fix(value));
  }
  const langs = flowList(cand.languages);
  if (langs.length) add('languages', 'Languages', langs.join(', '));
  add('notice_period', 'Notice period', text(avail, 'notice_period'));
  add('earliest_start', 'Earliest start', text(avail, 'earliest_start'));
  const modes = flowList(loc.work_modes);
  if (modes.length) add('work_modes', 'How you can work', modes.join(', '));
  if (confirmed?.rights === true) {
    const countries = flowList(loc.authorized_in);
    if (countries.length) add('authorized_in', 'May work in', countries.join(', '));
    add('visa_status', 'Visa status', text(loc, 'visa_status'));
    if (text(loc, 'needs_sponsorship') === 'true' || text(loc, 'needs_sponsorship') === 'false') add('needs_sponsorship', 'Needs visa sponsorship', text(loc, 'needs_sponsorship') === 'true' ? 'Yes' : 'No');
  }
  if (confirmed?.relocate === true && (text(loc, 'willing_to_relocate') === 'true' || text(loc, 'willing_to_relocate') === 'false')) {
    add('willing_to_relocate', 'Would relocate', text(loc, 'willing_to_relocate') === 'true' ? 'Yes' : 'No');
  }
  return out;
}

const WORK = new Set(['experience', 'work experience', 'professional experience', 'employment history', 'work history']);
const plain = (s) => clean(s.length > MAX_LINE ? s.slice(0, MAX_LINE) : s).split('**').join('');

// A heading's name for matching: marks removed, and Pandoc's "[Name]{.smallcaps}" read as "Name".
function headName(title) {
  let t = plain(title);
  const open = t.indexOf(']{');
  if (open >= 0 && t.endsWith('}')) t = t.slice(0, open);
  return (t[0] === '[' ? t.slice(1) : t).trim().toLowerCase();
}

// One block of body lines as plain text: Markdown marks and links removed, list marks turned into "- ",
// nested items flattened, blank lines dropped.
function bodyText(body) {
  const out = [];
  for (const raw of body.split('\n')) {
    const line = raw.length > MAX_LINE ? raw.slice(0, MAX_LINE) : raw;
    if (trim(line) === '') continue;
    const item = bulletText(line) ?? numberedText(line);
    const t = plain(item ?? line);
    if (t !== '') out.push(item === null ? t : `- ${t}`);
  }
  return out.join('\n');
}

// From cv.md text: { work: [{ title, text }], education: { title, text } | null }. Work is one block per
// level 3 heading under the Experience section (several accepted names); Education is the whole level 2
// section that starts with "Education".
export function cvBlocks(cvText) {
  const all = sections(cvText ?? '');
  const work = [];
  let education = null;
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    if (s.level !== 2) continue;
    const name = headName(s.title);
    const kids = [];
    for (let k = i + 1; k < all.length && all[k].level > 2; k++) kids.push(all[k]);
    if (WORK.has(name)) {
      for (const c of kids) if (c.level === 3) work.push({ title: plain(c.title), text: bodyText(c.body) });
    } else if (name.startsWith('education') && education === null) {
      const parts = [bodyText(s.body), ...kids.map((c) => [plain(c.title), bodyText(c.body)].filter(Boolean).join('\n'))].filter(Boolean);
      education = { title: plain(s.title), text: parts.join('\n') };
    }
  }
  return { work, education };
}

const readState = (path) => {
  const r = readFile(path);
  return r.state === 'ok' ? { state: 'ok', text: r.text } : { state: r.state };
};

// Reads both files under {DATA}/career. Each part is { state: 'ok' | 'missing' | 'too-big', ... }.
export function readApplyFields(dataDir, confirmed = {}) {
  const profile = readState(join(dataDir, 'career', 'config', 'profile.yml'));
  const cv = readState(join(dataDir, 'career', 'cv.md'));
  return {
    profile: profile.state === 'ok' ? { state: 'ok', fields: contactFields(profile.text, confirmed) } : profile,
    cv: cv.state === 'ok' ? { state: 'ok', ...cvBlocks(cv.text) } : cv,
  };
}
