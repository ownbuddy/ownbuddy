// Loads what the checks need from outside the rules: the repo root, the data
// folder, the founder's private identifiers and the reviewed allowlist.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCompanies, buildPrivate, parseAllowlist, parseTrackerCompanies } from './rules.mjs';

export function repoRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
}

/** {DATA}: OWNBUDDY_DATA_DIR if set, otherwise the data folder inside the repo. */
export function dataDir(root) {
  return process.env.OWNBUDDY_DATA_DIR || (process.env.NODE_TEST_CONTEXT ? '' : process.env.LIFE_OPS_DATA_DIR) || join(root, 'data');
}

// Reads the few contact fields from profile.yml without a YAML dependency.
// Only `key: "value"` lines are read; anything fancier is ignored.
function readProfile(file) {
  const out = { emails: [], phones: [], linkedin: '' };
  if (!existsSync(file)) return out;
  const text = readFileSync(file, 'utf8');
  const val = (key) => {
    const m = text.match(new RegExp(`^\\s*${key}:\\s*["']?([^"'\\n#]+)["']?`, 'm'));
    return m ? m[1].trim() : '';
  };
  if (val('email')) out.emails.push(val('email'));
  if (val('phone')) out.phones.push(val('phone'));
  const li = val('linkedin').match(/linkedin\.com\/in\/([^/\s]+)/i);
  if (li) out.linkedin = `linkedin.com/in/${li[1]}`;
  // alternate_emails list items
  const alt = text.match(/^\s*alternate_emails:\s*\n((?:\s*-\s*.+\n?)+)/m);
  if (alt) for (const m of alt[1].matchAll(/-\s*["']?([^"'\n]+)["']?/g)) out.emails.push(m[1].trim());
  return out;
}

export function loadContext(root = repoRoot()) {
  const data = dataDir(root);
  const careerData = process.env.JOB_SEARCH_DATA_DIR || join(data, 'career');
  const profile = readProfile(join(careerData, 'config', 'profile.yml'));
  const extraFile = join(data, 'private-patterns.txt');
  const extra = existsSync(extraFile) ? readFileSync(extraFile, 'utf8').split('\n') : [];
  const allowFile = join(root, '.githooks', 'allowlist.txt');
  const allow = existsSync(allowFile) ? parseAllowlist(readFileSync(allowFile, 'utf8')) : new Set();
  const ownersFile = join(root, '.githooks', 'known-github-owners.txt');
  const owners = existsSync(ownersFile) ? new Set([...parseAllowlist(readFileSync(ownersFile, 'utf8'))].map((o) => o.trim().toLowerCase())) : null;
  const warnings = [];
  if (!profile.emails.length && !extra.some((l) => l.trim() && !l.trim().startsWith('#'))) {
    warnings.push(`No private identifiers found in ${data} (profile.yml or private-patterns.txt). Your own details are not being checked.`);
  }
  // Company names from the tracker; skipped silently when there is no tracker.
  const tracker = join(careerData, 'data', 'applications.md');
  const allowCo = join(careerData, 'check-allow-companies.txt');
  const companies = existsSync(tracker)
    ? buildCompanies(parseTrackerCompanies(readFileSync(tracker, 'utf8')), existsSync(allowCo) ? readFileSync(allowCo, 'utf8') : '')
    : [];
  return { root, data, companies, priv: buildPrivate({ ...profile, extra }), allow, owners, warnings };
}
