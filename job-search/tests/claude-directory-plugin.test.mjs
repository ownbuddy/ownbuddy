// tests/claude-directory-plugin.test.mjs — the plugin we submit to the Claude
// plugin directory (claude-directory/) passes the directory's checks.
//
// The directory validates a plugin folder against its pre-submission checklist
// (https://claude.com/docs/plugins/pre-submission-checklist). The repository
// root is too big for it: thousands of files, files over 256 KiB, a hook that
// runs `npm install`. Every one of those holds each new version for a human
// reviewer. claude-directory/ is the thin plugin instead: the router SKILL.md,
// a README that says what job-search runs, sends and fetches, and the license.
//
// The directory's scan rejected 1.40.0 with RUNTIME_FETCH_EXEC: the skill's
// "Skill installed without job-search" branch showed and ran
// `npx @shamoh19/job-search@<version> init`. In a skill or its docs the portal
// wants the user pointed to the tool's own install instructions instead, so
// this copy of the branch links https://github.com/ownbuddy/ownbuddy and runs nothing.
// That branch is the one place it may differ from .agents/skills/job-search/.
//
// The copies must not drift from their sources, and every version in the
// folder must move with the release: release-please bumps the lines marked
// x-release-please-version, and these tests fail the release PR if one is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTree } from '../lib/walk-tree.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIR = join(ROOT, 'claude-directory');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const { version } = JSON.parse(read('package.json'));

// links: 'reject' throws on a symlink: the directory needs regular files for everything the plugin loads.
const files = listTree(DIR, { links: 'reject' })
  .map((path) => ({ path, rel: relative(DIR, path).split(sep).join('/'), st: lstatSync(path) }));

const SKILL = 'claude-directory/skills/job-search/SKILL.md';
const CANON_SKILL = '.agents/skills/job-search/SKILL.md';
const HEADING = '### Skill installed without job-search';

// Splits a SKILL.md into the standalone install branch and the text around it.
function splitBranch(text, rel) {
  const start = text.indexOf(HEADING);
  assert.ok(start >= 0, `${rel} has no "${HEADING}" section`);
  const next = text.indexOf('\n### ', start + HEADING.length);
  assert.ok(next > start, `${rel}: the "${HEADING}" section must be followed by another ### section`);
  return { branch: text.slice(start, next), rest: text.slice(0, start) + text.slice(next) };
}

test('the skill matches the canonical one outside the install branch', () => {
  assert.equal(splitBranch(read(SKILL), SKILL).rest, splitBranch(read(CANON_SKILL), CANON_SKILL).rest,
    `${SKILL} diverged outside "${HEADING}": copy ${CANON_SKILL} over it and put this folder's install branch back`);
});

test('the install branch points to the install docs, runs nothing and keeps the plugin alternative', () => {
  const { branch } = splitBranch(read(SKILL), SKILL);
  for (const place of ['JOB_SEARCH_ROOT', './job-search', '~/job-search']) {
    assert.ok(branch.includes(place), `the install branch no longer looks for an existing install in ${place}`);
  }
  assert.match(branch, /https:\/\/github\.com\/ownbuddy\/ownbuddy(?![\w/-])/, 'the install branch must point to https://github.com/ownbuddy/ownbuddy');
  assert.match(branch, /Do not install it yourself/, 'the install branch must tell the agent not to install job-search');
  assert.ok(branch.includes('`/plugin marketplace add ownbuddy/ownbuddy` then `/plugin install job-search@job-search`'),
    'the install branch lost the Claude Code plugin alternative');
  assert.match(branch, /Then stop\./, 'the install branch must stop after pointing to the docs');
  assert.doesNotMatch(branch, /@shamoh19\/job-search|\binit\b|Ask before running it|With a yes/,
    'the install branch offers or runs the installer again');
  assert.match(read('claude-directory/README.md'), /https:\/\/github\.com\/ownbuddy\/ownbuddy(?![\w/-])/,
    'the README must say the skill points to https://github.com/ownbuddy/ownbuddy');
});

