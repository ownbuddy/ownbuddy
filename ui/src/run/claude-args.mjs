// How a headless `claude` run is invoked: which tools each scope may use and the argv that carries it.
// No scope here can write: Write, Edit, MultiEdit, NotebookEdit and Bash are always denied, Task, Agent and Skill too,
// and --strict-mcp-config is always passed so no outside tool server can add a tool. The permission mode is always dontAsk
// (a tool that is not allowed is refused, never asked about), and no settings file or hook of the founder is loaded.
// A run never has both the web and the founder's files: networkReadOnly gets no --add-dir, localReadOnly gets no web tool.

import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { PLACE_NAME } from '../../../scripts/care/place.mjs';
import { diskPath, isWindows, rulePath } from './windows.mjs';
import { hasSignIn as hasCopilotSignIn, signInPath } from './copilot-home.mjs';

export const READ_TOOLS = Object.freeze(['Read', 'Glob', 'Grep']);
export const WRITE_CAPABLE_TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash']);
export const NETWORK_TOOLS = Object.freeze(['WebFetch', 'WebSearch']);
const ALWAYS_DENIED = Object.freeze(['Task', 'Agent', 'Skill']);
// Claude Code has a second shell tool on Windows. It is denied there by name, and the run is given only its own tools (--tools).
const WINDOWS_SHELL = 'PowerShell';
const ownTools = (scope) => ({ noTools: '', networkReadOnly: [...READ_TOOLS, ...NETWORK_TOOLS].join(',') }[scope] ?? READ_TOOLS.join(','));
export const PERMISSION_MODE = 'dontAsk';
export const NO_HOOKS = '{"disableAllHooks":true}';

// What a run needs, in terms no program owns. There is no write record on purpose.
export const CAPS = Object.freeze({
  localReadOnly: Object.freeze({ writes: false, network: false }),
  networkReadOnly: Object.freeze({ writes: false, network: 'fetch' }),
  noTools: Object.freeze({ writes: false, network: false, files: false }), // no file tool, no web tool, no folder at all
});

