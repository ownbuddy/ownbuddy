// The README "Start here" matches the Getting ready card: same install commands, same order, the paid plan said plainly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTALL_COMMAND, INSTALL_COMMAND_WINDOWS, PLAN_NOTE, buildChecklist } from '../src/data/getting-ready.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const uiReadme = readFileSync(join(root, 'ui', 'README.md'), 'utf8');

test('README uses the same install commands as the card, in the card order', () => {
  const mac = readme.indexOf(INSTALL_COMMAND);
  const win = readme.indexOf(INSTALL_COMMAND_WINDOWS);
  const sign = readme.indexOf('type `claude`');
  const npmInstall = readme.indexOf('npm install');
  const run = readme.indexOf('npm run ui');
  assert.ok(mac > 0 && win > mac && sign > win && npmInstall > sign && run > npmInstall, 'install, sign in, npm install, npm run ui');
  assert.ok(readme.indexOf('## Start here') < mac);
});

test('README says plainly that a paid plan or a Console account is needed', () => {
  assert.ok(readme.includes(PLAN_NOTE));
  assert.ok(uiReadme.includes('paid Claude plan (Pro, Max, Ultra, Team or\n  Enterprise) or a Console account'));
  const card = buildChecklist({ careerOn: true }).items[0];
  assert.ok(card.sentence.includes(PLAN_NOTE));
});

test('the UI README describes Getting ready and the Your rules box', () => {
  assert.match(uiReadme, /## Getting ready/);
  assert.match(uiReadme, /## Your rules/);
  assert.match(uiReadme, /Reply with the single word: ready/);
});

test('the one npm install of the README also installs the job search packages', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.postinstall, 'npm install --prefix job-search');
});
