// Where GitHub's own native Copilot program lies, which version it is, and who signed it. Only files are looked at; the
// program is never started here and PATH is never used. The npm `copilot` script is never a candidate.
import { accessSync, constants, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { askProgram } from './exec.mjs';
import { UNSIGNED } from './providers/copilot-words.mjs';

const MINIMUM = 128; // 1.0.x from 1.0.128 only: a newer line runs only after the lock tool has run with it
export const SIGNER = 'anchor apple generic and identifier "copilot" and certificate leaf[subject.OU] = "VEKTX9H2N7"';
export const checkSignature = (program) => { askProgram('/usr/bin/codesign', ['--verify', '--strict', `-R=${SIGNER}`, program], { TMPDIR: tmpdir() }); };

export const isCopilotProgram = (path) => /\/(?:@github\/copilot-darwin-(?:arm64|x64)|Caskroom\/copilot-cli\/[^/]+)\/copilot$/.test(path);

// What `copilot --version` says, as 'x.y.z', or ''.
export const parseVersion = (said) => /\b\d+\.\d+\.\d+\b/.exec(String(said))?.[0] ?? '';

// 'ok', 'old' or 'new'. A version that cannot be read counts as old.
export function versionState(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) return 'old';
  const [major, minor, patch] = m.slice(1).map(Number);
  if (major < 1 || (major === 1 && minor === 0 && patch < MINIMUM)) return 'old';
  return major === 1 && minor === 0 ? 'ok' : 'new';
}

const list = (dir) => { try { return readdirSync(dir); } catch { return []; } };

// The folders npm installs global packages under.
function nodePrefixes(home) {
  const each = (dir, ...more) => list(dir).map((v) => join(dir, v, ...more));
  return [
    dirname(dirname(process.execPath)), '/opt/homebrew', '/usr/local', join(home, '.local'), join(home, '.npm-global'),
    ...each(join(home, '.nvm', 'versions', 'node')),
    ...['.local/share/fnm', 'Library/Application Support/fnm', '.fnm'].flatMap((d) => each(join(home, d, 'node-versions'), 'installation')),
    ...each(join(home, '.volta', 'tools', 'image', 'node')), join(home, '.volta', 'tools', 'image', 'packages', '@github', 'copilot'),
  ];
}

// The real path when it is a program that may be used, else ''. While tests run, only one in the temp folder counts.
export function usable(path) {
  try {
    accessSync(path, constants.X_OK);
    const real = realpathSync(path);
    if (process.env.NODE_TEST_CONTEXT && !real.startsWith(realpathSync(tmpdir()) + sep)) return '';
    return statSync(real).isFile() ? real : '';
  } catch { return ''; }
}

function fromNpm(prefix, arch) {
  const name = `copilot-darwin-${arch}`;
  const modules = join(prefix, 'lib', 'node_modules');
  return [join(modules, '@github', 'copilot', 'node_modules', '@github', name), join(modules, '@github', name)].flatMap((dir) => {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      return pkg.name === `@github/${name}` ? [{ file: join(dir, 'copilot'), version: String(pkg.version) }] : [];
    } catch { return []; }
  });
}

const fromBrew = (root) => list(join(root, 'Caskroom', 'copilot-cli')).map((version) => ({ file: join(root, 'Caskroom', 'copilot-cli', version, 'copilot'), version }));

const newer = (a, b) => b.version.localeCompare(a.version, 'en', { numeric: true });

// -> { path, source: 'found', version, state } of the newest one found, or { path: null, source: 'none' }.
// prefixes, brews, arch: tests only.
export function findCopilot({ home = homedir(), arch = process.arch, prefixes = nodePrefixes(home), brews = ['/opt/homebrew', '/usr/local'] } = {}) {
  const hit = [...prefixes.flatMap((p) => fromNpm(p, arch)), ...brews.flatMap(fromBrew)]
    .filter((c) => /^\d+\.\d+\.\d+$/.test(c.version))
    .map((c) => ({ path: usable(c.file), version: c.version }))
    .filter((c) => c.path)
    .sort(newer)[0];
  return hit ? { path: hit.path, source: 'found', version: hit.version, state: versionState(hit.version) } : { path: null, source: 'none' };
}

export const stamp = (program) => { const s = statSync(program); return [program, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('|'); };

// signed(program): signed by GitHub and unchanged. Checked before the first start, and again when the file changes.
export function signedOnce(sign = checkSignature) {
  let trusted = '';
  return (program) => {
    const key = stamp(program);
    if (trusted === key) return;
    try { sign(program); } catch { throw new Error(UNSIGNED); }
    trusted = key;
  };
}