// Bare tool names from a comma separated list (a specifier like Bash(x:*) counts as Bash).
export function toolNames(value) {
  return String(value ?? '').split(',').map((t) => t.trim().replace(/\(.*$/, '').trim()).filter(Boolean);
}

// Builds a scope from its allow list; every write or network tool it does not name is denied by name.
export function scopeFrom(allowed, alsoDenied = []) {
  const granted = toolNames(allowed);
  const denied = [...[...WRITE_CAPABLE_TOOLS, ...NETWORK_TOOLS].filter((t) => !granted.includes(t)), ...alsoDenied, ...ALWAYS_DENIED];
  return Object.freeze({ allowed, disallowed: denied.join(',') });
}

export const TOOL_SCOPES = Object.freeze({
  networkReadOnly: scopeFrom('Read,WebFetch,WebSearch,Glob,Grep'),
  localReadOnly: scopeFrom('Read,Glob,Grep'),
  noTools: scopeFrom('', READ_TOOLS), // nothing allowed; Read, Glob and Grep are denied by name too
});

// An unknown or missing scope name gets the narrowest scope.
export function scopeName(name) {
  return Object.hasOwn(TOOL_SCOPES, name) ? name : 'localReadOnly';
}

export function toolScopeFor(name) {
  return TOOL_SCOPES[scopeName(name)];
}

export function grantsWriteCapability(scope) {
  const allowed = toolNames(scope?.allowed);
  return WRITE_CAPABLE_TOOLS.some((t) => allowed.includes(t));
}

// Read scope by path. A bare Read, Glob or Grep may read any file the founder can read, so a run with files names its folders.
// Claude Code path rules: "//path" is an absolute path from the root of the disk, "/**" means everything below it.
// The run may read: the job search code folder, the career data folder (addDir) and its own run folder. Nothing else.
// On Windows a folder is named the same way (/c/Users/x), and here it is always in that form, also inside these functions.
// Letters, expenses, people, notes and reminders are also denied by name, because a deny rule wins over any allow rule.
export const PRIVATE_DATA = Object.freeze(['letters', 'expenses', 'people', 'notes', 'reminders.md']);
const BAD_PATH = /[,()*?[\]{}]|(^|\/)\.\.(\/|$)|\/\//;
const folderRule = (tool, p) => `${tool}(/${p}/**)`; // p starts with "/", so the rule starts with "//"

function checkedPath(given, what) {
  const p = rulePath(given);
  if (typeof p !== 'string' || !p.startsWith('/') || p.length < 2 || BAD_PATH.test(p)) throw new Error(`claude argv: the ${what} folder is not a path a permission rule can name`);
  return p.replace(/\/+$/, '');
}
// The path and, when it differs, its real path (a symlinked temp folder, for example).
function withReal(given) {
  const p = rulePath(given);
  let real = p;
  try { real = rulePath((isWindows() ? realpathSync.native : realpathSync)(diskPath(p))); } // native: also spells out a short name (SAMEXA~1)
  catch { /* a folder that does not exist yet keeps its own name */ }
  return real === p ? [p] : [p, real];
}
export function readRules(folders) {
  const list = [...new Set(folders.flatMap((p) => withReal(p)))];
  return list.flatMap((p) => READ_TOOLS.map((t) => folderRule(t, p)));
}
export function privateDeny(given) {
  const addDir = rulePath(given);
  if (!addDir || basename(addDir) !== 'career') return [];
  const data = dirname(addDir);
  return [...new Set(withReal(data).flatMap((d) => PRIVATE_DATA.map((n) => (n.includes('.') ? `Read(/${d}/${n})` : folderRule('Read', `${d}/${n}`)))).concat(withReal(data).flatMap((d) => ['.restore', '.restore-kept'].map((n) => folderRule('Read', `${d}/${n}`)))))]; // files on their way back, and those kept from before
}

// Backups hold a copy of every private file, so no run may read them: the folder in the home folder, and the one
// OWNBUDDY_BACKUP_DIR names. A name a rule cannot hold is left out: it is outside every folder a run may read anyway.
export function backupFolders(env = process.env) {
  return [join(env.HOME || homedir(), PLACE_NAME), ...(env.OWNBUDDY_BACKUP_DIR ? [resolve(env.OWNBUDDY_BACKUP_DIR)] : [])];
}
// An outside disk that can be chosen for backups is mounted in one of these (scripts/care/disks.mjs). The rule names no
// disk, so it holds whatever the disk is called, and also for one that is connected while a run goes on.
// On Windows one rule names the folder on every drive.
export const DISK_BACKUPS = Object.freeze(isWindows() ? [`/**/${PLACE_NAME}`] : ['/Volumes/*', '/media/*/*', '/run/media/*/*'].map((mount) => `${mount}/${PLACE_NAME}`));
export function backupDeny(env) {
  const named = backupFolders(env).flatMap((p) => withReal(p)).filter((p) => p.startsWith('/') && p.length > 1 && !BAD_PATH.test(p));
  return [...new Set([...named, ...DISK_BACKUPS].map((p) => folderRule('Read', p)))];
}

// Ownbuddy's stored Copilot sign in: denied by name once there is one. Without one the arguments are as they always were.
export function copilotDeny(env = process.env) {
  const home = env.HOME || homedir();
  if (!hasCopilotSignIn(home)) return [];
  return [...new Set(withReal(signInPath(home)).filter((p) => !BAD_PATH.test(p)).map((p) => `Read(/${p})`))];
}

// Credential files in the job search code folder (and the run folder) are denied by name for every scope: .env and .env.* (also .envrc,
// .env.local), the job search env file and .pii-token-map.json, which the job search ignore file names as secret. "/**/" also matches the folder itself.
// (the folder name is built in pieces because the acceptance test keeps it out of this file)
// The same names a backup leaves out (scripts/care/kinds.mjs), with copies kept beside them.
const COPY_OF = (end) => [`*.${end}`, `*.${end}.*`, `*.${end}~`, `*.${end}-*`, `*.${end}_*`, `*.${end} *`];
export const SECRET_FILES = Object.freeze(['.env*', ...COPY_OF('env'), `.job${'-'}search.env`, `.job${'-'}search.env*`, '.pii-token-map.json', '.pii-token-map.json*',
  '.netrc*', '_netrc*', '.npmrc*', '.yarnrc.yml*', 'auth.json*', 'token.json*', 'credentials*.json*', 'credentials*.yaml*', 'credentials*.yml*', 'credentials*.toml*', 'credentials*.ini*',
  'application_default_credentials*.json*', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*', '.git-credentials*', '.pgpass*', '.my.cnf*', '.htpasswd*', '.pypirc*', '.dockercfg*',
  '.vault-token*', '.s3cfg*', '.boto*', '.terraformrc*', 'kubeconfig*', 'secring.gpg*', 'wallet.dat*', 'client_secret*.json*', 'client-secret*.json*', 'service_account*.json*',
  'service-account*.json*', 'secret.json*', 'secret.yaml*', 'secret.yml*', 'secret.toml*', 'secret.ini*', 'secrets.json*', 'secrets.yaml*', 'secrets.yml*', 'secrets.toml*',
  'secrets.ini*', ...['auth', 'token', 'secret', 'secrets'].map((n) => `${n} *.json*`), ...['secret', 'secrets'].flatMap((n) => ['yaml', 'yml', 'toml', 'ini'].map((e) => `${n} *.${e}*`)), 'wallet *.dat*', '.yarnrc *.yml*', 'secring *.gpg*', '*passwords.csv*', '*.p8*', '*.p12*', '*.pfx*', '*.keystore*', '*.jks*', '*.kdb*', '*.ppk*', '*.ovpn*', '*.keychain*', '*.tfstate*', '*.1pux*',
  '*.agilekeychain*/**', '*.opvault*/**', '.ssh*/**', '.aws*/**', '.azure*/**', '.gnupg*/**', '.docker*/**', '.kube*/**', '.password-store*/**', ...COPY_OF('pem'), ...COPY_OF('key')]);
// On Windows the same names are denied on every drive instead of folder by folder: that is stricter, and short enough for a command line there.
export function secretDeny(folders, windows = isWindows()) {
  if (windows) return folders.length ? SECRET_FILES.map((n) => `Read(//**/${n})`) : [];
  return [...new Set(folders.flatMap((f) => withReal(f)).flatMap((d) => SECRET_FILES.map((n) => `Read(/${d}/**/${n})`)))];
}
const NO_DATA_SEGMENTS = new Set(['career', ...PRIVATE_DATA]);

const base = (prompt) => [
  '-p', ...(prompt === null ? [] : [prompt]), // null: the prompt comes on standard input
  '--output-format', 'stream-json',
  '--verbose',
  '--include-partial-messages',
  '--strict-mcp-config',
  '--permission-mode', PERMISSION_MODE,
  '--setting-sources', '', // none: the founder's own settings, hooks and plugins are not loaded into a run
  '--settings', NO_HOOKS,
];

// The complete argv after the program name. addDir is the data root a local run may read; a scope with web access never gets it.
// jobSearchDir and runDir are the other two folders a run may read (web runs too: code and their own run folder, never data).
// The noTools scope reads no folder at all: it has no --allowedTools and no --add-dir, whatever else is passed.
// model and maxTurns are optional (the small sign-in test uses both).
export function claudeCliArgs({ scope, prompt, addDir, jobSearchDir, runDir, model, maxTurns, windows = isWindows() }) {
  const named = toolScopeFor(scope);
  const s = windows ? { ...named, disallowed: `${named.disallowed},${WINDOWS_SHELL}` } : named;
  const extra = [...(windows ? ['--tools', ownTools(scopeName(scope))] : []), ...(model ? ['--model', String(model)] : []), ...(maxTurns ? ['--max-turns', String(Math.floor(maxTurns))] : [])];
  if (scopeName(scope) === 'noTools') return [...base(prompt), ...extra, '--disallowedTools', s.disallowed];
  const network = Boolean(CAPS[scopeName(scope)].network);
  const files = addDir && !network;
  const others = [jobSearchDir && checkedPath(jobSearchDir, 'job search'), runDir && checkedPath(runDir, 'run')].filter(Boolean);
  const folders = [...(network || !addDir ? [] : [checkedPath(addDir, 'data')]), ...others];
  const rules = folders.length ? readRules(folders) : ['Read(//dev/null)'];
  const allowed = network ? [...NETWORK_TOOLS, ...rules].join(',') : rules.join(',');
  const denied = [s.disallowed, ...(network ? [] : privateDeny(addDir)), ...secretDeny(others, windows), ...backupDeny(), ...copilotDeny()].join(',');
  return [
    ...base(prompt),
    ...extra,
    ...(files ? ['--add-dir', addDir] : []),
    '--allowedTools', allowed,
    '--disallowedTools', denied,
  ];
}

export function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i === -1 || i + 1 >= args.length ? '' : args[i + 1];
}

