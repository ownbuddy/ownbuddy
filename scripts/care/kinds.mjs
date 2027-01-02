// What a backup copies and what it leaves out. Backup and restore ask the same function, so what a backup leaves out, a
// restore leaves as it is. 'copy': in a backup, comes back. 'keep': not in a backup, today's stays. 'drop': thrown away.
// 'addon': in a backup, so nobody loses it, but a restore never brings it in: today's stays. These are programs the app
// or an AI in this folder would run, or what tells it which programs to run. A backup is a file from outside.
// rel is relative to the data folder, with '/' between the parts.

// Names are compared without capitals: on a Mac '.ENV' and '.env' are the same file.
const fold = (s) => s.toUpperCase().toLowerCase();

// Known password and key files, by name. A copy kept beside one (a.key.bak, token.json~) counts as the same file.
// Sign-in, password and key files: by whole name, by folder, by ending, or by how the name starts and what it ends in.
// ui/src/run/claude-args.mjs refuses the same ones to the AI (SECRET_FILES); a test compares the two.
export const SECRET_NAMES = Object.freeze(['.job-search.env', '.pii-token-map.json', '.netrc', '_netrc', '.npmrc', '.yarnrc.yml', 'auth.json', 'token.json', 'credentials.json',
  'application_default_credentials.json', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'id_ed25519_sk', '.git-credentials', '.pgpass', '.my.cnf', '.htpasswd',
  '.pypirc', '.dockercfg', '.vault-token', '.s3cfg', '.boto', '.terraformrc', 'kubeconfig', 'secring.gpg', 'wallet.dat']);
export const SECRET_FOLDERS = Object.freeze(['.ssh', '.aws', '.azure', '.gnupg', '.docker', '.kube', '.password-store']);
export const SECRET_ENDINGS = Object.freeze(['p8', 'p12', 'pfx', 'keystore', 'jks', 'kdbx', 'kdb', 'ppk', 'ovpn', 'keychain', 'keychain-db', 'tfstate', '1pux', 'agilekeychain', 'opvault']);
const SETTINGS_TYPES = ['json', 'yaml', 'yml', 'toml', 'ini'];
// [how the name starts, the endings, more may follow the start]. So "secret santa.md" is copied and "secrets.yml" is not.
export const SECRET_SHAPES = Object.freeze([['credentials', SETTINGS_TYPES, true], ['client_secret', ['json'], true], ['client-secret', ['json'], true],
  ['service_account', ['json'], true], ['service-account', ['json'], true], ['secret', SETTINGS_TYPES, false], ['secrets', SETTINGS_TYPES, false]]);
const WHOLE = new Set([...SECRET_NAMES, ...SECRET_FOLDERS]);
const ENDING = new RegExp(`\\.(${SECRET_ENDINGS.join('|')})$`);
const SHAPES = SECRET_SHAPES.map(([start, types, more]) => new RegExp(`^${start}${more ? '.*' : ''}\\.(${types.join('|')})$`));
// What people and editors add to a copy: x.env.bak, id_rsa~, token.json-old, x.pfx.1
const ADDED = /(~|[-_ .](bak|old|orig|save|copy|backup)( \d{1,4})?| \d{1,4}| \(\d{1,4}\)|\.(swp|swo|tmp|\d{1,8}))+$/i;
// What Finder and browsers put before the ending: "token copy.json", "token copy 2.json", "token 2.json", "token (1).json".
const INSIDE = /( copy( \d{1,4})?| \d{1,4}| \(\d{1,4}\))+(?=\.[^.]+$)/;

function secretName(name) { // name: folded
  const base = name.replace(ADDED, '').replace(INSIDE, '');
  return name.startsWith('.env') || base.endsWith('.env') || WHOLE.has(name) || WHOLE.has(base) || ENDING.test(base)
    || base.endsWith('passwords.csv') || SHAPES.some((shape) => shape.test(base)); // passwords.csv: what a browser exports
}
const PARTS = new Set(['node_modules', '.git']);
export const STATE_KEEP_DIRS = new Set(['alerts', 'design-cache', 'jobs']); // alerts holds a program that is started
export const STATE_KEEP_FILES = new Set(['launcher.pid', 'launcher.log', 'update-check.json', 'update-history.json', 'care.json', 'health.json', 'phones.json']);
const TEMP = /\.[0-9a-f]{8}\.tmp$/;

