// The Copilot row of Settings, AI in every state of the design, the choice beside Codex, and what a test result means.
// Made-up facts only: nothing is started.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp } from './helpers.mjs';
import { aiCard } from '../src/pages/settings-ai.mjs';
import { macOnlyRow } from '../src/pages/settings-copilot.mjs';
import { render as setUpPage } from '../src/pages/copilot-set-up.mjs';
import { render as gettingReady } from '../src/pages/getting-ready.mjs';
import { recordCopilotRun, copilotState } from '../src/data/copilot-state.mjs';
import * as words from '../src/run/providers/copilot-words.mjs';

const temps = [];
after(() => temps.forEach((t) => t.cleanup()));
const FACTS = { installed: true, version: 'ok', lockable: true, signedIn: true, program: 'made-up-stamp' };

function world({ facts = {}, settings = {}, phase = 'idle', runs = [] } = {}) {
  const t = makeTemp();
  temps.push(t);
  mkdirSync(join(t.dataDir, 'ui-state'));
  const file = join(t.dataDir, 'ui-state', 'settings.json');
  writeFileSync(file, JSON.stringify(settings));
  const ctx = { dataDir: t.dataDir, csrf: 'x', query: new URLSearchParams(), runs: { list: () => runs }, signIn: { hasCopilot: true, get: () => ({ phase, ai: 'copilot' }), copilotFacts: () => ({ ...FACTS, ...facts }) } };
  return { ctx, file, t };
}
const row = (ctx) => /<li class="mod-row ai-row"><div class="mod-text"><strong>GitHub Copilot<\/strong>[\s\S]*?(?=<li class="mod-row(?: ai-row)?"><div class="mod-text"><strong>(?!GitHub))/.exec(aiCard(ctx).__html)[0];
const last = (state, more = {}) => ({ copilotCheck: { state, detail: '', program: FACTS.program, ...more } });

test('every state of the row: badge, words and buttons', () => {
  const table = [
    [{ facts: { installed: false, signedIn: false } }, 'Not installed', ['How to get it', 'npm install -g @github/copilot', 'brew install --cask copilot-cli', 'Terminal is the app on your Mac', 'Check again']],
    [{ facts: { signedIn: false } }, 'Not set up', ['Set up Copilot', 'href="/sign-in/copilot/set-up"']],
    [{ phase: 'waiting', facts: { signedIn: false } }, 'Signing in', ['A sign in is open. Finish it in your browser.', 'href="/sign-in/copilot"']],
    [{ runs: [{ kind: 'copilot-check', status: 'running' }] }, 'Testing', ['Ownbuddy is testing Copilot.', 'http-equiv="refresh"']],
    [{}, 'Not tested', ['Test Copilot once before you choose it. The test uses a little of your plan.', 'copilot-check']],
    [{ settings: last('passed') }, 'Signed in', ['Test Copilot']],
    [{ settings: last('no-answer') }, 'No answer', ['may not be allowed to use Copilot in Terminal', 'Claude works as before.', 'Test again', 'Sign in with another account']],
    [{ settings: last('limit') }, 'Limit reached', ['you have reached a limit', 'Test again']],
    [{ settings: last('offline') }, 'No internet', ['could not reach the internet', 'Test again']],
    [{ settings: last('stopped') }, 'Stopped', ['Ownbuddy stopped Copilot.', 'tried to use a tool']],
    [{ facts: { version: 'old' } }, 'Too old', ['npm install -g @github/copilot@latest', 'brew upgrade --cask copilot-cli', 'Check again']],
    [{ facts: { version: 'new' } }, 'Too new', ['newer than Ownbuddy has tested', 'Check for an Ownbuddy update']],
    [{ facts: { lockable: false } }, 'Off', ['So Copilot stays off']],
    [{ settings: last('refused', { detail: words.UNSIGNED }) }, 'Off', ['not signed by GitHub']],
  ];
  for (const [how, badge, has] of table) {
    const html = row(world(how).ctx);
    assert.match(html, new RegExp(`>${badge}<`), badge);
    assert.match(html, /Beta.*Not yet tried with a real GitHub Copilot account\./s, badge);
    for (const text of has) assert.ok(html.includes(text), `${badge}: ${text}`);
  }
  assert.match(macOnlyRow().__html, /Mac only[\s\S]*only on a Mac for now/);
});

test('sign out is offered only while signed in', () => {
  assert.match(row(world().ctx), /<summary>Sign out<\/summary>[\s\S]*does not withdraw the permission[\s\S]*copilot-sign-out/);
  assert.doesNotMatch(row(world({ facts: { signedIn: false } }).ctx), /copilot-sign-out/);
});

test('a test result counts for the program file that was tested, and no other', () => {
  const { ctx } = world({ settings: last('passed') });
  assert.deepEqual([copilotState(ctx).state, copilotState(ctx).usable], ['ready', true]);
  ctx.signIn.copilotFacts = () => ({ ...FACTS, program: 'changed' });
  assert.deepEqual([copilotState(ctx).state, copilotState(ctx).usable], ['untested', false]);
});