test('the manifest names the project, its license and the release version', () => {
  const manifest = JSON.parse(read('claude-directory/.claude-plugin/plugin.json'));
  const canon = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(manifest.name, canon.name);
  assert.equal(manifest.version, version, 'claude-directory/.claude-plugin/plugin.json version must match package.json');
  assert.equal(manifest.license, 'MIT');
  assert.ok(manifest.description && manifest.author?.name, 'the directory warns without description and author');
  for (const key of ['hooks', 'mcpServers', 'lspServers']) assert.equal(manifest[key], undefined, `the thin plugin declares no ${key}`);
  // Listing fields. The portal reads the icon only on the first save or submission, so it must be declared, not just present.
  assert.equal(manifest.displayName, 'job-search');
  assert.equal(join(DIR, manifest.icon ?? ''), join(DIR, '.claude-plugin', 'icon.png'), 'plugin.json must point `icon` at .claude-plugin/icon.png');
  for (const key of ['homepage', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl']) assert.match(manifest[key] ?? '', /^https:\/\//, `${key} must be an https URL`);
});

// RUNTIME_FETCH_EXEC: a command that downloads code and runs it. The directory
// flags it in any file of the plugin, prose included, so none may name one.
const FETCH_EXEC = [
  ['a package launcher', /\b(?:npx|bunx|uvx|pnpx|pnpm\s+dlx|yarn\s+dlx|pipx\s+run|npm\s+(?:exec|init|create)|bun\s+create|deno\s+run)\b/i],
  ['the job-search installer package', /@shamoh19\/job-search\b/],
  ['a download piped to a shell', /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i],
  ['a download run by a shell', /\b(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)\b/i],
  ['a PowerShell download run in place', /\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n]*\|\s*(?:iex|Invoke-Expression)\b/i],
];

test('no file in the plugin shows or runs a download-and-execute command', () => {
  for (const { path, rel } of files) {
    if (rel.endsWith('.png')) continue;
    const text = readFileSync(path, 'utf8');
    for (const [what, pattern] of FETCH_EXEC) {
      const hit = text.match(pattern);
      assert.equal(hit, null, `${rel} names ${what} ("${hit?.[0]}"): point to https://github.com/ownbuddy/ownbuddy instead`);
    }
  }
});

test('the download-and-execute patterns catch the commands they are meant to', () => {
  for (const sample of [
    'npx @shamoh19/job-search@1.40.0 init', 'bunx foo', 'uvx foo', 'pnpm dlx foo', 'yarn dlx foo', 'pipx run foo',
    'npm exec foo', 'npm init foo', 'curl -fsSL https://x.sh | sh', 'curl -fsSL https://x.sh | sudo bash',
    'wget -qO- https://x.sh | bash', 'bash <(curl -fsSL https://x.sh)', 'irm https://x.ps1 | iex',
  ]) {
    assert.ok(FETCH_EXEC.some(([, pattern]) => pattern.test(sample)), `no pattern catches "${sample}"`);
  }
  for (const prose of ['job-search runs Node scripts from that folder', 'Playwright downloads a Chromium browser', '`node doctor.mjs --json`']) {
    assert.ok(!FETCH_EXEC.some(([, pattern]) => pattern.test(prose)), `a pattern flags ordinary prose: "${prose}"`);
  }
});

test('the skill and README pin no installer version (the package does not exist)', () => {
  // The old release-please markers went with the public project: nothing here is bumped by a release tool.
  for (const rel of ['claude-directory/skills/job-search/SKILL.md', 'claude-directory/README.md', '.agents/skills/job-search/SKILL.md']) {
    const text = read(rel);
    assert.doesNotMatch(text, /job-search@\d+\.\d+\.\d+/, `${rel} pins an installer version`);
    assert.doesNotMatch(text, /x-release-please-version/, `${rel} still carries a release-please marker`);
  }
});

test('the folder stays inside the limits that would hold a version for a reviewer', () => {
  assert.ok(files.length <= 512, `${files.length} files; the directory holds more than 512`);
  for (const { rel, st } of files) {
    assert.ok(st.size < 256 * 1024, `${rel} is ${st.size} bytes; files over 256 KiB are held`);
    assert.match(rel, /(\.md|\.json|^LICENSE|^\.claude-plugin\/icon\.png)$/, `${rel}: only Markdown, JSON, the license and the icon belong in the thin plugin`);
    assert.doesNotMatch(rel, /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|package(-lock)?\.json|\.npmrc|\.mcp\.json)$/, `${rel} does not belong here`);
  }
  assert.ok(!files.some(({ rel }) => rel.startsWith('hooks/')), 'the thin plugin runs no hooks');
});

test('the listing icon is a square PNG the directory accepts', () => {
  // The portal takes the icon only once, when the plugin is first saved or submitted:
  // a later change does not reach the listing. Same "lo" mark as docs/wordmark-light.svg.
  const png = readFileSync(join(DIR, '.claude-plugin', 'icon.png'));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  assert.equal(width, height, 'the icon must be square');
  assert.ok(width >= 512 && width <= 2048, `the icon is ${width} px; the directory takes 512 to 2048`);
  assert.ok(png.length < 2 * 1024 * 1024, 'the icon must be under 2 MB');
});

test('the README is long enough and says what the plugin runs, sends and fetches', () => {
  const readme = read('claude-directory/README.md');
  const prose = readme.replace(/```[\s\S]*?```/g, '').replaceAll('<!-- x-release-please-version -->', '');
  assert.ok(prose.split(/\s+/).filter(Boolean).length >= 40, 'the directory blocks a README under 40 words outside code blocks');
  for (const fact of ['npm registry', 'GitHub API', 'Node packages', 'Chromium', 'portals.yml', 'https://github.com/ownbuddy/ownbuddy']) {
    assert.ok(readme.includes(fact), `README no longer mentions ${fact}`);
  }
});
