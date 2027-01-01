// What a job score needs before it starts: a CV and a profile to compare the posting with, and the roles the person
// wants. Without the files Claude would read the posting, use the person's plan, and only then say that they are missing.
// Without roles the job would be measured against nothing the person ever said.
import { careerFile } from '../files.mjs';
import { withoutComments } from '../text.mjs';
import { sectionState, scanHeadings, profileTemplate, profileExample } from '../run/scripts.mjs';

const filled = (dataDir, name) => { try { return Boolean(String(careerFile(dataDir, name) ?? '').trim()); } catch { return true; } }; // too big to read is still there

// The lines of the Your Target Roles section: comments, empty lines and the dashes under a table head left out, cells trimmed.
function roleLines(md) {
  const part = scanHeadings(md).heads.filter((h) => h.heading === '## Your Target Roles').pop();
  if (!part) return [];
  return withoutComments(md.slice(part.bodyStart, part.end)).split('\n').map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.startsWith('|') ? l.split('|').map((c) => c.trim()).join('|') : l))
    .filter((l) => !/^[|:-]+$/.test(l));
}

// True when modes/_profile.md holds roles of the person's own. The shipped sample table, unchanged, is nobody's.
function ownInPlan(md) {
  const template = profileTemplate();
  if (sectionState(md, template).find((s) => s.id === 'targetRoles')?.state !== 'filled') return false; // missing, sample, or left out
  const mine = roleLines(md);
  const sample = roleLines(template);
  const rows = (lines) => lines.filter((l) => l.startsWith('|')).length;
  // A line of their own, or a table with some sample rows taken out. A table head alone says nothing.
  return mine.some((l) => !sample.includes(l)) || (rows(mine) > 1 && rows(mine) !== rows(sample));
}

const NOTHING = /^(?:|\[\s*\]|\{\s*\}|~|null|Null|NULL|""|'')$/;
const bare = (v) => v.replace(/(^|\s)#.*$/, '').trim();

// True when config/profile.yml names a role under target_roles (primary or archetypes). A small line reader for that block
// only, because tiny-yaml cannot read a list inside a map. Whatever it cannot understand counts as roles: a person is
// never stopped by this reader.
function rolesInProfile(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  const at = lines.findIndex((l) => /^(["']?)target_roles\1\s*:(\s|$)/.test(l));
  if (at < 0) { // none written, or written some other way: a text without one plain "key:" line is not understood at all
    return lines.some((l) => bare(l).includes('target_roles')) || (lines.length > 0 && !lines.some((l) => /^(["']?)[\w-]+\1\s*:/.test(l)));
  }
  if (!NOTHING.test(bare(lines[at].slice(lines[at].indexOf(':') + 1)))) return true;
  let depth = null;
  let wanted = null; // is the key above primary or archetypes? null before the first key
  for (const line of lines.slice(at + 1)) {
    if (/^[^\s-]/.test(line)) break; // the next part of the file
    const indent = line.length - line.trimStart().length;
    const t = line.trim();
    depth ??= indent;
    if (indent < depth) return true;
    if (indent === depth && !t.startsWith('-')) {
      const pair = /^(["']?)([A-Za-z0-9_-]+)\1\s*:(\s.*|)$/.exec(t);
      if (!pair) return true;
      wanted = pair[2] === 'primary' || pair[2] === 'archetypes';
      if (wanted && !NOTHING.test(bare(pair[3]))) return true;
    } else if (wanted === null) {
      return true; // target_roles is itself a list, or something odd
    } else if (wanted && !NOTHING.test(bare(t.replace(/^-(\s|$)/, '')))) {
      return true;
    }
  }
  return false;
}

// True when config/profile.yml is the shipped sample, copied and never changed: its name and roles are nobody's.
export function sampleProfile(dataDir) {
  const plain = (t) => String(t ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  try {
    const own = plain(careerFile(dataDir, 'config/profile.yml'));
    return own !== '' && own === plain(profileExample());
  } catch { return false; }
}

function hasRoles(dataDir) {
  try {
    return ownInPlan(String(careerFile(dataDir, 'modes/_profile.md') ?? '')) || (!sampleProfile(dataDir) && rolesInProfile(String(careerFile(dataDir, 'config/profile.yml') ?? '')));
  } catch { return true; } // unreadable is not the same as empty
}

// '' when a score can start, or what is missing: 'cv', 'profile' or 'roles'.
export function scoreNeeds(dataDir) {
  if (!filled(dataDir, 'cv.md')) return 'cv';
  if (!filled(dataDir, 'config/profile.yml')) return 'profile';
  return hasRoles(dataDir) ? '' : 'roles';
}
export const NEED_TEXT = Object.freeze({
  cv: 'Add your CV first. A job is scored against your CV, so nothing was started and nothing was charged.',
  profile: 'Fill in your profile first. A job is scored against your profile, so nothing was started and nothing was charged.',
  roles: 'Say which roles you want first. A job is scored against them, so nothing was started and nothing was charged.',
});
export const NEED_PAGE = Object.freeze({ cv: '/career/cv?need=cv', profile: '/getting-ready?need=profile', roles: '/getting-ready?need=roles' });