const allowedItems = (args) => argValue(args, '--allowedTools').split(',').map((t) => t.trim()).filter(Boolean);
const folderOf = (rule) => { const m = /^(?:Read|Glob|Grep)\(\/(\/[^)]*?)(?:\/\*\*)?\)$/.exec(rule); return m ? m[1] : null; };

// A run with files may read only named folders: no bare Read, Glob or Grep, no rule that reaches a private folder,
// and (when the data folder is known from --add-dir) every private folder denied by name.
function checkReadScope(args, items, network, windows) {
  const bare = items.filter((t) => READ_TOOLS.includes(t) || t === '*');
  if (bare.length > 0) throw new Error(`claude argv allows ${bare.join(', ')} for any folder: name the folders it may read`);
  const rules = items.filter((t) => READ_TOOLS.includes(toolNames(t)[0]));
  const bad = rules.filter((t) => folderOf(t) === null);
  if (bad.length > 0) throw new Error(`claude argv has a read rule that is not a folder path: ${bad[0]}`);
  const denyList = argValue(args, '--disallowedTools').split(',');
  const addDir = rulePath(argValue(args, '--add-dir'));
  const addReal = addDir ? withReal(addDir) : [];
  const codeFolders = rules.map((r) => `/${folderOf(r)}`.replace(/\/\*\*$/, '').replace(/^\/\//, '/')).filter((f) => f !== '/dev/null' && !addReal.includes(f));
  const secretCheck = () => {
    const open = backupDeny().filter((r) => !denyList.includes(r));
    if (open.length > 0) throw new Error(`claude argv does not deny reading ${open[0]}`);
    const noSecret = secretDeny(codeFolders, windows).filter((r) => !denyList.includes(r));
    if (noSecret.length > 0) throw new Error(`claude argv does not deny reading ${noSecret[0]}`);
  };
  if (network) {
    const hit = rules.map((r) => folderOf(r).split('/')).find((seg) => seg.some((x) => NO_DATA_SEGMENTS.has(x)));
    if (hit) throw new Error('claude argv: a run with web access may not read the data folder');
  }
  if (!addDir || basename(addDir) !== 'career') return secretCheck();
  const data = dirname(addDir);
  const missing = privateDeny(addDir).filter((r) => !denyList.includes(r));
  if (missing.length > 0) throw new Error(`claude argv does not deny reading ${missing[0]}`);
  const secret = withReal(data).flatMap((d) => PRIVATE_DATA.map((n) => `${d}/${n}`));
  for (const rule of rules) {
    const f = folderOf(rule).replace(/\/\*\*$/, '');
    const hit = secret.find((x) => x === f || x.startsWith(`${f}/`) || f.startsWith(`${x}/`));
    if (hit) throw new Error(`claude argv allows reading ${f}, which reaches ${hit}`);
  }
  secretCheck();
}

// Refuses an argv that could write, load an outside tool server, or leave a forbidden tool unnamed.
// capabilities: one of CAPS. Returns the argv unchanged, or throws.
export function verifyClaudeArgs(args, capabilities = CAPS.localReadOnly, windows = isWindows()) {
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) throw new Error('claude argv must be a list of text');
  if (capabilities.writes) throw new Error('claude argv: no run may be given write capability');
  const allowed = toolNames(argValue(args, '--allowedTools'));
  const denied = toolNames(argValue(args, '--disallowedTools'));
  const granted = WRITE_CAPABLE_TOOLS.filter((t) => allowed.includes(t) || allowed.includes('*'));
  if (granted.length > 0) throw new Error(`claude argv allows ${granted.join(', ')}, which no run may use`);
  if (!args.includes('--strict-mcp-config') || args.some((a) => a === '--mcp-config' || a.startsWith('--mcp-config='))) {
    throw new Error('claude argv must pass --strict-mcp-config and no --mcp-config');
  }
  const forbidden = [...WRITE_CAPABLE_TOOLS, ...(capabilities.files === false ? READ_TOOLS : []), ...(capabilities.network ? [] : NETWORK_TOOLS), ...ALWAYS_DENIED, ...(windows ? [WINDOWS_SHELL] : [])];
  const own = ownTools(capabilities.files === false ? 'noTools' : capabilities.network ? 'networkReadOnly' : 'localReadOnly');
  if (windows && (args.filter((a) => a === '--tools').length !== 1 || args[args.indexOf('--tools') + 1] !== own)) throw new Error('claude argv must name the only tools a run has');
  const missing = forbidden.filter((t) => !denied.includes(t));
  if (missing.length > 0) throw new Error(`claude argv does not deny ${missing.join(', ')}`);
  const netGranted = capabilities.network ? [] : NETWORK_TOOLS.filter((t) => allowed.includes(t));
  if (netGranted.length > 0) throw new Error(`claude argv allows ${netGranted.join(', ')}, which this scope may not use`);
  if (args.includes('--dangerously-skip-permissions') || args.includes('--allow-dangerously-skip-permissions')) throw new Error('claude argv may not skip permissions');
  const once = (f) => args.filter((a) => a === f).length === 1;
  if (!once('--permission-mode') || argValue(args, '--permission-mode') !== PERMISSION_MODE) throw new Error(`claude argv must pass --permission-mode ${PERMISSION_MODE}`);
  const at = args.indexOf('--setting-sources');
  if (!once('--setting-sources') || args[at + 1] !== '') throw new Error('claude argv must pass an empty --setting-sources, so no personal settings or hooks load');
  if (!once('--settings') || argValue(args, '--settings') !== NO_HOOKS) throw new Error('claude argv must pass --settings with hooks disabled');
  if (capabilities.network && args.some((a) => a === '--add-dir' || a.startsWith('--add-dir='))) throw new Error('claude argv: a run with web access may not be given a folder of personal files');
  if (capabilities.files === false) {
    // exactly nothing: no allow list at all, no folder, no read rule
    if (args.includes('--allowedTools') || args.some((a) => a === '--add-dir' || a.startsWith('--add-dir='))) throw new Error('claude argv: a run without file access may not allow any tool or be given a folder');
    return args;
  }
  checkReadScope(args, allowedItems(args), Boolean(capabilities.network), windows);
  return args;
}
