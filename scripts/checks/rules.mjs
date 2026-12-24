// Shared rules for the ownbuddy commit and push checks.
//
// Two questions are answered here, with no git and no file system access so
// the rules can be tested on their own:
//   1. Is this repo path a place where personal data lives?  (blockedPath)
//   2. Does this added line carry a secret or personal detail? (scanLine)
//
// Personal data belongs in the data folder outside the repo (see CLAUDE.md,
// "Where personal data lives"). These checks are the fence that stops it
// reaching a commit by mistake.

import { createHash } from 'node:crypto';

// Paths that hold personal data. Matched against repo-relative paths with
// forward slashes.
export const BLOCKED_PATHS = [
  [/^reminders\.md$/, 'the reminder list'],
  [/^(life-ops|ownbuddy)-data\//, 'the personal data folder'],
  [/^data\//, 'the personal data folder'],
  [/^(letters|expenses|people|notes)\/data\//, 'module personal data'],
  [/^job-search\/learning\/(index\.md$|questions\/|topics\/)/, 'learning answers'],
  [/(^|\/)\.env(\.[^/]+)?$/, 'an environment file with secrets'],
  [/\.(pem|key|p12|pfx|keystore)$/i, 'a key or certificate file'],
  // Document files are where letters, CVs, statements and contracts live, and
  // the text scan cannot read inside them. None ships with the code.
  [/\.(pdf|docx?|xlsx?|odt|ods|rtf|pages|numbers|key|heic|heif|eml|msg|vcf)$/i, 'a document file (scan cannot read inside it)'],
  [/^job-search\/(cv\.md|article-digest\.md|voice-dna\.md|portals\.yml|\.job-search-data|plugins\.lock|opencode\.json)$/, 'job-search personal layer'],
  [/^job-search\/cv\.md\./, 'a CV backup'],
  [/^job-search\/config\/(profile\.yml|cv-facts\.json|benchmarks\.yml|plugins\.yml|local-paths\.txt|system-overlay\.txt)$/, 'job-search personal config'],
  [/^job-search\/modes\/_(profile|custom|brief)\.md$/, 'job-search personal mode file'],
  [/^job-search\/(data|reports|output|jds|documents|interview-prep|writing-samples|\.job-search-web|plugins\.local)\//, 'job-search personal folder'],
  [/^job-search\/batch\/(tracker-additions|logs|tmp)\//, 'job-search batch output'],
  [/^job-search\/batch\/batch-(state|input)/, 'job-search batch state'],
  [/^job-search\/\.claude\/skills\/(?!job-search\/)/, 'a personal interview skill (lives in {DATA}/career/claude-skills/)'],
];

// Shipped scaffolding inside personal folders: empty placeholders and the
// READMEs that explain each folder. These are code, not data.
export const ALLOWED_PATHS = [
  /(^|\/)\.gitkeep$/,
  /(^|\/)\.env\.example$/,
  /^job-search\/(documents|writing-samples|interview-prep\/sessions)\/README\.md$/,
];

/** Returns the reason a path is blocked, or null when it may be committed. */
export function blockedPath(path) {
  const p = path.replace(/\\/g, '/');
  if (hasOldName(p)) return 'the name of an earlier project';
  if (ALLOWED_PATHS.some((re) => re.test(p))) return null;
  for (const [re, why] of BLOCKED_PATHS) if (re.test(p)) return why;
  return null;
}

// Secret shapes. High precision on purpose: gitleaks runs as well and covers
// the long tail.
export const SECRET_PATTERNS = [
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'an Anthropic API key'],
  [/\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/, 'an OpenAI style API key'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/, 'a GitHub token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google API key'],
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/, 'a private key'],
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// International phone numbers only (+country code): local digit runs are far
// too common in code (ids, dates, prices) to scan without drowning in noise.
const PHONE_RE = /\+\d{1,3}[ .\/-]?\(?\d{1,4}\)?(?:[ .\/-]?\d{2,5}){1,4}/g;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/gi;

// Domains reserved for examples (RFC 2606 and 6761) and the GitHub no-reply
// form, which exists so people can commit without exposing an address.
const SAFE_EMAIL_DOMAIN = /(^|\.)(example(\.(com|org|net|[a-z]{2,3}))?|test|invalid|localhost|users\.noreply\.github\.com)$/i;

// IBAN length per country (SWIFT IBAN registry), for the countries most
// likely to appear. A random hash or base64 run passes mod 97 once in 97
// tries; the exact length for a real country code rules almost all out.
const IBAN_LENGTH = {
  AD: 24, AE: 23, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26,
  IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28,
  PT: 25, RO: 24, SA: 24, SE: 24, SI: 19, SK: 24, SM: 27, TR: 26, UA: 29,
};

/** IBAN check: one letter case, known country, exact length, mod 97 (ISO 13616). */
export function validIban(raw) {
  const compact = raw.replace(/ /g, '');
  if (/[a-z]/.test(compact) && /[A-Z]/.test(compact)) return false; // mixed case: not an IBAN
  const s = compact.toUpperCase();
  if (IBAN_LENGTH[s.slice(0, 2)] !== s.length) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

const digits = (s) => s.replace(/\D/g, '');

// The name this project had before it was Ownbuddy must never come back. The name itself is not written here (this file
// would then hold it): only its shape, to find candidates fast, and the fingerprint that confirms one.
const OLD_NAME_SHAPE = /(?=(c[a-z]{4}r[-_. /]{0,3}o[a-z]s))/gi;
const OLD_NAME_SHA256 = '13c7a7e34ad6104c005fc43ea868a042c9b25cff0b872216f32ff0b8c2d790b8';
const isOldName = (s) => createHash('sha256').update(s.toLowerCase().replace(/[^a-z]/g, '')).digest('hex') === OLD_NAME_SHA256;
/** True when the text holds the earlier project name, in any case and with or without a separator. */
export function hasOldName(text) {
  for (const m of String(text).matchAll(OLD_NAME_SHAPE)) if (isOldName(m[1])) return true;
  return false;
}

// Links to other people's GitHub repositories. Allowed owners, one per line, are in .githooks/known-github-owners.txt.
// Tests and examples use made-up addresses, and the notices file is the one place for credits, so those are left out.
const GITHUB_LINK = /(?:github\.com|raw\.githubusercontent\.com|api\.github\.com\/repos|codeload\.github\.com)\/([A-Za-z0-9][A-Za-z0-9-]*)\/[A-Za-z0-9_.-]+/gi;
const NOT_AN_OWNER = new Set(['orgs', 'users', 'repos', 'search', 'settings', 'sponsors', 'topics', 'features', 'login', 'apps', 'marketplace', 'repositories']);
export const LINK_RULE_SKIP_PATHS = [/(^|\/)(tests?|test-fixtures|fixtures|examples)\//, /\.test\.mjs$/, /^THIRD-PARTY-NOTICES\.md$/, /(^|\/)test-all\.mjs$/];
/** Owners linked in a line that are not on the list. */
export function foreignRepos(line, owners) {
  const out = [];
  for (const m of line.matchAll(GITHUB_LINK)) {
    const owner = m[1].toLowerCase();
    if (!NOT_AN_OWNER.has(owner) && !owners.has(owner)) out.push(m[0]);
  }
  return out;
}

// The IBAN pattern is greedy: "AT61 1904 3002 3457 3201 2024 next" swallows the
// next word. Try the whole match, then shorter prefixes, before giving up.
function ibanPrefix(raw) {
  const parts = raw.trim().split(/ +/);
  if (parts.length > 1) {
    for (let n = parts.length; n >= 3; n--) {
      const cand = parts.slice(0, n).join(' ');
      if (validIban(cand)) return cand;
    }
    return null;
  }
  const s = parts[0];
  for (let len = Math.min(34, s.length); len >= 15; len--) if (validIban(s.slice(0, len))) return s.slice(0, len);
  return null;
}

/**
 * The founder's own identifiers, taken from the private data folder, never
 * from the repo. `profile` is the parsed subset of career profile.yml;
 * `extra` is free-form lines from {DATA}/private-patterns.txt.
 */
export function buildPrivate({ emails = [], phones = [], linkedin = '', extra = [] } = {}) {
  const literals = [];
  for (const e of emails) if (e) literals.push({ text: e.toLowerCase(), label: 'your email address' });
  if (linkedin) literals.push({ text: linkedin.toLowerCase(), label: 'your LinkedIn profile' });
  for (const x of extra) {
    const t = x.trim();
    if (t && !t.startsWith('#')) literals.push({ text: t.toLowerCase(), label: 'an entry from private-patterns.txt' });
  }
  // Last 9 digits: survives any spacing, dashes, or a +49 versus 0 prefix.
  const phoneTails = phones.map(digits).filter((d) => d.length >= 9).map((d) => d.slice(-9));
  return { literals, phoneTails };
}

/**
 * Scans one added line. Returns a list of { kind, label, value } findings.
 * `value` is masked for the founder's own identifiers so the hook output
 * never repeats them.
 */
export function scanLine(line, { priv = { literals: [], phoneTails: [] }, allow = new Set(), companies = [] } = {}) {
  const found = [];
  const lower = line.toLowerCase();

  if (hasOldName(line)) found.push({ kind: 'name', label: 'the name of an earlier project', value: '(hidden)' });

  for (const { text, label } of priv.literals) {
    if (text && lower.includes(text)) found.push({ kind: 'private', label, value: '(hidden)' });
  }
  if (priv.phoneTails.length) {
    const lineDigits = digits(line);
    for (const tail of priv.phoneTails) {
      if (lineDigits.includes(tail)) found.push({ kind: 'private', label: 'your phone number', value: '(hidden)' });
    }
  }

  for (const c of companies) {
    if (c.re.test(line)) found.push({ kind: 'private', label: 'a company name from your job tracker', value: c.name });
  }

  for (const [re, label] of SECRET_PATTERNS) {
    const m = line.match(re);
    if (m && !allow.has(m[0])) found.push({ kind: 'secret', label, value: mask(m[0]) });
  }

  for (const m of line.matchAll(IBAN_RE)) {
    const iban = ibanPrefix(m[0]);
    if (iban && !allow.has(iban) && !allow.has(m[0])) found.push({ kind: 'pii', label: 'an IBAN (bank account)', value: mask(iban) });
  }

  for (const m of line.matchAll(EMAIL_RE)) {
    const email = m[0];
    const domain = email.split('@')[1];
    if (SAFE_EMAIL_DOMAIN.test(domain) || allow.has(email) || allow.has(email.toLowerCase())) continue;
    if (priv.literals.some((l) => l.text === email.toLowerCase())) continue; // already reported, hidden
    found.push({ kind: 'pii', label: 'an email address', value: email });
  }

  for (const m of line.matchAll(PHONE_RE)) {
    const num = m[0].trim();
    if (digits(num).length < 8 || allow.has(num)) continue;
    if (/^\+0/.test(num)) continue; // no country code starts with 0: a placeholder
    if (priv.phoneTails.some((t) => digits(num).includes(t))) continue; // already reported, hidden
    found.push({ kind: 'pii', label: 'a phone number', value: num });
  }

  return found;
}

function mask(s) {
  return s.length <= 8 ? '****' : `${s.slice(0, 4)}…${s.slice(-2)}`;
}

/** Reads an allowlist file body: one exact string per line, # for comments. */
export function parseAllowlist(text) {
  return new Set(
    text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() && !l.trimStart().startsWith('#')),
  );
}

/**
 * Reads the "What failed (N in M places)" summary that job-search test-all.mjs
 * prints at the end, and returns { total, places: Map(place -> failure count) }.
 * A place is a test file (or test-all.mjs for its inline sections). Comparing
 * places and counts, not message text, keeps the result stable across
 * checkout paths, temp folders and timings. Returns null when there is no
 * summary (a clean run prints none, so check the Results line too).
 */
export function parseFailureSummary(log) {
  const text = log.replace(/\x1b\[[0-9;]*m/g, '');
  const heads = [...text.matchAll(/What failed \((\d+) in (\d+) places?\)/g)];
  if (!heads.length) return null;
  const head = heads[heads.length - 1]; // the final recap, not a child suite's echo
  const body = text.slice(head.index).split('\n').slice(1);
  const places = new Map();
  let cur = null;
  for (const line of body) {
    const place = line.match(/^ {2}\u2022 (.+?)\s*$/);
    if (place) { cur = place[1]; places.set(cur, 0); continue; }
    if (!cur) continue;
    if (/^={5,}/.test(line) || /Results:/.test(line)) break;
    const more = line.match(/^ {6}\u2026 and (\d+) more/);
    if (more) { places.set(cur, places.get(cur) + Number(more[1])); continue; }
    if (/^ {6}rerun:/.test(line)) continue;
    if (/^ {6}\S/.test(line)) places.set(cur, places.get(cur) + 1);
  }
  const total = Number(head[1]);
  let counted = 0;
  for (const c of places.values()) counted += c;
  // The recap lists at most 30 places; when places are hidden, or counts do
  // not add up, the comparison cannot be trusted.
  const complete = places.size === Number(head[2]) && counted === total;
  return { total, places, complete };
}

/** Reads the "N passed, M failed" Results line. */
export function parseResults(log) {
  const all = [...log.matchAll(/Results: (\d+) passed, (\d+) failed([^\n]*)/g)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  return { passed: Number(m[1]), failed: Number(m[2]), suiteFailed: /plus failures/.test(m[3]) };
}

/** Known-failure file: "count<TAB>place" lines, # comments. */
export function parseKnownFailures(text) {
  const places = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [count, place] = line.split('\t');
    if (!place || Number.isNaN(Number(count))) throw new Error(`known-test-failures.txt: bad line "${line}" (want count<TAB>place)`);
    places.set(place.trim(), Number(count));
  }
  return places;
}

/** Failures that are new compared with the known list. */
export function newFailures(current, known) {
  const out = [];
  for (const [place, count] of current) {
    const was = known.get(place) ?? 0;
    if (count > was) out.push({ place, count, was });
  }
  return out;
}

// Company names from the founder's job tracker are personal data too: they
// show where the founder applies. Words below are generic, ATS or big-platform
// names that legitimately appear in code and docs, so they are never blocked.
// Extend this list, or add one name per line to {DATA}/career/check-allow-companies.txt.
export const COMPANY_STOPLIST = [
  'Company', 'Google', 'Amazon', 'Microsoft', 'Apple', 'Meta', 'Ashby', 'Lever',
  'Greenhouse', 'Workday', 'Personio', 'Remote', 'Enter', 'LinkedIn', 'Notion',
  'Linear', 'Stripe', 'GitHub', 'OpenAI', 'Anthropic',
];

export const MIN_COMPANY_LENGTH = 4;

/** Splits one markdown table row into trimmed cells. */
function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/**
 * Reads company names from the tracker markdown table. The column is found by
 * its header "Company" (any position, any case); rows of other tables or
 * without that column are ignored. Returns a de-duplicated list.
 */
export function parseTrackerCompanies(text) {
  const names = new Set();
  let col = -1;
  for (const line of text.split('\n')) {
    if (!line.trim().startsWith('|')) { col = -1; continue; }
    const cells = tableCells(line);
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue; // separator row
    const head = cells.findIndex((c) => c.toLowerCase() === 'company');
    if (head >= 0) { col = head; continue; }
    if (col >= 0 && cells[col]) names.add(cells[col].replace(/\*\*|`/g, '').trim());
  }
  return [...names];
}

/**
 * Builds the company rule: names of 4 or more characters, minus the stop-list
 * and the allow list (names, one per line, # comments). Matching is
 * case-sensitive and whole-word, so "Acmecorp" does not hit "Acmecorporation".
 */
export function buildCompanies(names = [], allowText = '', stop = COMPANY_STOPLIST) {
  const skip = new Set([...stop, ...parseAllowlist(allowText)].map((n) => n.trim()));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  for (const n of new Set(names.map((x) => x.trim()))) {
    if ([...n].length < MIN_COMPANY_LENGTH || skip.has(n)) continue;
    out.push({ name: n, re: new RegExp(`(?<![\\p{L}\\p{N}_])${esc(n)}(?![\\p{L}\\p{N}_])`, 'u') });
  }
  return out;
}

// The job-search code, docs and test fixtures name many real
// employers on purpose (portal lists, examples). The founder's personal files
// there are already blocked by path, so the company rule skips this folder.
export const COMPANY_RULE_SKIP_PATHS = [/^job-search\//];