test('what a finished run says about Copilot', () => {
  const failed = (error, kind = 'copilot-check') => ({ ai: 'copilot', kind, status: 'failed', error });
  const table = [
    [{ ai: 'copilot', status: 'done', cli: 'copilot' }, 'passed'], [failed(words.SIGNED_OUT, 'letter-ask'), 'signed-out'], [failed(words.REJECTED, 'letter-ask'), 'signed-out'], [failed(words.TOO_OLD), 'old'], [failed(words.TOO_NEW), 'new'], [failed(words.CANNOT_LOCK), 'no-lock'],
    [failed(words.UNSIGNED, 'letter-ask'), 'refused'], [failed(words.NO_SPACE), 'refused'], [failed(words.LIMIT), 'limit'], [failed(words.NO_NETWORK), 'offline'], [failed('The run took too long and was stopped.'), 'offline'],
    [failed(words.STOPPED), 'stopped'], [failed(words.NOT_ALLOWED), 'no-answer'], [failed(words.FAILED), 'no-answer'],
    [failed(words.LIMIT, 'letter-ask'), undefined], [{ ai: 'copilot', status: 'cancelled' }, undefined], [{ ai: 'claude', status: 'done', cli: 'claude' }, undefined],
  ];
  for (const [run, state] of table) {
    const { t, file } = world();
    recordCopilotRun(t.dataDir, run, 'made-up-stamp');
    const saved = JSON.parse(readFileSync(file, 'utf8')).copilotCheck;
    assert.deepEqual([saved?.state, saved?.program], [state, state && 'made-up-stamp'], `${run.kind} ${run.error}`);
    rmSync(file);
  }
});

test('the choice: Copilot alone, and beside Codex in one note', () => {
  const only = aiCard(world({ settings: last('passed') }).ctx).__html;
  assert.match(only, /value="copilot"> <strong>Copilot, and Claude for Job hunt<\/strong><span class="note">Copilot does Study notes, Notes, Documents, Reminders, Expenses and Friends &amp; family\. Their text goes to GitHub\./);
  assert.match(only, /With Copilot, each part sends GitHub: Friends &amp; family.*Copilot stops when the limit of your plan is used up\. Ownbuddy then says so/);
  assert.doesNotMatch(aiCard(world().ctx).__html, /value="copilot"/, 'not before a passed test');
  const both = world({ settings: { ...last('passed'), ai: { default: 'copilot' } } });
  Object.assign(both.ctx.signIn, { hasCodex: true, codexFacts: () => ({ installed: true, lockable: true, signedIn: true }) });
  writeFileSync(both.file, JSON.stringify({ ...last('passed'), codexCheck: { state: 'passed' }, ai: { default: 'copilot' } }));
  const html = aiCard(both.ctx).__html;
  assert.match(html, /With Codex or Copilot, each part sends its maker, OpenAI or GitHub:.*Codex may ask you to sign in again.*Copilot stops when/);
  assert.match(html, /value="copilot" checked/);
  assert.ok(html.indexOf('value="codex"') < html.indexOf('value="copilot"'));
  assert.ok(html.indexOf('<strong>Codex</strong>') < html.indexOf('<strong>GitHub Copilot</strong>') && html.indexOf('<strong>GitHub Copilot</strong>') < html.indexOf('<strong>Ollama</strong>'));
});

test('the first-time page: the training line covers every plan for one person', async () => {
  const { __html } = (await setUpPage(world().ctx)).body;
  assert.match(__html, /may use it to train AI models<\/strong>\. GitHub says this for all its plans for one person: Free, Pro, Pro\+ and Max\./);
});

test('getting ready names Copilot beside Ollama only where it can be used', async () => {
  for (const [hasCopilot, has] of [[true, true], [false, false]]) {
    const { ctx } = world();
    const fresh = { claudeFound: false, claudeState: null, cvExists: false, doctor: null, apply: null, example: [], portalsExists: false, rulesExist: false };
    const { body } = await gettingReady({ ...ctx, modules: {}, readFacts: async () => fresh, signIn: { hasCopilot, get: () => ({ phase: 'idle' }) } });
    const line = /<p class="note">No paid plan\?.*?<\/p>/.exec(body.__html)?.[0] ?? '';
    assert.match(line, /Ollama is free/);
    assert.equal(/GitHub Copilot has a free plan with limited use \(Beta\)\..*href="\/settings#ai">Set up Copilot/.test(line), has, line);
  }
});

test('getting ready opens the first page of Copilot when only the sign in is missing, else Settings', async () => {
  const fresh = { claudeFound: false, claudeState: null, cvExists: false, doctor: null, apply: null, example: [], portalsExists: false, rulesExist: false };
  for (const [facts, href] of [[{ signedIn: false }, '/sign-in/copilot/set-up'], [{ installed: false, signedIn: false }, '/settings#ai'], [{}, '/settings#ai']]) {
    const { body } = await gettingReady({ ...world({ facts }).ctx, modules: {}, readFacts: async () => fresh });
    assert.ok(body.__html.includes(`<a href="${href}">Set up Copilot</a>`), href);
  }
});
