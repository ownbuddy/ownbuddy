/**
 * lib/user-layer-paths.mjs — the user layer of the data contract
 * (DATA_CONTRACT.md): the files and folders that hold the founder's own
 * content. Backup, doctor, the plugin tool and the data-root guard derive the
 * same boundary from this one list instead of keeping their own copies.
 *
 * A trailing `/` makes an entry a directory prefix; every other entry names
 * one file.
 */
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** User-owned files and folders (the USER layer of DATA_CONTRACT.md). */
export const USER_PATHS = [
  '.job-search-web/',
  '.env',
  'cv.md',
  'config/profile.yml',
  'modes/_profile.md',
  'modes/_custom.md',
  'modes/_brief.md',
  'voice-dna.md',
  'portals.yml',
  'employers.yml',
  'article-digest.md',
  'interview-prep/',
  'documents/',
  'data/',
  'reports/',
  'output/',
  'jds/',
  'writing-samples/',
  'config/plugins.yml',
  'plugins.local/',
  'plugins.lock',
  'opencode.json',
  '.claude/settings.json',
  '.claude/hooks/',
];

/**
 * The only exact files tracked in the repo inside user-owned folders: empty
 * placeholders and READMEs. Anything else tracked under a user path is a leak.
 */
export const USER_PATH_SCAFFOLDS = Object.freeze([
  'writing-samples/README.md',
  'interview-prep/.gitkeep',
  'interview-prep/sessions/.gitkeep',
  'interview-prep/sessions/README.md',
  'documents/.gitkeep',
  'documents/README.md',
  'data/.gitkeep',
  'data/offers/.gitkeep',
  'data/parser-output/.gitkeep',
  'jds/.gitkeep',
  'output/.gitkeep',
  'reports/.gitkeep',
]);

// Extra user paths, declared in a git-ignored file: one repo-relative path per
// line, `#` comments, trailing `/` for a directory prefix. Absent file means
// no extra paths.
export const LOCAL_PATHS_FILE = 'config/local-paths.txt';

/** A path folded segment by segment, so case and Unicode aliases compare equal. */
export function manifestPathSegments(path) {
  const withoutTrailingSlash = path.endsWith('/') ? path.slice(0, -1) : path;
  return withoutTrailingSlash.split('/').map((segment) =>
    segment.normalize('NFC').toLowerCase().toUpperCase().toLowerCase(),
  );
}

function normalizeRepoPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Parse a declaration file's contents into a de-duplicated path list.
 * Pure and tolerant of CRLF.
 * @param {string} text - Raw file contents.
 * @returns {string[]} Declared paths, in file order, without duplicates.
 */
export function parseLocalPaths(text) {
  const seen = new Set();
  for (const rawLine of String(text).split('\n')) {
    const line = rawLine.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    seen.add(line);
  }
  return [...seen];
}

/** Whether a built-in user path fully covers a local declaration's scope. */
function userPathCoversDeclaration(userPath, declaration) {
  const userSegments = manifestPathSegments(userPath);
  const declaredSegments = manifestPathSegments(declaration);
  if (userPath.endsWith('/')) {
    return userSegments.length <= declaredSegments.length
      && userSegments.every((segment, index) => segment === declaredSegments[index]);
  }
  return userSegments.length === declaredSegments.length
    && userSegments.every((segment, index) => segment === declaredSegments[index]);
}

/**
 * Read and validate the local declaration file. Refuses anything ambiguous
 * (absolute paths, `..`, backslashes, empty or `.` segments, the file listing
 * itself), naming the offending entry. A line already covered by a built-in
 * user path is dropped.
 * @param {string} [root] - Folder to read from.
 * @returns {string[]} Extra user-layer paths. Empty when the file is absent.
 */
export function localUserPaths(root = ROOT) {
  const file = join(root, LOCAL_PATHS_FILE);
  if (!existsSync(file)) return [];

  const declared = parseLocalPaths(readFileSync(file, 'utf-8'));
  const reject = (path, why) => {
    throw new Error(`${LOCAL_PATHS_FILE}: refusing "${path}" — ${why}`);
  };

  for (const path of declared) {
    if (path === LOCAL_PATHS_FILE) {
      reject(path, 'the declaration file cannot list itself');
    }
    if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\')) {
      reject(path, 'paths must be repo-relative, not absolute');
    }
    if (path.split(/[\\/]/).includes('..')) {
      reject(path, 'paths must stay inside the repo');
    }
    if (path.includes('\\')) {
      reject(path, 'paths use forward slashes, matching how git reports them');
    }
    const segments = (path.endsWith('/') ? path.slice(0, -1) : path).split('/');
    if (segments.includes('')) {
      reject(path, 'paths must not contain an empty segment (a repeated separator)');
    }
    if (segments.includes('.')) {
      reject(path, 'paths must be written plainly, with no "." segment (use "merge-tracker.mjs", not "./merge-tracker.mjs")');
    }
  }
  return declared.filter((path) => !USER_PATHS.some((userPath) =>
    userPathCoversDeclaration(userPath, path),
  ));
}

/**
 * USER_PATHS plus whatever the local declaration file adds.
 * @param {string} [root] - Folder to read from.
 * @returns {string[]} User-layer paths.
 */
export function effectiveUserPaths(root = ROOT) {
  return [...USER_PATHS, ...localUserPaths(root)];
}

// Per-application generated CVs and cover letters saved directly under
// `templates/` (`templates/cv-{candidate}-{company-slug}.html`,
// `templates/cover-{candidate}-{company-slug}.html`). They are user data, but
// sit beside the real templates (`cv-template*`, `cover-letter-template*`), so
// the folder name alone cannot tell them apart; the file name shape does.
const GENERATED_CV_ARTIFACT_RE = /^templates\/cv-(?!template(?:[.-]|$))[^/]+\.html$/;
const GENERATED_COVER_ARTIFACT_RE = /^templates\/cover-(?!letter-template(?:[.-]|$))[^/]+\.html$/;

export function isGeneratedTemplateArtifact(file) {
  const normalized = normalizeRepoPath(file);
  return GENERATED_CV_ARTIFACT_RE.test(normalized) || GENERATED_COVER_ARTIFACT_RE.test(normalized);
}

// A named template variant, per cv-templates.mjs naming:
// `<prefix>.<name>.<html|tex>`, flat or one folder down in a template pack.
const TEMPLATE_VARIANT_RE = /^templates\/(?:[^/]+\/)?(cv-template|cover-letter-template)\.([a-z0-9-]+)\.(html|tex)$/;
const TEMPLATE_VARIANT_KIND = { 'cv-template': 'cv', 'cover-letter-template': 'cover' };

/**
 * Is `file` a named template variant that config/profile.yml has configured as
 * the active default?
 * @param {string} file - repo-relative path.
 * @param {{cv?: string, cover?: string}} configuredVariants - kebab-case variant names.
 */
export function isUserConfiguredTemplateVariant(file, configuredVariants = {}) {
  const match = normalizeRepoPath(file).match(TEMPLATE_VARIANT_RE);
  if (!match) return false;
  const kind = TEMPLATE_VARIANT_KIND[match[1]];
  const name = match[2];
  const configured = [configuredVariants?.[kind]].flat();
  // "standard" resolves to the base template, so a named "standard" file is inactive.
  return configured.some((candidate) => Boolean(candidate) && candidate !== 'standard' && candidate === name);
}
