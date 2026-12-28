import './guard-env.mjs'; // first: the updates card reads the data folder the shell names
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render as renderRaw } from '../src/pages/settings.mjs';
const render = (c) => { const r = renderRaw(c); return { title: r.title, body: r.body.__html }; };
import { ALL_ON, DEFAULT_MODULES } from '../src/modules.mjs';

const ctx = (extra = {}) => ({ modules: ALL_ON, hasProject: true, csrf: 'tok123', dataDir: '/no-such-folder', query: new URLSearchParams(), ...extra });
const count = (s, re) => (String(s).match(re) ?? []).length;

test('all on: seven switches, each form posts the opposite value with csrf', () => {
  const { body, title } = render(ctx());
  assert.equal(title, 'Settings');
  assert.equal(count(body, /role="switch"/g), 7);
  assert.equal(count(body, /aria-checked="true"/g), 7);
  assert.equal(count(body, /action="\/career\/do\/modules-set"/g), 7);
  assert.equal(count(body, /name="on" value="0"/g), 7);
  assert.equal(count(body, /value="tok123"/g), 13); // seven switches, the show again button, the morning card form, Mac alerts, the new look and Check now twice (updates, check everything)
  assert.match(body, /href="\/getting-ready"/);
  assert.match(body, /action="\/career\/do\/getting-ready-show"/);
  for (const k of ['career', 'learn', 'letters', 'reminders', 'expenses', 'people', 'notes']) assert.match(body, new RegExp(`name="module" value="${k}"`));
  assert.doesNotMatch(body, /aria-disabled/);
  assert.match(body, /Always on/);
});

test('only career on: career switch is a locked button with the note, others turn on', () => {
  const { body } = render(ctx({ modules: DEFAULT_MODULES }));
  assert.equal(count(body, /role="switch"/g), 7);
  assert.equal(count(body, /aria-checked="true"/g), 1);
  assert.equal(count(body, /aria-checked="false"/g), 6);
  assert.equal(count(body, /name="on" value="1"/g), 6);
  assert.match(body, /<button type="button" class="switch" role="switch" aria-checked="true" aria-disabled="true"/);
  assert.match(body, /id="m-career-lock"/);
  assert.match(body, /At least one part must stay on\. Turn on another part first, then turn this one off\./);
  assert.match(body, /aria-describedby="m-career-desc m-career-lock"/);
  assert.match(body, /Study notes<\/strong>/);
});

test('no module has a preview badge', () => {
  const { body } = render(ctx());
  assert.equal(count(body, /Preview/g), 0);
});

test('saved note and title', () => {
  const on = render(ctx({ query: new URLSearchParams('saved=learn') }));
  assert.equal(on.title, 'Saved: Settings');
  assert.match(on.body, /role="status"/);
  assert.match(on.body, /Saved\. Study notes is now on\./);
  const off = render(ctx({ modules: DEFAULT_MODULES, query: new URLSearchParams('saved=expenses') }));
  assert.match(off.body, /Saved\. Expenses is now off\. Its files are kept\./);
});

test('unknown saved value shows no notice and no echo', () => {
  const r = render(ctx({ query: new URLSearchParams('saved=<script>x</script>') }));
  assert.equal(r.title, 'Settings');
  assert.doesNotMatch(r.body, /notice-success|Saved\./);
  assert.doesNotMatch(r.body, /<script>/);
});

test('error=last shows the danger note', () => {
  const r = render(ctx({ query: new URLSearchParams('error=last') }));
  assert.match(r.body, /notice notice-danger/);
  assert.match(r.body, /Keep at least one part on\. Turn on another part first\./);
});

test('project line only with hasProject; job hunt settings link only with career on', () => {
  assert.match(render(ctx()).body, /Project shows because your project folder is here/);
  assert.doesNotMatch(render(ctx({ hasProject: false })).body, /Project shows because/);
  assert.match(render(ctx()).body, /href="\/career\/settings"/);
  const off = render(ctx({ modules: { ...ALL_ON, career: false } }));
  assert.doesNotMatch(off.body, /\/career\/settings/);
});

test('missing ctx.modules means all on', () => {
  const c = ctx(); delete c.modules;
  assert.equal(count(render(c).body, /aria-checked="true"/g), 7);
});

test('the AI card: Claude is ready, Ollama can be set up, Copilot is for a Mac only, two others are under development', () => {
  const { body } = render(ctx({ modules: DEFAULT_MODULES }));
  const card = body.match(/<section class="gr-settings" id="ai">.*?<\/section>/s)[0];
  assert.match(card, /<strong>Claude<\/strong> <span class="badge badge-good">Ready<\/span>/);
  assert.match(card, /<strong>Ollama<\/strong> <span class="badge badge-warn">Beta<\/span> <span class="badge badge-neutral">Not set up<\/span>/);
  assert.match(card, /<strong>GitHub Copilot<\/strong> <span class="badge badge-warn">Beta<\/span> <span class="badge badge-neutral">Mac only<\/span><p class="note">An AI from GitHub, which is part of Microsoft\. Ownbuddy can use it only on a Mac for now\.<\/p>/);
  for (const name of ['Codex', 'Gemini']) assert.match(card, new RegExp(`<strong>${name}</strong> <span class="badge badge-warn">Under development</span>`));
  assert.equal(count(card, /Under development/g), 2);
  assert.deepEqual(card.match(/<(form|button|input|select|a)\b[^>]*>/g), ['<a class="btn btn-secondary" href="/settings/ollama">']);
});
