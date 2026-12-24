// tests/helpers/directory-install-branch.mjs — what the directory copies of the
// job-search skill (cursor-directory/, openai-directory/, antigravity-directory/)
// may and may not say about installing job-search.
//
// The Claude plugin directory rejected 1.40.0 with RUNTIME_FETCH_EXEC: the
// skill's "Skill installed without job-search" branch showed and ran
// `npx @shamoh19/job-search@<version> init`. The other directories scan for the
// same thing, so their copies of that branch point the user to the install
// instructions at https://github.com/ownbuddy/ownbuddy and run nothing. That branch is
// the one place a copy may differ from .agents/skills/job-search/SKILL.md, and
// no file of the plugin may name a download-and-execute command.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const CANON_SKILL = '.agents/skills/job-search/SKILL.md';
export const INSTALL_HEADING = '### Skill installed without job-search';
export const DOCS_URL = /https:\/\/github\.com\/ownbuddy\/ownbuddy(?![\w/-])/;

// Splits a SKILL.md into the standalone install branch and the text around it.
export function splitInstallBranch(text, rel) {
  const start = text.indexOf(INSTALL_HEADING);
  assert.ok(start >= 0, `${rel} has no "${INSTALL_HEADING}" section`);
  const next = text.indexOf('\n### ', start + INSTALL_HEADING.length);
  assert.ok(next > start, `${rel}: the "${INSTALL_HEADING}" section must be followed by another ### section`);
  return { branch: text.slice(start, next), rest: text.slice(0, start) + text.slice(next) };
}

// The copy's install branch looks for an install, points to the docs, runs
// nothing and stops; the Claude Code plugin alternative stays.
export function assertInstallBranchPointsToDocs(text, rel) {
  const { branch } = splitInstallBranch(text, rel);
  for (const place of ['JOB_SEARCH_ROOT', './job-search', '~/job-search']) {
    assert.ok(branch.includes(place), `${rel}: the install branch no longer looks for an existing install in ${place}`);
  }
  assert.match(branch, DOCS_URL, `${rel}: the install branch must point to https://github.com/ownbuddy/ownbuddy`);
  assert.match(branch, /Do not install it yourself/, `${rel}: the install branch must tell the agent not to install job-search`);
  assert.ok(branch.includes('`/plugin marketplace add ownbuddy/ownbuddy` then `/plugin install job-search@job-search`'),
    `${rel}: the install branch lost the Claude Code plugin alternative`);
  assert.match(branch, /Then stop\./, `${rel}: the install branch must stop after pointing to the docs`);
  assert.doesNotMatch(branch, /@shamoh19\/job-search|\binit\b|Ask before running it|With a yes/,
    `${rel}: the install branch offers or runs the installer again`);
}

// RUNTIME_FETCH_EXEC: a command that downloads code and runs it. The
// directories flag it in any file of the plugin, prose included, so none may name one.
export const FETCH_EXEC = [
  ['a package launcher', /\b(?:npx|bunx|uvx|pnpx|pnpm\s+dlx|yarn\s+dlx|pipx\s+run|npm\s+(?:exec|init|create)|bun\s+create|deno\s+run)\b/i],
  ['the job-search installer package', /@shamoh19\/job-search\b/],
  ['a download piped to a shell', /\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/i],
  ['a download run by a shell', /\b(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)\b/i],
  ['a PowerShell download run in place', /\b(?:iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n]*\|\s*(?:iex|Invoke-Expression)\b/i],
];

// files: [{ path, rel }] from listTree; images are skipped.
export function assertNoFetchExec(files) {
  for (const { path, rel } of files) {
    if (rel.endsWith('.png')) continue;
    const text = readFileSync(path, 'utf8');
    for (const [what, pattern] of FETCH_EXEC) {
      const hit = text.match(pattern);
      assert.equal(hit, null, `${rel} names ${what} ("${hit?.[0]}"): point to https://github.com/ownbuddy/ownbuddy instead`);
    }
  }
}

// The patterns catch the commands they are meant to and leave ordinary prose alone.
export function assertFetchExecPatternsWork() {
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
}