// Anywhere in the data folder: instruction and settings files of AI tools and editors, which can name programs.
const AGENT_FILES = new Set(['claude.md', 'claude.local.md', 'agents.md', 'opencode.json', '.mcp.json', 'agents.override.md', '.cursorrules', '.windsurfrules', '.clinerules', '.aider.conf.yml', '.goosehints']);
const AGENT_FOLDERS = new Set(['.claude', '.codex', '.opencode', '.gemini', '.cursor', '.agents', '.qwen', '.grok', '.antigravity', '.vscode', '.kiro', '.roo', '.clinerules', '.windsurf', '.continue', '.junie', '.trae']);
// The other tools' instruction files count by the exact name the tool reads: "gemini.md" is a person's own note.
const AGENT_EXACT = new Set(['GEMINI.md', 'CODEX.md', 'KIMI.md', 'OPENCODE.md']);
// Lock files the app makes itself, by name and place; every other name ending in .lock is the person's own.
// ui-state: the update mark and a backup's claim. career: job-search locks the folder "<the file it guards>.lock".
const STATE_LOCK = /^(update\.lock|backup-\d+-[0-9a-f]{8}\.lock)$/;
const DATA_LOCK = /(\.(md|json|jsonl|yml|yaml|tsv)|\.add-entry|^\.submitted-cv)\.lock(\.recover)?$/;
function appLock(parts) {
  if (parts[0] === 'ui-state') return parts.length === 2 && STATE_LOCK.test(parts[1]);
  if (parts[0] === 'career' && parts.some((p) => DATA_LOCK.test(p))) return true;
  return /^(career\/data\/)?learning\/\.lock(\.recover)?(\/|$)/.test(parts.join('/'));
}
// Scripts and programs, by their ending, and Mac app bundles. A file with the program bit counts too: restore.mjs sees it.
const SCRIPT = /\.(mjs|js|cjs|ts|sh|command|py|rb|pl|applescript|scpt|plist|bat|cmd|ps1|terminal|tool|jar|pkg|dmg|app|exe|msi|zsh|bash|fish|desktop|lnk|url|webloc|mts|cts|inetloc|fileloc|mobileconfig|php|jsx|tsx|vbs|wsf|hta|scr)$/;
const BUNDLE = /\.(app|scptd|workflow|prefpane|action|service|bundle|mpkg)$/;
// In the career data: plugins and local parser scripts that the scans import and run, and the queue an agent works off.
const CAREER_RUNS = [['plugins.local'], ['local'], ['plugins.lock'], ['config', 'plugins.yml'], ['data', 'agent-inbox.md']];
const isAddon = (parts) => AGENT_FILES.has(parts.at(-1)) || (parts.at(-1) === 'copilot-instructions.md' && parts.at(-2) === '.github') || parts.some((p, i) => p === '.github' && parts[i + 1] === 'instructions') || SCRIPT.test(parts.at(-1)) || parts.some((p) => BUNDLE.test(p)) || parts.some((p) => AGENT_FOLDERS.has(p))
  || (parts[0] === 'career' && CAREER_RUNS.some((path) => path.every((part, i) => parts[i + 1] === part)));
// The company lists can name a program to run for a company (the key `parser`). restore.mjs reads them as the job scan
// does and asks here.
export const isCompanyList = (rel) => /^career\/(portals|employers)\.yml$/.test(fold(rel));
// True when any mapping at any depth has the key `parser`.
export function hasParserKey(value, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  if (!Array.isArray(value) && 'parser' in value) return true;
  return Object.values(value).some((v) => hasParserKey(v, seen));
}
// Plain documents. The program bit on one says nothing: some disks and downloads set it on every file, and a restore
// writes every file without it.
const DOCUMENT = /\.(md|markdown|txt|rtf|pdf|docx?|odt|xlsx?|pptx?|json|jsonl|ya?ml|csv|tsv|png|jpe?g|gif|webp|heic|svg|tex|html?|ics|vcf|eml|m4a|mp3|wav|mp4|mov)$/;
export const isDocument = (rel) => DOCUMENT.test(fold(rel));

export const HEAD_BYTES = 4096;
// .key is also the ending of Apple Keynote files, so for these two endings the content decides. Only a file that is
// clearly not a key is copied: a Keynote file is a zip. Binary and UTF-16 keys, and text before the first BEGIN, stay.
export const needsHead = (rel) => /\.(pem|key)$/i.test(rel.replace(ADDED, ''));
const notAKey = (head) => head.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' && !head.includes('-----BEGIN');

// The run folder rel lies in ('' when none), and whether that run's meta.json says it is not finished.
export function runOf(rel) {
  const p = rel.split('/');
  return p.length > 2 && fold(p[0]) === 'ui-state' && fold(p[1]) === 'runs' ? p[2] : '';
}
export function liveMeta(text) {
  try { return ['queued', 'running'].includes(JSON.parse(text).status); } catch { return false; }
}

// head: the first HEAD_BYTES of the file, for needsHead names; without it (a list of a backup) the name alone counts. live: rel is the folder of an unfinished run, or inside it.
export function kindOf(rel, { head, live = false } = {}) {
  const parts = rel.split('/').map(fold);
  const name = parts.at(-1);
  if (parts[0] === '.restore' || parts[0] === '.restore-kept' || name === '.ds_store') return 'drop';
  const addon = isAddon(parts) || AGENT_EXACT.has(rel.slice(rel.lastIndexOf('/') + 1));
  if (!addon && appLock(parts)) return 'drop';
  if (parts[0] === 'ui-state' && TEMP.test(name)) return 'drop';
  if (live) return 'drop';
  if (parts.some((p) => PARTS.has(p))) return 'keep';
  if (parts.some(secretName)) return 'keep';
  if (parts[0] === 'ui-state' && parts.length > 1) {
    if (STATE_KEEP_DIRS.has(parts[1])) return 'keep';
    if (STATE_KEEP_FILES.has(parts[1])) return 'keep';
  }
  if (head !== undefined && needsHead(name) && !notAKey(Buffer.from(head))) return 'keep';
  return addon ? 'addon' : 'copy';
}
export const inBackup = (kind) => kind === 'copy' || kind === 'addon';
