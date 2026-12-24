// @ts-check
/**
 * lib/employers-list.mjs: the founder's own employer list.
 *
 * A small list of employers in Germany: Berlin first, plus companies that hire
 * remote roles open to Germany. Companies outside Germany are not listed.
 *
 *   template (tracked)  config/employers.example.yml
 *   real list (private) {DATA_ROOT}/employers.yml   (a user-layer file)
 *
 * One entry per employer: a name, the address of its job board (careers_url)
 * and where it hires (where). The board's system and id are read back from the
 * address by parseBoardUrl(), so nobody types them twice. A missing file is an
 * empty list, never an error. No network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as yaml from 'js-yaml';
import { loadYaml } from './yaml-document.mjs';
import { boardIdentity, parseBoardUrl } from './board-url-parse.mjs';

export const EMPLOYERS_FILE = 'employers.yml';

/** Where an employer hires: Berlin, or remote roles open to Germany. */
export const WHERE_VALUES = Object.freeze(['berlin', 'germany-remote']);

export const NAME_MAX = 80;

/**
 * @typedef {{name: string, careers_url: string, where: string, note?: string,
 *   ats: string, board: string, region?: string, workday_host?: string}} Employer
 */

/** Where the real list lives, under the data root. */
export const employersPath = (/** @type {string} */ dataRoot) => join(dataRoot, EMPLOYERS_FILE);

/**
 * Read the text of an employers.yml. Every entry that is wrong is reported with
 * its position; the good entries are still returned.
 * @param {string} text
 * @returns {{employers: Employer[], problems: string[]}}
 */
export function parseEmployers(text) {
  /** @type {Employer[]} */
  const employers = [];
  /** @type {string[]} */
  const problems = [];
  // An empty file, or one with only comments, is an empty list.
  if (text.split('\n').every((l) => !l.trim() || l.trim().startsWith('#'))) return { employers, problems };
  let doc;
  try { doc = loadYaml(text, { schema: yaml.JSON_SCHEMA }); } catch (e) {
    return { employers, problems: [`not valid YAML: ${/** @type {Error} */ (e).message.split('\n')[0]}`] };
  }
  if (doc == null) return { employers, problems };
  const list = /** @type {any} */ (doc)?.employers;
  if (!Array.isArray(list)) return { employers, problems: ['the file needs a top-level "employers:" list'] };
  const seen = new Set();
  list.forEach((/** @type {any} */ e, /** @type {number} */ i) => {
    const at = `employers[${i + 1}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) { problems.push(`${at}: must be a mapping with name, careers_url and where`); return; }
    for (const k of Object.keys(e)) if (!['name', 'careers_url', 'where', 'note'].includes(k)) problems.push(`${at}: unknown key "${k}"`);
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    if (!name) { problems.push(`${at}: name must be a non-empty string`); return; }
    if ([...name].length > NAME_MAX) { problems.push(`${at} (${name.slice(0, 20)}): name is longer than ${NAME_MAX} characters`); return; }
    if (!WHERE_VALUES.includes(e.where)) { problems.push(`${at} (${name}): where must be one of: ${WHERE_VALUES.join(', ')}`); return; }
    const parsed = parseBoardUrl(e.careers_url);
    if ('error' in parsed) { problems.push(`${at} (${name}): careers_url: ${parsed.error}`); return; }
    const id = boardIdentity(parsed);
    if (seen.has(id)) { problems.push(`${at} (${name}): the same board as an earlier entry (${parsed.careers_url})`); return; }
    seen.add(id);
    if (e.note !== undefined && typeof e.note !== 'string') { problems.push(`${at} (${name}): note must be text`); return; }
    employers.push({ ...parsed, name, where: e.where, ...(e.note ? { note: e.note } : {}) });
  });
  return { employers, problems };
}

/**
 * Load the list at `path`. A missing file gives an empty list.
 * @param {string} path
 * @returns {{employers: Employer[], problems: string[], exists: boolean}}
 */
export function loadEmployers(path) {
  if (!existsSync(path)) return { employers: [], problems: [], exists: false };
  return { ...parseEmployers(readFileSync(path, 'utf8')), exists: true };
}

/** Board identities of a list, for "is this board already listed". */
export const employerIdentities = (/** @type {Employer[]} */ employers) => new Set(employers.map((e) => boardIdentity(e)));

/**
 * The company key of a board (its id, the tenant for Workday), lowercase letters and digits only,
 * so `furiosa-ai` and `furiosaai` meet.
 * @param {{ats: string, board: string}} coords
 */
export const slugKey = (coords) => (coords.ats === 'successfactors-classic' ? coords.board.split('/')[2] ?? '' : coords.ats === 'oraclecloud' ? coords.board.split('.')[0] : coords.board.split('/')[0]).toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Which systems the list already has each company key on.
 * @param {Employer[]} employers
 * @returns {Map<string, Set<string>>}
 */
export function employerSlugs(employers) {
  /** @type {Map<string, Set<string>>} */
  const out = new Map();
  for (const e of employers) {
    const k = slugKey(e);
    if (!k) continue;
    if (!out.has(k)) out.set(k, new Set());
    out.get(k)?.add(e.ats);
  }
  return out;
}

/** Berlin employers first, then remote Germany; each group by name. */
export function sortEmployers(/** @type {Employer[]} */ employers) {
  const rank = (/** @type {Employer} */ e) => WHERE_VALUES.indexOf(e.where);
  return [...employers].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
