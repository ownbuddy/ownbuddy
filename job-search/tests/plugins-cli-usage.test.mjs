// What you type at `node plugins.mjs` is what runs.
//
// A mistyped flag used to be ignored. `run <id> search "role" --dryrun`
// (one word, the real flag is --dry-run) reached the network. `--help` was
// an unknown command and exited 1. The name in `plugins.mjs available` and
// the word `install` from an approved plugin's own readme were unknown too.
//
// Run: node --test tests/plugins-cli-usage.test.mjs

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { linkNodeModules } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(import.meta.dirname, '..');
// No community plugin ships in the registry, so the cases about an approved
// plugin run a copy of the checkout that approves one made-up entry.
let approvedCopy;
function approved() {
  if (approvedCopy) return approvedCopy;
  approvedCopy = mkdtempSync(join(tmpdir(), 'co-plugin-registry-'));
  const skip = new Set(['node_modules', 'plugins.local', 'plugins-registry', 'data', 'output', 'reports', 'tests', 'dashboard', 'docs']);
  cpSync(ROOT, approvedCopy, { recursive: true, filter: (from) => !skip.has(relative(ROOT, from)) });
  assert.equal(linkNodeModules(approvedCopy), null);
  mkdirSync(join(approvedCopy, 'plugins-registry'));
  writeFileSync(join(approvedCopy, 'plugins-registry', 'linkedin-alerts.json'), JSON.stringify({
    name: 'job-search-plugin-linkedin-alerts', id: 'linkedin-alerts',
    repo: 'https://github.com/example-owner/job-search-plugin-linkedin-alerts', author: 'example-owner',
    hooks: ['ingest'], description: 'Made-up entry for this test', requiredEnv: [], allowedHosts: [],
    license: 'MIT', version: '0.1.0', sha: 'a'.repeat(40),
  }));
  return approvedCopy;
}
after(() => { if (approvedCopy) rmSync(approvedCopy, { recursive: true, force: true, maxRetries: 10 }); });

function run(args, env = {}, root = ROOT) {
  const r = spawnSync(process.execPath, [join(root, 'plugins.mjs'), ...args], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 20_000,
    env: { ...process.env, ...env },
  });
  assert.equal(r.error, undefined, describeSpawn(r, args.join(' ')));
  return r;
}

test('plugins.mjs --help prints usage and exits 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0, describeSpawn(r, 'help'));
  assert.match(r.stdout, /^Usage: node plugins\.mjs/m);
  assert.equal(r.stderr, '');
});

test('plugins.mjs help is the same message', () => {
  const help = run(['help']);
  const flag = run(['--help']);
  assert.equal(help.status, 0, describeSpawn(help, 'help word'));
  assert.equal(help.stdout, flag.stdout);
});

test('a mistyped dry-run flag is rejected before the plugin runs', () => {
  // apify only has a provider hook, so a flag that is ignored falls through
  // to "run it via scan" and exits 1. The rejection has to name the flag,
  // and it must not continue into that provider message.
  const r = run(['run', 'apify', '--dryrun']);
  assert.equal(r.status, 1, describeSpawn(r, 'dryrun'));
  assert.match(r.stderr, /unrecognized flag\(s\): --dryrun/);
  assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /provider hook/);
});

test('run --help explains the command instead of asking for a hook', () => {
  const r = run(['run', 'notion', '--help']);
  assert.equal(r.status, 0, describeSpawn(r, 'run help'));
  assert.match(r.stdout, /--dry-run/);
  assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /multiple hooks|not enabled|Unknown plugin/);
});

test('--sha with no value is an error, not a clone', () => {
  const r = run(['add', '--sha']);
  assert.equal(r.status, 1, describeSpawn(r, 'sha'));
  assert.match(r.stderr, /--sha requires a value/);
  assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /Cloning/);
});

test('an approved plugin that is not installed tells you the add command', () => {
  const r = run(['skill', 'job-search-plugin-linkedin-alerts'], {}, approved());
  assert.equal(r.status, 1, describeSpawn(r, 'skill long name'));
  assert.match(r.stderr, /approved but not installed/);
  assert.match(r.stderr, /node plugins\.mjs add job-search-plugin-linkedin-alerts/);
  assert.doesNotMatch(r.stderr, /Unknown plugin/);
});

test('the short id of a plugin that is not installed says the same thing', () => {
  const r = run(['skill', 'linkedin-alerts'], {}, approved());
  assert.equal(r.status, 1, describeSpawn(r, 'skill short id'));
  assert.match(r.stderr, /approved but not installed/);
  assert.match(r.stderr, /node plugins\.mjs add /);
});

test('a name that is not a plugin stays unknown', () => {
  const r = run(['skill', 'not-a-real-plugin-zzz']);
  assert.equal(r.status, 1, describeSpawn(r, 'skill unknown'));
  assert.match(r.stderr, /Unknown plugin "not-a-real-plugin-zzz"/);
  assert.doesNotMatch(r.stderr, /not installed/);
});

test('install with no name is the add command, not an unknown command', () => {
  const r = run(['install']);
  assert.equal(r.status, 1, describeSpawn(r, 'install'));
  assert.match(r.stderr, /^Usage: node plugins\.mjs add /m);
  assert.doesNotMatch(r.stderr, /\[list \| available/);
});

test('the registry name reaches an installed plugin', () => {
  const data = mkdtempSync(join(tmpdir(), 'co-plugin-name-'));
  const localRoot = join(data, 'plugins.local');
  const dir = join(localRoot, 'linkedin-alerts');
  try {
    mkdirSync(localRoot, { recursive: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
      id: 'linkedin-alerts',
      name: 'Job alerts',
      version: '0.0.0',
      apiVersion: 1,
      description: 'Fixture plugin for the registry-name command.',
      hooks: ['ingest'],
      humanInTheLoop: true,
    }));
    writeFileSync(join(dir, 'index.mjs'), 'export default { async ingest() { return []; } };\n');
    const r = run(['skill', 'job-search-plugin-linkedin-alerts'], { JOB_SEARCH_ROOT: data }, approved());
    assert.equal(r.status, 1, describeSpawn(r, 'installed long name'));
    assert.match(r.stderr, /ships no skill/);
    assert.doesNotMatch(`${r.stdout}\n${r.stderr}`, /Unknown plugin|not installed/);
  } finally {
    rmSync(data, { recursive: true, force: true, maxRetries: 10 });
  }
});
